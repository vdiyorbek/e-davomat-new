import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { UserRole } from '../enums/user-role.enum';

export enum UserSecurityFilter {
  /** Hech qachon kirmagan. */
  NEVER = 'never',
  /** Oxirgi kirish 30 kundan oldin. */
  INACTIVE_30 = 'inactive30',
  /** Vaqtinchalik parol hali almashtirilmagan. */
  TEMP_PASSWORD = 'tempPassword',
}

export enum UserTelegramFilter {
  LINKED = 'linked',
  NOT_LINKED = 'notLinked',
}

export class GetUsersQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  regionId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  districtId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  schoolId?: number;

  @IsOptional()
  @IsEnum(UserSecurityFilter)
  security?: UserSecurityFilter;

  @IsOptional()
  @IsEnum(UserTelegramFilter)
  telegram?: UserTelegramFilter;
}
