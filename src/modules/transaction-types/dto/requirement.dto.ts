import { IsBoolean,IsInt,IsString,IsUUID,Max,MaxLength,Min,ValidateIf } from 'class-validator';
export class RequirementDto {
  @IsUUID() documentTypeId!:string;
  @IsBoolean() isMandatory!:boolean;
  @ValidateIf((_o,v)=>v!==null) @IsString() @MaxLength(1000) notes!:string|null;
  @IsInt() @Min(0) @Max(32767) sortOrder!:number;
}
