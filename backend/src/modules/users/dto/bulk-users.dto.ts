import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  Min,
} from 'class-validator';

export class BulkUsersDto {
  @IsIn(['block', 'activate', 'reset-password'])
  action!: 'block' | 'activate' | 'reset-password';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids!: number[];
}
