import { Transform } from 'class-transformer';
import { IsISO8601,IsString,IsUUID,Length,Matches,MaxLength,ValidateIf } from 'class-validator';
const trim=({value}:{value:unknown})=>typeof value==='string'?value.trim():value;
export class VersionDto {
  @IsISO8601({strict:true,strictSeparator:true}) @Matches(/(?:Z|[+-]\d{2}:\d{2})$/i) expectedLastEventAt!:string;
}
export class CommandDto extends VersionDto {
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @Transform(trim) @IsString() @MaxLength(2000) note?:string|null;
}
export class AssignCommandDto extends CommandDto { @IsUUID() userId!:string; }
export class TransferCommandDto extends CommandDto {
  @IsUUID() departmentId!:string;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsUUID() userId?:string|null;
}
export class RedirectCommandDto extends VersionDto {
  @IsUUID() departmentId!:string;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsUUID() userId?:string|null;
  @Transform(trim) @IsString() @Length(1,2000) note!:string;
}
export class ReasonCommandDto extends VersionDto {
  @Transform(trim) @IsString() @Length(1,2000) reason!:string;
}
export class ReopenCommandDto extends ReasonCommandDto {
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsUUID() departmentId?:string|null;
}
export class NoteCommandDto extends VersionDto {
  @Transform(trim) @IsString() @Length(1,2000) note!:string;
}
