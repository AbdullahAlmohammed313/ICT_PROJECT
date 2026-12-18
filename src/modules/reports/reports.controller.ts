import { Controller,Get,Header,Query } from '@nestjs/common';
import { CurrentStaff,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { ReportQueryDto } from './dto/report-query.dto.js';
import { ReportsService } from './reports.service.js';
@Controller('reports')
@RequirePermission('report.view')
export class ReportsController {
  constructor(private readonly reports:ReportsService){}
  @Get() @Header('Cache-Control','no-store, private')
  list(@CurrentStaff() actor:StaffPrincipal,@Query() query:ReportQueryDto){return this.reports.list(actor,query);}
}
