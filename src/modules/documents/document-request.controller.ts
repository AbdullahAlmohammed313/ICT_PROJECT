import { Body,Controller,Get,Header,HttpCode,Param,ParseUUIDPipe,Post,Query,Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentStaff,Public,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { PageQueryDto } from '../../common/http/page-query.dto.js';
import { success } from '../../common/http/api-response.js';
import { VersionDto } from '../transactions/dto/transaction-command.dto.js';
import { CreateDocumentRequestDto,DocumentRequestReasonDto,PublicUploadAccessDto } from './dto/document-request.dto.js';
import { DocumentRequestService } from './document-request.service.js';
import { PublicDocumentAccessService } from './public-document-access.service.js';
import { PublicRateLimitService } from '../public-tracking/public-rate-limit.service.js';
@Controller()
export class DocumentRequestController{
  constructor(private readonly requests:DocumentRequestService,private readonly access:PublicDocumentAccessService,private readonly limit:PublicRateLimitService){}
  @RequirePermission('transaction.view') @Get('document-requests') list(@CurrentStaff() a:StaffPrincipal,@Query() q:PageQueryDto){return this.requests.list(a,q)}
  @RequirePermission('document.review') @Get('document-review') queue(@CurrentStaff() a:StaffPrincipal,@Query() q:PageQueryDto){return this.requests.list(a,q,undefined,true)}
  @RequirePermission('transaction.view') @Get('transactions/:id/document-requests') history(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Query() q:PageQueryDto){return this.requests.list(a,q,id)}
  @RequirePermission('transaction.view') @Get('document-requests/:id') async detail(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.requests.detail(a,id))}
  @RequirePermission('transaction.view') @Get('transactions/:id/document-actions') async actions(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.requests.actions(a,id))}
  @RequirePermission('document.request') @Get('transactions/:id/document-options') options(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Query() q:PageQueryDto){return this.requests.options(a,id,q)}
  @RequirePermission('document.request') @Post('transactions/:id/document-requests') async create(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:CreateDocumentRequestDto){return success(await this.requests.create(a,id,dto),'تم إنشاء طلب النواقص ووضع المعاملة بانتظار المواطن.')}
  @RequirePermission('document.request') @Post('document-requests/:id/link') @HttpCode(200) @Header('Cache-Control','no-store')
  async link(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:VersionDto){return success(await this.requests.manage(a,id,dto,'issue'),'تم إصدار رابط استكمال جديد وإبطال الرابط السابق.')}
  @RequirePermission('document.request') @Post('document-requests/:id/revoke') @HttpCode(200)
  async revoke(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:DocumentRequestReasonDto){return success(await this.requests.manage(a,id,dto,'revoke'),'تم إبطال رابط الاستكمال.')}
  @RequirePermission('document.request') @Post('document-requests/:id/cancel') @HttpCode(200)
  async cancel(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:DocumentRequestReasonDto){return success(await this.requests.manage(a,id,dto,'cancel'),'تم إلغاء طلب النواقص واستئناف المعالجة.')}
  @Public() @Post('public/document-request') @HttpCode(200) @Header('Cache-Control','no-store, private') @Header('Referrer-Policy','no-referrer')
  async publicRequest(@Req() req:Request,@Body() dto:PublicUploadAccessDto){this.limit.check(req.ip??req.socket.remoteAddress??'unknown');return success(await this.access.get(dto.token),'تم جلب طلب الاستكمال.')}
}
