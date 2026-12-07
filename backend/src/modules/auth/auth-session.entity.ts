import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../users/user.entity';

@Entity('auth_sessions')
@Index('IDX_auth_sessions_user', ['userId'])
@Index('IDX_auth_sessions_expires', ['expiresAt'])
export class AuthSession {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({
    type: 'int',
    unsigned: true,
  })
  userId!: number;

  @ManyToOne(() => User, {
    nullable: false,
    onDelete: 'CASCADE',
  })
  @JoinColumn({
    name: 'userId',
    foreignKeyConstraintName: 'FK_auth_sessions_user',
  })
  user!: User;

  @Column({
    type: 'char',
    length: 64,
    select: false,
  })
  refreshTokenHash!: string;

  @Column({
    type: 'datetime',
    precision: 3,
  })
  expiresAt!: Date;

  @Column({
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  revokedAt!: Date | null;

  /** Kirish kanali: null — parol bilan, 'telegram' — Telegram mini app orqali. */
  @Column({ type: 'varchar', length: 12, nullable: true })
  channel!: string | null;

  /** Brauzer/qurilma (User-Agent, qisqartirilgan). */
  @Column({ type: 'varchar', length: 255, nullable: true })
  userAgent!: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ip!: string | null;

  @CreateDateColumn({
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
  })
  createdAt!: Date;

  @UpdateDateColumn({
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
    onUpdate: 'CURRENT_TIMESTAMP(3)',
  })
  updatedAt!: Date;
}
