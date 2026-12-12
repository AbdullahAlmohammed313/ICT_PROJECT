import { Type } from 'class-transformer';
import { IsDateString,IsIn,IsInt,IsOptional,IsString,IsUUID,Matches,Max,MaxLength,Min } from 'class-validator';
export const REPORT_KINDS=['incoming','completed','overdue','employees','departments','directorates','citizens','daily-citizens','types','timing','external','missing','movement','employee-detail','department-detail'] as const;
export type ReportKind=typeof REPORT_KINDS[number];
export class ReportQueryDto {
  @IsIn(REPORT_KINDS) kind!:ReportKind;
  @IsOptional() @IsDateString({strict:true}) @Matches(/^\d{4}-\d{2}-\d{2}$/) from?:string;
  @IsOptional() @IsDateString({strict:true}) @Matches(/^\d{4}-\d{2}-\d{2}$/) to?:string;
  @IsOptional() @IsIn(['elapsed','admin']) overdueClock?:'elapsed'|'admin';
  @IsOptional() @IsIn(['open','completed']) overdueState?:'open'|'completed';
  @IsOptional() @IsUUID() typeId?:string;
  @IsOptional() @IsUUID() departmentId?:string;
  @IsOptional() @IsUUID() entityId?:string;
  @IsOptional() @IsUUID() transactionId?:string;
  @IsOptional() @IsString() @MaxLength(80) trackingNo?:string;
  @Type(()=>Number) @IsInt() @Min(1) @Max(1000000) page=1;
  @Type(()=>Number) @IsInt() @Min(1) @Max(100) pageSize=20;
}
