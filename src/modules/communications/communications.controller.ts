import { Body,Controller,Get,Header,HttpCode,Param,ParseUUIDPipe,Post,Query } from '@nestjs/common';
import { CurrentStaff,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { PageQueryDto } from '../../common/http/page-query.dto.js';
import { success } from '../../common/http/api-response.js';
import { CreateCommunicationDto } from './dto/create-communication.dto.js';
import { CommunicationsService } from './communications.service.js';
@Controller('transactions')
export class CommunicationsController{
  constructor(private readonly communications:CommunicationsService){}
  @RequirePermission('transaction.view') @Get(':id/communications') @Header('Cache-Control','no-store, private')
  list(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Query() q:PageQueryDto){return this.communications.list(a,id,q)}
  @RequirePermission('transaction.view') @Get(':id/communication-actions') @Header('Cache-Control','no-store, private')
  async actions(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.communications.actions(a,id))}
  @RequirePermission('communication.log') @Post(':id/communications') @HttpCode(201) @Header('Cache-Control','no-store')
  async create(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:CreateCommunicationDto){return success(await this.communications.create(a,id,dto),'تم تسجيل محاولة التواصل مع المواطن.')}
}
