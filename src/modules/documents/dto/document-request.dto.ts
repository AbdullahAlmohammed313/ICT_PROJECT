import { Type,Transform } from 'class-transformer';
import { ArrayMaxSize,ArrayMinSize,IsArray,IsBoolean,IsISO8601,IsString,IsUUID,Length,Matches,ValidateIf,ValidateNested } from 'class-validator';
import { VersionDto } from '../../transactions/dto/transaction-command.dto.js';
const trim=({value}:{value:unknown})=>typeof value==='string'?value.trim():value;
export class RequestedItemDto{
  @IsUUID() documentTypeId!:string;
  @IsBoolean() isMandatory!:boolean;
}
export class CreateDocumentRequestDto extends VersionDto{
  @Transform(trim) @IsString() @Length(1,2000) message!:string;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsISO8601({strict:true,strictSeparator:true}) @Matches(/(?:Z|[+-]\d{2}:\d{2})$/i) dueAt?:string|null;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({each:true}) @Type(()=>RequestedItemDto) items!:RequestedItemDto[];
}
export class DocumentRequestReasonDto extends VersionDto{
  @Transform(trim) @IsString() @Length(1,2000) reason!:string;
}
export class PublicUploadAccessDto{
  @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) token!:string;
}
