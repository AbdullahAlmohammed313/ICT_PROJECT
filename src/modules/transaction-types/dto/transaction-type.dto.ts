import { Transform } from 'class-transformer';
import { IsString, Length, ValidateIf, MaxLength, IsInt, Min, Max, IsUUID, IsBoolean } from 'class-validator';
export class CreateTransactionTypeDto {
  @Transform(({value})=>typeof value==='string'?value.trim():value) @IsString() @Length(1,200)
  name!: string;
  @ValidateIf((_o,v)=>v!==null) @IsString() @MaxLength(2000)
  description!: string|null;
  @IsInt() @Min(1) @Max(3650)
  targetDays!: number;
  @IsUUID()
  initialDepartmentId!: string;
  @IsBoolean()
  isActive!: boolean;
}
export class UpdateTransactionTypeDto {
  @ValidateIf((_o,v)=>v!==undefined) @Transform(({value})=>typeof value==='string'?value.trim():value) @IsString() @Length(1,200)
  name?: string;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsString() @MaxLength(2000)
  description?: string|null;
  @ValidateIf((_o,v)=>v!==undefined) @IsInt() @Min(1) @Max(3650)
  targetDays?: number;
  @ValidateIf((_o,v)=>v!==undefined) @IsUUID()
  initialDepartmentId?: string;
  @ValidateIf((_o,v)=>v!==undefined) @IsBoolean()
  isActive?: boolean;
}
