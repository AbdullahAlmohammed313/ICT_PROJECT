import { Transform } from 'class-transformer';
import { IsIn,IsString,IsUUID,Length,Matches,ValidateIf } from 'class-validator';
import { VersionDto } from '../../transactions/dto/transaction-command.dto.js';
export class CitizenUploadDto{
  @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) token!:string;
  @IsUUID() itemId!:string;
}
export class ReviewDocumentDto extends VersionDto{
  @IsIn(['ACCEPTED','REJECTED']) decision!:'ACCEPTED'|'REJECTED';
  @ValidateIf(o=>o.decision==='REJECTED'||o.reason!==undefined&&o.reason!==null) @Transform(({value})=>typeof value==='string'?value.trim():value) @IsString() @Length(1,2000) reason?:string|null;
}
