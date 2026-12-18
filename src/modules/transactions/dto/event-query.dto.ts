import { IsIn,ValidateIf } from 'class-validator';
import { PageQueryDto } from '../../../common/http/page-query.dto.js';
import { transactionEventType,type TransactionEventType } from '../../../database/schema/enums.js';
export class EventQueryDto extends PageQueryDto {
  @ValidateIf((_o,v)=>v!==undefined) @IsIn(transactionEventType.enumValues) eventType?:TransactionEventType;
}
