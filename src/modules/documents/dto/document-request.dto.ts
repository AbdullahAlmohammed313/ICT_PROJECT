import { Transform } from 'class-transformer';
import { IsString,Length } from 'class-validator';
import { VersionDto } from '../../transactions/dto/transaction-command.dto.js';
const trim=({value}:{value:unknown})=>typeof value==='string'?value.trim():value;
export class DocumentRequestReasonDto extends VersionDto{
 @Transform(trim) @IsString() @Length(1,2000) reason!:string;
}

