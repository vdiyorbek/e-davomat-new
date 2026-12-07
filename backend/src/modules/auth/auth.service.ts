import {
  BadRequestException,
  Injectable,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { hashPassword, verifyPassword } from '../../common/security/password';
import { User } from '../users/user.entity';
import { AuthSession } from './auth-session.entity';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';

/** Sessiya yaratilgan qurilma haqida ma’lumot. */
export interface SessionDevice {
  userAgent?: string | null;
  ip?: string | null;
}

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class AuthService implements OnModuleInit {
  private dummyPasswordHash!: string;

  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,

    private readonly dataSource: DataSource,
    private readonly jwtService: JwtService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.dummyPasswordHash = await hashPassword(
      randomBytes(32).toString('hex'),
    );
  }

  private hashToken(secret: string): string {
    return createHash('sha256').update(secret).digest('hex');
  }

  private tokenMatches(secret: string, storedHash: string): boolean {
    const actual = Buffer.from(this.hashToken(secret), 'hex');
    const expected = Buffer.from(storedHash, 'hex');

    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }

  private parseRefreshToken(value: string | undefined) {
    if (!value) return null;

    const match = value.match(
      /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([0-9a-f]{64})$/i,
    );

    if (!match) return null;

    return {
      sessionId: match[1],
      secret: match[2],
    };
  }

  private async buildResult(user: User, session: AuthSession, secret: string) {
    const accessToken = await this.jwtService.signAsync({
      sub: String(user.id),
      sid: session.id,
    });

    return {
      refreshToken: `${session.id}.${secret}`,
      expiresAt: session.expiresAt,
      body: {
        accessToken,
        tokenType: 'Bearer',
        expiresIn: 900,
        user: {
          id: user.id,
          login: user.login,
          firstName: user.firstName,
          lastName: user.lastName,
          middleName: user.middleName,
          role: user.role,
        },
      },
    };
  }

  /**
   * Parolsiz kirish (Telegram orqali): foydalanuvchi allaqachon boshqa usul bilan tasdiqlangan.
   * Sessiya muddati qisqa va yangilanganda uzaytirilmaydi.
   */
  async loginAsUser(
    user: User,
    channel: string,
    ttlMs: number,
    device: SessionDevice = {},
  ) {
    const secret = randomBytes(32).toString('hex');

    return this.dataSource.transaction(async (manager) => {
      const session = manager.create(AuthSession, {
        userId: user.id,
        refreshTokenHash: this.hashToken(secret),
        expiresAt: new Date(Date.now() + ttlMs),
        revokedAt: null,
        channel,
        userAgent: device.userAgent ?? null,
        ip: device.ip ?? null,
      });

      const saved = await manager.save(session);

      return this.buildResult(user, saved, secret);
    });
  }

  /** Login va parolni tekshiradi (sessiya yaratmaydi). Noto‘g‘ri bo‘lsa 401. */
  async verifyCredentials(login: string, password: string): Promise<User> {
    const user = await this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.login = :login', { login })
      .getOne();

    const passwordMatches = await verifyPassword(
      user?.passwordHash ?? this.dummyPasswordHash,
      password,
    );

    if (!user || !passwordMatches || !user.isActive) {
      throw new UnauthorizedException('Login yoki parol noto‘g‘ri');
    }

    return user;
  }

  async login(dto: LoginDto, device: SessionDevice = {}) {
    const user = await this.verifyCredentials(dto.login, dto.password);

    const secret = randomBytes(32).toString('hex');

    return this.dataSource.transaction(async (manager) => {
      const session = manager.create(AuthSession, {
        userId: user.id,
        refreshTokenHash: this.hashToken(secret),
        expiresAt: new Date(Date.now() + SESSION_DURATION_MS),
        revokedAt: null,
        userAgent: device.userAgent ?? null,
        ip: device.ip ?? null,
      });

      const saved = await manager.save(session);

      return this.buildResult(user, saved, secret);
    });
  }

  async refresh(rawToken: string | undefined, device: SessionDevice = {}) {
    const parsed = this.parseRefreshToken(rawToken);

    if (!parsed) {
      throw new UnauthorizedException('Sessiya topilmadi');
    }

    return this.dataSource.transaction(async (manager) => {
      const session = await manager
        .getRepository(AuthSession)
        .createQueryBuilder('session')
        .addSelect('session.refreshTokenHash')
        .where('session.id = :id', { id: parsed.sessionId })
        .setLock('pessimistic_write')
        .getOne();

      if (
        !session ||
        session.revokedAt !== null ||
        session.expiresAt.getTime() <= Date.now() ||
        !this.tokenMatches(parsed.secret, session.refreshTokenHash)
      ) {
        throw new UnauthorizedException(
          'Sessiya yaroqsiz yoki muddati tugagan',
        );
      }

      const user = await manager
        .getRepository(User)
        .createQueryBuilder('user')
        .where('user.id = :id', { id: session.userId })
        .andWhere('user.isActive = :active', { active: true })
        .getOne();

      if (!user) {
        throw new UnauthorizedException('Hisob faol emas');
      }

      // Har muvaffaqiyatli refresh'da yangi maxfiy qiymat.
      const secret = randomBytes(32).toString('hex');
      session.refreshTokenHash = this.hashToken(secret);

      // Qurilma ma'lumoti yo'q eski sessiyalarni to'ldiramiz.
      if (!session.userAgent && device.userAgent)
        session.userAgent = device.userAgent;
      if (!session.ip && device.ip) session.ip = device.ip;

      await manager.save(session);

      // Sessiyaning dastlabki 7 kunlik muddati uzaytirilmaydi.
      return this.buildResult(user, session, secret);
    });
  }

  async logout(rawToken: string | undefined): Promise<void> {
    const parsed = this.parseRefreshToken(rawToken);
    if (!parsed) return;

    await this.dataSource.transaction(async (manager) => {
      const session = await manager
        .getRepository(AuthSession)
        .createQueryBuilder('session')
        .addSelect('session.refreshTokenHash')
        .where('session.id = :id', { id: parsed.sessionId })
        .setLock('pessimistic_write')
        .getOne();

      if (
        !session ||
        session.revokedAt !== null ||
        !this.tokenMatches(parsed.secret, session.refreshTokenHash)
      ) {
        return;
      }

      session.revokedAt = new Date();
      await manager.save(session);
    });
  }

  /**
   * Foydalanuvchi o‘z parolini almashtiradi. Boshqa qurilmalardagi sessiyalar tugatiladi,
   * joriy sessiya saqlanadi.
   */
  async changePassword(
    userId: number,
    currentSessionId: string | undefined,
    dto: ChangePasswordDto,
  ): Promise<void> {
    const user = await this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.id = :id', { id: userId })
      .andWhere('user.isActive = :active', { active: true })
      .getOne();

    if (!user) {
      throw new UnauthorizedException('Hisob faol emas');
    }

    // 401 emas (frontend uni sessiya tugashi deb tushunadi): 400.
    if (!(await verifyPassword(user.passwordHash, dto.currentPassword))) {
      throw new BadRequestException('Joriy parol noto‘g‘ri');
    }

    if (dto.newPassword === dto.currentPassword) {
      throw new BadRequestException(
        'Yangi parol joriy paroldan farq qilishi kerak',
      );
    }

    if (
      dto.newPassword.toLowerCase().includes(user.login.toLowerCase()) ||
      /^(.)\1+$/.test(dto.newPassword)
    ) {
      throw new BadRequestException(
        'Parol juda oddiy: logindan yoki bitta belgidan iborat bo‘lmasin',
      );
    }

    const passwordHash = await hashPassword(dto.newPassword);

    await this.dataSource.transaction(async (manager) => {
      await manager.update(
        User,
        { id: userId },
        {
          passwordHash,
          mustChangePassword: false,
        },
      );

      const revoke = manager
        .createQueryBuilder()
        .update(AuthSession)
        .set({ revokedAt: new Date() })
        .where('userId = :userId', { userId })
        .andWhere('revokedAt IS NULL');

      if (currentSessionId) {
        revoke.andWhere('id <> :sid', { sid: currentSessionId });
      }

      await revoke.execute();
    });
  }
}
