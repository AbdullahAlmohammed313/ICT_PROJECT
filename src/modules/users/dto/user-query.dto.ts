import { IsUUID,ValidateIf } from 'class-validator';
import { PageQueryDto } from '../../../common/http/page-query.dto.js';
export class UserQueryDto extends PageQueryDto {
  @ValidateIf((_o,v)=>v!==undefined) @IsUUID() departmentId?:string;
  @ValidateIf((_o,v)=>v!==undefined) @IsUUID() directorateId?:string;
}
