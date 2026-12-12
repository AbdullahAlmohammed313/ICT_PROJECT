import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentStaff, RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { PageQueryDto } from '../../common/http/page-query.dto.js';
import { success } from '../../common/http/api-response.js';
import { CitizensService } from './citizens.service.js';
import { CreateCitizenDto, UpdateCitizenDto } from './dto/citizen.dto.js';
import { CitizenHistoryService } from './citizen-history.service.js';
@Controller('citizens')
@RequirePermission('citizen.manage')
export class CitizensController {
  constructor(private readonly service:CitizensService,private readonly history:CitizenHistoryService){}
  @RequirePermission('transaction.view')
  @Get(':id/transactions') historyList(@CurrentStaff() staff:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Query() q:PageQueryDto){return this.history.list(staff,id,q)}
  @Get() list(@CurrentStaff() staff:StaffPrincipal,@Query() q:PageQueryDto){return this.service.list(staff,q)}
  @Get(':id') async get(@CurrentStaff() staff:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.service.get(staff,id),'تم جلب بيانات المواطن بنجاح.')}
  @Post() async create(@CurrentStaff() staff:StaffPrincipal,@Body() dto:CreateCitizenDto){return success(await this.service.create(staff,dto),'تمت إضافة المواطن بنجاح.')}
  @Patch(':id') async update(@CurrentStaff() staff:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:UpdateCitizenDto){return success(await this.service.update(staff,id,dto),'تم تحديث بيانات المواطن بنجاح.')}
}
