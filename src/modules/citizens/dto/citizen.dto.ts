import { Transform } from 'class-transformer';
import { IsString, Length, Matches, ValidateIf } from 'class-validator';
import { normalizeDigits, normalizePhone } from '../citizen-normalization.js';
const trim = (v: unknown) => typeof v==='string'?v.trim():v;
export class CreateCitizenDto {
  @Transform(({value})=>trim(value)) @IsString() @Length(1,200)
  fullName!: string;
  @Transform(({value})=>typeof value==='string'?normalizeDigits(value.trim()):value) @IsString() @Matches(/^[0-9]{11}$/)
  nationalId!: string;
  @Transform(({value})=>typeof value==='string'?normalizePhone(value):value) @IsString() @Matches(/^09[0-9]{8}$/)
  phone!: string;
  @Transform(({value})=>typeof value==='string'?normalizePhone(value):value) @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsString() @Matches(/^09[0-9]{8}$/)
  whatsappPhone?: string|null;
}
export class UpdateCitizenDto {
  @ValidateIf((_o,v)=>v!==undefined) @Transform(({value})=>trim(value)) @IsString() @Length(1,200)
  fullName?: string;
  @ValidateIf((_o,v)=>v!==undefined) @Transform(({value})=>typeof value==='string'?normalizeDigits(value.trim()):value) @IsString() @Matches(/^[0-9]{11}$/)
  nationalId?: string;
  @ValidateIf((_o,v)=>v!==undefined) @Transform(({value})=>typeof value==='string'?normalizePhone(value):value) @IsString() @Matches(/^09[0-9]{8}$/)
  phone?: string;
  @Transform(({value})=>typeof value==='string'?normalizePhone(value):value) @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsString() @Matches(/^09[0-9]{8}$/)
  whatsappPhone?: string|null;
}
