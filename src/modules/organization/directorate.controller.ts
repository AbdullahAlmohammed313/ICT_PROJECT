import { Body,Controller,Get,Param,ParseUUIDPipe,Patch,Post,Query } from '@nestjs/common';
import { CurrentStaff,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { PageQueryDto } from '../../common/http/page-query.dto.js';
import { success } from '../../common/http/api-response.js';
import { DirectorateService } from './directorate.service.js';
import { CreateDirectorateDto,UpdateDirectorateDto } from './dto/directorate.dto.js';
@Controller('directorates')
@RequirePermission('org.manage')
export class DirectorateController {
  constructor(private readonly service:DirectorateService){}
  @Get() list(@CurrentStaff() staff:StaffPrincipal,@Query() q:PageQueryDto){return this.service.list(staff,q)}
  @Get(':id') async get(@CurrentStaff() staff:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.service.get(staff,id))}
  @Post() async create(@CurrentStaff() staff:StaffPrincipal,@Body() dto:CreateDirectorateDto){return success(await this.service.create(staff,dto),'تمت إضافة المديرية بنجاح.')}
  @Patch(':id') async update(@CurrentStaff() staff:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:UpdateDirectorateDto){return success(await this.service.update(staff,id,dto),'تم تحديث المديرية بنجاح.')}
}
