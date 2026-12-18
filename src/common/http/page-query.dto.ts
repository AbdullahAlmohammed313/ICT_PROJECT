import { Type } from 'class-transformer';
import { IsInt, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
export class PageQueryDto {
  @Type(()=>Number) @IsInt() @Min(1) @Max(1000000)
  page = 1;
  @Type(()=>Number) @IsInt() @Min(1) @Max(100)
  pageSize = 20;
  @ValidateIf((_o,v)=>v!==undefined) @IsString() @MaxLength(100)
  search?: string;
}
