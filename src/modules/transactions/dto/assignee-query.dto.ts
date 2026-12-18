import { IsUUID } from 'class-validator';
import { PageQueryDto } from '../../../common/http/page-query.dto.js';
export class AssigneeQueryDto extends PageQueryDto {
  @IsUUID() departmentId!:string;
}
