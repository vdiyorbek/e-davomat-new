import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsIP,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';

import { TerminalDirection } from '../enums/terminal-direction.enum';
import { TerminalProtocol } from '../enums/terminal-protocol.enum';
import { TerminalEventSource } from '../enums/terminal-event-source.enum';
import { TerminalBrand } from '../enums/terminal-brand.enum';

const trimText = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class UpdateTerminalDto {
  @IsOptional()
  @Transform(trimText)
  @IsString()
  @Length(2, 150)
  name?: string;

  @IsOptional()
  @IsEnum(TerminalDirection)
  direction?: TerminalDirection;

  @IsOptional()
  @IsEnum(TerminalProtocol)
  protocol?: TerminalProtocol;

  @IsOptional()
  @Transform(trimText)
  @IsIP()
  host?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @Length(1, 100)
  username?: string;

  // Paroldagi bo'sh joylarni o'zgartirmaymiz.
  // Parol yuborilmasa, eskisi saqlanadi.
  @IsOptional()
  @IsString()
  @Length(1, 256)
  password?: string;

  /** Yuborilmasa — HIKVISION. */
  @IsOptional()
  @IsEnum(TerminalBrand, {
    message: 'brand HIKVISION yoki FACEAI bo‘lishi kerak',
  })
  brand?: TerminalBrand;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /** Yangi o‘qituvchi/o‘quvchilar shu terminalga avtomatik yuklansinmi. */
  @IsOptional()
  @IsBoolean()
  autoPersonSync?: boolean;

  @IsOptional()
  @IsEnum(TerminalEventSource, {
    message: 'eventSource PUSH yoki POLLING bo‘lishi kerak',
  })
  eventSource?: TerminalEventSource;
}
