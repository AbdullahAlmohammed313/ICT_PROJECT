import { Controller,Get,Header,Param,ParseIntPipe,Query } from '@nestjs/common';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { CurrentStaff,RequirePermission } from '../../common/auth/access.decorators.js';
import { success } from '../../common/http/api-response.js';
import { AuditQueryDto } from './dto/audit-query.dto.js';
import { AuditService } from './audit.service.js';
@Controller('audit-logs')
@RequirePermission('audit.view')
export class AuditController{
  constructor(private readonly audit:AuditService){}
  @Get() @Header('Cache-Control','no-store, private')
  list(@CurrentStaff() a:StaffPrincipal,@Query() q:AuditQueryDto){return this.audit.list(a,q)}
  @Get(':id') @Header('Cache-Control','no-store, private')
  async detail(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseIntPipe) id:number){return success(await this.audit.detail(a,id))}
}
