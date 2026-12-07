import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';

export class UpdateUserDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(2, 100)
  firstName?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(2, 100)
  lastName?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 100)
  middleName?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @Matches(/^[a-z0-9._]{3,50}$/, {
    message: 'Login 3–50 belgidan iborat bo‘lishi kerak',
  })
  login?: string;

  @IsOptional()
  @IsString()
  @Length(12, 128)
  password?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /** Telefon raqami (ixtiyoriy). Bo‘sh yuborilsa — o‘chiriladi. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === '' ? null : value,
  )
  @IsString()
  @Matches(/^\+?[0-9 ()-]{9,20}$/, {
    message: 'Telefon raqamini to‘g‘ri kiriting (masalan, +998 90 123 45 67)',
  })
  phoneNumber?: string | null;
}
