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

import { School } from 'src/modules/schools/school.entity';
import { TerminalDirection } from './enums/terminal-direction.enum';
import { TerminalProtocol } from './enums/terminal-protocol.enum';
import { TerminalEventSource } from './enums/terminal-event-source.enum';
import { TerminalBrand } from './enums/terminal-brand.enum';

@Entity('terminals')
@Index('UQ_terminals_host_port', ['host', 'port'], {
  unique: true,
})
@Index('IDX_terminals_school_active', ['schoolId', 'isActive'])
export class Terminal {
  @PrimaryGeneratedColumn({
    type: 'int',
    unsigned: true,
  })
  id!: number;

  @Column({
    type: 'varchar',
    length: 150,
  })
  name!: string;

  @Column({
    type: 'int',
    unsigned: true,
  })
  schoolId!: number;

  @ManyToOne(() => School, {
    nullable: false,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({
    name: 'schoolId',
    foreignKeyConstraintName: 'FK_terminals_school',
  })
  school!: School;

  @Column({
    type: 'enum',
    enum: TerminalDirection,
  })
  direction!: TerminalDirection;

  @Column({
    type: 'enum',
    enum: TerminalProtocol,
    default: TerminalProtocol.HTTP,
  })
  protocol!: TerminalProtocol;

  @Column({
    type: 'enum',
    enum: TerminalBrand,
    default: TerminalBrand.HIKVISION,
  })
  brand!: TerminalBrand;

  @Column({
    type: 'varchar',
    length: 253,
  })
  host!: string;

  @Column({
    type: 'smallint',
    unsigned: true,
    default: 80,
  })
  port!: number;

  @Column({
    type: 'varchar',
    length: 100,
  })
  username!: string;

  @Column({
    type: 'text',
    select: false,
  })
  passwordEncrypted!: string;

  @Column({
    type: 'boolean',
    default: true,
  })
  isActive!: boolean;

  /**
   * Maktabga yangi qo‘shilgan (yoki rasmi yangilangan) o‘qituvchi va
   * o‘quvchilar shu terminalga avtomatik yuklanadimi. Faqat SUPER_ADMIN
   * yoqadi; global o‘chirgich (`autoPersonSyncEnabled`) ham yoqilgan bo‘lishi kerak.
   */
  @Column({
    type: 'boolean',
    default: false,
  })
  autoPersonSync!: boolean;

  @Column({
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  archivedAt!: Date | null;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  model!: string | null;

  @Column({
    type: 'varchar',
    length: 150,
    nullable: true,
  })
  serialNumber!: string | null;

  @Column({
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastCheckedAt!: Date | null;

  @Column({ type: 'datetime', precision: 3, nullable: true })
  lastSeenAt!: Date | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  lastError!: string | null;

  @Column({ type: 'int', unsigned: true, default: 0 })
  consecutiveFailures!: number;

  @Column({
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastSuccessfulSyncAt!: Date | null;

  @Column({
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  syncStartAt!: Date | null;

  @Column({
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  eventsSyncedUntil!: Date | null;

  /** Eventlarni olish usuli: HTTP Push yoki polling. */
  @Column({
    type: 'enum',
    enum: TerminalEventSource,
    default: TerminalEventSource.PUSH,
  })
  eventSource!: TerminalEventSource;

  @Column({
    type: 'boolean',
    default: false,
  })
  pushEnabled!: boolean;

  @Column({
    type: 'char',
    length: 64,
    charset: 'ascii',
    collation: 'ascii_bin',
    nullable: true,
    select: false,
  })
  pushTokenHash!: string | null;

  @Column({
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  pushLastReceivedAt!: Date | null;

  @Column({
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  pushLastEventAt!: Date | null;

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
