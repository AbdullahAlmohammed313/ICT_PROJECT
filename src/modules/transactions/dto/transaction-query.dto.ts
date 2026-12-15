import { IsIn,IsISO8601,IsUUID,ValidateIf } from 'class-validator';
import { PageQueryDto } from '../../../common/http/page-query.dto.js';
import { transactionStatus,type TransactionStatus } from '../../../database/schema/enums.js';
export class TransactionQueryDto extends PageQueryDto {
  @ValidateIf((_o,v)=>v!==undefined) @IsIn(transactionStatus.enumValues) status?:TransactionStatus;
  @ValidateIf((_o,v)=>v!==undefined) @IsUUID() typeId?:string;
  @ValidateIf((_o,v)=>v!==undefined) @IsUUID() departmentId?:string;
  @ValidateIf((_o,v)=>v!==undefined) @IsUUID() userId?:string;
  @ValidateIf((_o,v)=>v!==undefined) @IsISO8601({strict:true,strictSeparator:true}) createdFrom?:string;
  @ValidateIf((_o,v)=>v!==undefined) @IsISO8601({strict:true,strictSeparator:true}) createdTo?:string;
  @ValidateIf((_o,v)=>v!==undefined) @IsIn(['admin']) overdueClock?:'admin';
  @IsIn(['createdAt','-createdAt','trackingNo','-trackingNo']) sort='-createdAt';
}