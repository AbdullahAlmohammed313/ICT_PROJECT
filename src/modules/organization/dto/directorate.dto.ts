import { Transform } from 'class-transformer';
import { IsString, Length, IsBoolean, ValidateIf } from 'class-validator';
export class CreateDirectorateDto {
  @Transform(({value})=>typeof value==='string'?value.trim():value) @IsString() @Length(1,200)
  name!: string;
  @IsBoolean()
  isActive!: boolean;
}
export class UpdateDirectorateDto {
  @ValidateIf((_o,v)=>v!==undefined) @Transform(({value})=>typeof value==='string'?value.trim():value) @IsString() @Length(1,200)
  name?: string;
  @ValidateIf((_o,v)=>v!==undefined) @IsBoolean()
  isActive?: boolean;
}
