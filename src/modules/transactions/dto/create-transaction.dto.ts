import { Transform } from 'class-transformer';
import { IsString,IsUUID,Length,MaxLength,ValidateIf } from 'class-validator';
const trim=({value}:{value:unknown})=>typeof value==='string'?value.trim():value;
export class CreateTransactionDto{
  @IsUUID() citizenId!:string;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsUUID() submitterCitizenId?:string|null;
  @IsUUID() typeId!:string;
  @Transform(trim) @IsString() @Length(1,300) subject!:string;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @Transform(trim) @IsString() @MaxLength(5000) description?:string|null;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsUUID() initialAssigneeId?:string|null;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @Transform(trim) @IsString() @Length(1,500) limitOverrideReason?:string|null;
}
