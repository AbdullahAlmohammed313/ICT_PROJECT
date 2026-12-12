import { Body,Controller,Get,Param,Patch,Post,Query } from '@nestjs/common';
import { CurrentStaff,RequirePermission,SessionOnly } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { PageQueryDto } from '../../common/http/page-query.dto.js';
import { success } from '../../common/http/api-response.js';
import { RbacService } from './rbac.service.js';
import { CreateRoleDto,UpdateRoleDto } from './dto/role.dto.js';
@Controller()
export class RbacController {
  constructor(private readonly service:RbacService){}
  @SessionOnly() @Get('roles') list(@CurrentStaff() a:StaffPrincipal,@Query() q:PageQueryDto){return this.service.list(a,q)}
  @RequirePermission('role.manage') @Get('roles/:code') async get(@CurrentStaff() a:StaffPrincipal,@Param('code') code:string){return success(await this.service.get(a,code))}
  @RequirePermission('role.manage') @Post('roles') async create(@CurrentStaff() a:StaffPrincipal,@Body() dto:CreateRoleDto){return success(await this.service.create(a,dto),'تمت إضافة الدور بنجاح.')}
  @RequirePermission('role.manage') @Patch('roles/:code') async update(@CurrentStaff() a:StaffPrincipal,@Param('code') code:string,@Body() dto:UpdateRoleDto){return success(await this.service.update(a,code,dto),'تم تحديث الدور والصلاحيات.')}
  @RequirePermission('role.manage') @Get('permissions') permissions(@CurrentStaff() a:StaffPrincipal,@Query() q:PageQueryDto){return this.service.permissionList(a,q)}
}
