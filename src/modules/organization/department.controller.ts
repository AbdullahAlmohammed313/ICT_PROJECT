import { Body,Controller,Get,Param,ParseUUIDPipe,Patch,Post,Query } from '@nestjs/common';
import { CurrentStaff,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { DepartmentQueryDto } from './dto/department-query.dto.js';
import { success } from '../../common/http/api-response.js';
import { DepartmentService } from './department.service.js';
import { CreateDepartmentDto,UpdateDepartmentDto } from './dto/department.dto.js';
@Controller('departments')
@RequirePermission('org.manage')
export class DepartmentController {
  constructor(private readonly service:DepartmentService){}
  @Get() list(@CurrentStaff() staff:StaffPrincipal,@Query() q:DepartmentQueryDto){return this.service.list(staff,q)}
  @Get(':id') async get(@CurrentStaff() staff:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.service.get(staff,id))}
  @Post() async create(@CurrentStaff() staff:StaffPrincipal,@Body() dto:CreateDepartmentDto){return success(await this.service.create(staff,dto),'تمت إضافة القسم بنجاح.')}
  @Patch(':id') async update(@CurrentStaff() staff:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:UpdateDepartmentDto){return success(await this.service.update(staff,id,dto),'تم تحديث القسم بنجاح.')}
}
