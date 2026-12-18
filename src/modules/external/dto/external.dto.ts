import { Transform } from 'class-transformer';
import { IsBoolean,IsString,IsUUID,Length,MaxLength,ValidateIf } from 'class-validator';
import { VersionDto } from '../../transactions/dto/transaction-command.dto.js';
const trim=({value}:{value:unknown})=>typeof value==='string'?value.trim():value;
export class ExternalEntityInputDto{
  @Transform(trim) @IsString() @Length(1,200) name!:string;
  @ValidateIf((_o,v)=>v!==null) @Transform(trim) @IsString() @MaxLength(200) kind!:string|null;
  @ValidateIf((_o,v)=>v!==null) @Transform(trim) @IsString() @MaxLength(1000) contactInfo!:string|null;
  @IsBoolean() isActive!:boolean;
}
export class ExternalEntityUpdateDto{
  @ValidateIf((_o,v)=>v!==undefined) @Transform(trim) @IsString() @Length(1,200) name?:string;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @Transform(trim) @IsString() @MaxLength(200) kind?:string|null;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @Transform(trim) @IsString() @MaxLength(1000) contactInfo?:string|null;
  @ValidateIf((_o,v)=>v!==undefined) @IsBoolean() isActive?:boolean;
}
export class SendExternalDto extends VersionDto{
  @IsUUID() externalEntityId!:string;
  @Transform(trim) @IsString() @Length(1,2000) reason!:string;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @Transform(trim) @IsString() @MaxLength(200) referenceNo?:string|null;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @Transform(trim) @IsString() @MaxLength(500) location?:string|null;
}
export class ReturnExternalDto extends VersionDto{
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @Transform(trim) @IsString() @MaxLength(2000) note?:string|null;
}
