import { IsIn,IsUUID,ValidateIf } from 'class-validator';
export class LifecycleAssigneeQueryDto{
  @IsUUID() departmentId!:string;
  @ValidateIf((_o,v)=>v!==undefined) @IsIn(['assign','redirect','finish-and-transfer']) action?:'assign'|'redirect'|'finish-and-transfer';
}
