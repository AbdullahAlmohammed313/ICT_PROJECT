import { Transform } from 'class-transformer';
import { IsString,Length,Matches,IsUUID,ValidateIf } from 'class-validator';
const trim=({value}:{value:unknown})=>typeof value==='string'?value.trim():value;
export class CreateUserDto {
  @Transform(trim) @IsString() @Length(1,200) name!:string;
  @Transform(({value})=>typeof value==='string'?value.trim().toLowerCase():value) @IsString() @Matches(/^[a-z0-9_.-]{3,30}$/) username!:string;
  @IsString() @Matches(/^[A-Z][A-Z0-9_]{0,63}$/) roleCode!:string;
  @ValidateIf((_o,v)=>v!==null) @IsUUID() departmentId!:string|null;
  @ValidateIf((_o,v)=>v!==null) @IsUUID() directorateId!:string|null;
  @IsString() @Length(12,128) password!:string;
}
export class UpdateUserDto {
  @ValidateIf((_o,v)=>v!==undefined) @Transform(trim) @IsString() @Length(1,200) name?:string;
  @ValidateIf((_o,v)=>v!==undefined) @IsString() @Matches(/^[A-Z][A-Z0-9_]{0,63}$/) roleCode?:string;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsUUID() departmentId?:string|null;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsUUID() directorateId?:string|null;
}
export class ResetPasswordDto {
  @IsString() @Length(12,128) password!:string;
}
