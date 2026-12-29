import { Body,Controller,Get,Param,ParseArrayPipe,ParseUUIDPipe,Put } from '@nestjs/common';
import { CurrentStaff,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { arrayValidationException } from '../../common/errors/validation-exception.js';
import { success } from '../../common/http/api-response.js';
import { RequirementsService } from './requirements.service.js';
import { RequirementDto } from './dto/requirement.dto.js';
@Controller('transaction-types/:id/requirements')
@RequirePermission('type.manage')
export class RequirementsController{
  constructor(private readonly service:RequirementsService){}
  @Get() async list(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.service.list(actor,id))}
  @Put() async replace(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body(new ParseArrayPipe({items:RequirementDto,whitelist:true,forbidNonWhitelisted:true,exceptionFactory:arrayValidationException})) items:RequirementDto[]){return success(await this.service.replace(actor,id,items),'تم تحديث متطلبات المعاملة.')}
}
