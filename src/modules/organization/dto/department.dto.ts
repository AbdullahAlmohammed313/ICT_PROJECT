import { Transform } from 'class-transformer';
import { IsString, Length, IsUUID, ValidateIf, IsBoolean } from 'class-validator';
export class CreateDepartmentDto {
  @Transform(({value})=>typeof value==='string'?value.trim():value) @IsString() @Length(1,200)
  name!: string;
  @IsUUID()
  directorateId!: string;
  @ValidateIf((_o,v)=>v!==null) @IsUUID()
  headUserId!: string|null;
  @IsBoolean()
  isSingleWindow!: boolean;
  @IsBoolean()
  isActive!: boolean;
}
export class UpdateDepartmentDto {
  @ValidateIf((_o,v)=>v!==undefined) @Transform(({value})=>typeof value==='string'?value.trim():value) @IsString() @Length(1,200)
  name?: string;
  @ValidateIf((_o,v)=>v!==undefined) @IsUUID()
  directorateId?: string;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsUUID()
  headUserId?: string|null;
  @ValidateIf((_o,v)=>v!==undefined) @IsBoolean()
  isSingleWindow?: boolean;
  @ValidateIf((_o,v)=>v!==undefined) @IsBoolean()
  isActive?: boolean;
}
