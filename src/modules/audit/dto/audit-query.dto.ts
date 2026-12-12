import { Type } from 'class-transformer';
import { IsDateString,IsInt,IsOptional,IsString,IsUUID,Max,MaxLength,Min } from 'class-validator';
export class AuditQueryDto{
  @Type(()=>Number) @IsInt() @Min(1) @Max(1000000) page=1;
  @Type(()=>Number) @IsInt() @Min(1) @Max(100) pageSize=20;
  @IsOptional() @IsUUID() actorId?:string;
  @IsOptional() @IsString() @MaxLength(120) action?:string;
  @IsOptional() @IsString() @MaxLength(120) entityType?:string;
  @IsOptional() @IsString() @MaxLength(100) search?:string;
  @IsOptional() @IsDateString() from?:string;
  @IsOptional() @IsDateString() to?:string;
}
