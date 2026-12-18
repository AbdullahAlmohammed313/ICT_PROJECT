import { Body,Controller,Get,HttpCode,Param,ParseUUIDPipe,Patch,Post,Query } from '@nestjs/common';
import { CurrentStaff,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { PageQueryDto } from '../../common/http/page-query.dto.js';
import { success } from '../../common/http/api-response.js';
import { ExternalEntitiesService } from './external-entities.service.js';
import { ExternalTransfersService } from './external-transfers.service.js';
import { ExternalEntityInputDto,ExternalEntityUpdateDto,SendExternalDto,ReturnExternalDto } from './dto/external.dto.js';
@Controller()
export class ExternalController{
  constructor(private readonly entities:ExternalEntitiesService,private readonly transfers:ExternalTransfersService){}
  @RequirePermission('external_entity.manage') @Get('external-entities') list(@CurrentStaff() a:StaffPrincipal,@Query() q:PageQueryDto){return this.entities.list(a,q)}
  @RequirePermission('transaction.send_external') @Get('external-entities/options') options(@CurrentStaff() a:StaffPrincipal,@Query() q:PageQueryDto){return this.entities.options(a,q)}
  @RequirePermission('external_entity.manage') @Get('external-entities/:id') async get(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.entities.get(a,id))}
  @RequirePermission('external_entity.manage') @Post('external-entities') async create(@CurrentStaff() a:StaffPrincipal,@Body() dto:ExternalEntityInputDto){return success(await this.entities.create(a,dto),'تمت إضافة الجهة الخارجية.')}
  @RequirePermission('external_entity.manage') @Patch('external-entities/:id') async update(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:ExternalEntityUpdateDto){return success(await this.entities.update(a,id,dto),'تم تعديل الجهة الخارجية.')}
  @RequirePermission('transaction.view') @Get('external-transfers') listTransfers(@CurrentStaff() a:StaffPrincipal,@Query() q:PageQueryDto){return this.transfers.list(a,q)}
  @RequirePermission('transaction.view') @Get('external-transfers/:id') async getTransfer(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.transfers.get(a,id))}
  @RequirePermission('transaction.view') @Get('transactions/:id/external-transfers') history(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Query() q:PageQueryDto){return this.transfers.list(a,q,id)}
  @RequirePermission('transaction.view') @Get('transactions/:id/external-actions') async actions(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.transfers.available(a,id))}
  @RequirePermission('transaction.send_external') @Post('transactions/:id/send-external') @HttpCode(200)
  async send(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:SendExternalDto){return success(await this.transfers.change(a,id,dto,true),'تم تسجيل خروج المعاملة إلى الجهة الخارجية.')}
  @RequirePermission('transaction.send_external') @Post('transactions/:id/return-external') @HttpCode(200)
  async returned(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:ReturnExternalDto){return success(await this.transfers.change(a,id,dto,false),'تم تسجيل عودة المعاملة من الجهة الخارجية.')}
}
