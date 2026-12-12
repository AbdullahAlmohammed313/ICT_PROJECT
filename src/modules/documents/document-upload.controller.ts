import { Body,CallHandler,CanActivate,Controller,ExecutionContext,Get,Header,HttpCode,Injectable,NestInterceptor,Param,ParseUUIDPipe,Post,Query,Res,UploadedFile,UseGuards,UseInterceptors } from '@nestjs/common';
import { defer,finalize } from 'rxjs';
import { ApiException } from '../../common/errors/api-exception.js';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request,Response } from 'express';
import { CurrentStaff,Public,RequirePermission } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { PageQueryDto } from '../../common/http/page-query.dto.js';
import { success } from '../../common/http/api-response.js';
import { PublicRateLimitService } from '../public-tracking/public-rate-limit.service.js';
import { CitizenUploadDto,ReviewDocumentDto } from './dto/document-upload.dto.js';
import { DocumentUploadService } from './document-upload.service.js';
import { MAX_UPLOAD_BYTES,type IncomingFile } from './private-document-storage.service.js';
@Injectable()
export class PublicUploadGuard implements CanActivate{
  constructor(private readonly limit:PublicRateLimitService){}
  canActivate(ctx:ExecutionContext){const req=ctx.switchToHttp().getRequest<Request>();this.limit.check(req.ip??req.socket.remoteAddress??'unknown');return true}
}
// Bound buffered multipart work before Multer allocates memory, for staff and public alike.
@Injectable()
export class UploadCapacityInterceptor implements NestInterceptor{
  private active=0;
  intercept(_ctx:ExecutionContext,next:CallHandler){
    return defer(()=>{
      if(this.active>=4)throw new ApiException('DOCUMENT_UPLOAD_BUSY');
      this.active++;
      return next.handle().pipe(finalize(()=>{this.active--}));
    });
  }
}
const upload=FileInterceptor('file',{limits:{fileSize:MAX_UPLOAD_BYTES,files:1,fields:2,parts:3,fieldSize:256}});
@Controller()
export class DocumentUploadController{
  constructor(private readonly service:DocumentUploadService){}
  @Public() @Post('public/document-upload') @UseGuards(PublicUploadGuard) @UseInterceptors(UploadCapacityInterceptor,upload) @Header('Cache-Control','no-store, private') @Header('Referrer-Policy','no-referrer')
  async citizen(@Body() dto:CitizenUploadDto,@UploadedFile() file:IncomingFile){return success(await this.service.upload({token:dto.token},dto.itemId,file),'تم رفع الوثيقة وفحصها.')}
  @RequirePermission('document.request') @Post('requested-documents/:id/upload') @UseInterceptors(UploadCapacityInterceptor,upload)
  async staff(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@UploadedFile() file:IncomingFile){return success(await this.service.upload({staff:a},id,file),'تم رفع الوثيقة وفحصها.')}
  @RequirePermission('transaction.view') @Get('document-requests/:id/uploads')
  async list(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Query() q:PageQueryDto){return this.service.list(a,id,q)}
  @RequirePermission('document.review') @Get('document-uploads/:id/file') @Header('Cache-Control','no-store, private') @Header('X-Content-Type-Options','nosniff') @Header('Content-Security-Policy',"default-src 'none'; sandbox")
  async file(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Res() res:Response){const {bytes,mime}=await this.service.download(a,id);res.type(mime).set('Content-Disposition','attachment; filename="document.'+(mime==='application/pdf'?'pdf':mime==='image/jpeg'?'jpg':mime==='image/png'?'png':'bin')+'"').send(bytes)}
  @RequirePermission('document.review') @Post('document-uploads/:id/review') @HttpCode(200)
  async review(@CurrentStaff() a:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:ReviewDocumentDto){return success(await this.service.review(a,id,dto),'تم تسجيل نتيجة المراجعة.')}
}
