import { Body,Controller,Get,HttpCode,Param,ParseUUIDPipe,Post,Query } from '@nestjs/common';
import { CurrentStaff,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { PageQueryDto } from '../../common/http/page-query.dto.js';
import { success } from '../../common/http/api-response.js';
import { DocumentRequestReasonDto } from './dto/document-request.dto.js';
import { DocumentRequestService } from './document-request.service.js';
@Controller()
export class DocumentRequestController{
 constructor(private readonly requests:DocumentRequestService){}
 @RequirePermission('transaction.view') @Get('document-requests') list(@CurrentStaff() a:StaffPrincipal,@Query() q:PageQueryDto){return this.requests.list(a,q)}
 @RequirePermission('transaction.view') @Get('transactions/:id/document-requests') history(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Query() q:PageQueryDto){return this.requests.list(a,q,id)}
 @RequirePermission('transaction.view') @Get('document-requests/:id') async detail(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.requests.detail(a,id))}
 @RequirePermission('document.request') @Post('document-requests/:id/cancel') @HttpCode(200)
 async cancel(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:DocumentRequestReasonDto){return success(await this.requests.cancel(a,id,dto),'تم إلغاء طلب النواقص واستئناف المعالجة.')}
}

