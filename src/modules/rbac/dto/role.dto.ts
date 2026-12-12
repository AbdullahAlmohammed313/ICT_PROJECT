import { Type,Transform } from 'class-transformer';
import { ArrayMaxSize,IsArray,IsBoolean,IsIn,IsString,Length,Matches,MaxLength,ValidateIf,ValidateNested } from 'class-validator';
const trim=({value}:{value:unknown})=>typeof value==='string'?value.trim():value;
export class GrantDto {
  @IsString() @Matches(/^[a-z][a-z_.]{1,79}$/) code!:string;
  @IsIn(['OWN','DEPARTMENT','DIRECTORATE','ALL']) scope!:'OWN'|'DEPARTMENT'|'DIRECTORATE'|'ALL';
}
export class CreateRoleDto {
  @IsString() @Matches(/^[A-Z][A-Z0-9_]{0,63}$/) code!:string;
  @Transform(trim) @IsString() @Length(1,200) nameAr!:string;
  @ValidateIf((_o,v)=>v!==null) @IsString() @MaxLength(2000) description!:string|null;
  @IsIn(['NONE','DEPARTMENT','DIRECTORATE']) anchor!:'NONE'|'DEPARTMENT'|'DIRECTORATE';
  @IsBoolean() isActive!:boolean;
  @IsArray() @ArrayMaxSize(100) @ValidateNested({each:true}) @Type(()=>GrantDto) permissions!:GrantDto[];
}
export class UpdateRoleDto {
  @ValidateIf((_o,v)=>v!==undefined) @Transform(trim) @IsString() @Length(1,200) nameAr?:string;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsString() @MaxLength(2000) description?:string|null;
  @ValidateIf((_o,v)=>v!==undefined) @IsIn(['NONE','DEPARTMENT','DIRECTORATE']) anchor?:'NONE'|'DEPARTMENT'|'DIRECTORATE';
  @ValidateIf((_o,v)=>v!==undefined) @IsBoolean() isActive?:boolean;
  @ValidateIf((_o,v)=>v!==undefined) @IsArray() @ArrayMaxSize(100) @ValidateNested({each:true}) @Type(()=>GrantDto) permissions?:GrantDto[];
}
