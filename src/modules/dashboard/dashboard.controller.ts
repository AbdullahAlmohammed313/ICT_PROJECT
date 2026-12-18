import { Controller,Get,Header,Query } from '@nestjs/common';
import { CurrentStaff,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { success } from '../../common/http/api-response.js';
import { DashboardQueryDto } from './dto/dashboard-query.dto.js';
import { DashboardService } from './dashboard.service.js';
@Controller('dashboard')
@RequirePermission('dashboard.view')
export class DashboardController{
  constructor(private readonly dashboard:DashboardService){}
  @Get('summary') @Header('Cache-Control','no-store, private')
  async summary(@CurrentStaff() actor:StaffPrincipal,@Query() q:DashboardQueryDto){return success(await this.dashboard.summary(actor,q))}
}
