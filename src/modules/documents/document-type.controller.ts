import { Body,Controller,Get,Param,ParseUUIDPipe,Patch,Post,Query } from '@nestjs/common';
import { CurrentStaff,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { PageQueryDto } from '../../common/http/page-query.dto.js';
import { success } from '../../common/http/api-response.js';
import { DocumentTypeService } from './document-type.service.js';
import { CreateDocumentTypeDto,UpdateDocumentTypeDto } from './dto/document-type.dto.js';
@Controller('document-types')
@RequirePermission('type.manage')
export class DocumentTypeController {
  constructor(private readonly service:DocumentTypeService){}
  @Get() list(@CurrentStaff() staff:StaffPrincipal,@Query() q:PageQueryDto){return this.service.list(staff,q)}
  @Get(':id') async get(@CurrentStaff() staff:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.service.get(staff,id))}
  @Post() async create(@CurrentStaff() staff:StaffPrincipal,@Body() dto:CreateDocumentTypeDto){return success(await this.service.create(staff,dto),'تمت إضافة نوع الوثيقة بنجاح.')}
  @Patch(':id') async update(@CurrentStaff() staff:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:UpdateDocumentTypeDto){return success(await this.service.update(staff,id,dto),'تم تحديث نوع الوثيقة بنجاح.')}
}
