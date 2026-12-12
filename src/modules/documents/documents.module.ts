import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { DocumentTypeController } from './document-type.controller.js';
import { DocumentTypeService } from './document-type.service.js';
import { DocumentRequestController } from './document-request.controller.js';
import { DocumentRequestService } from './document-request.service.js';
import { PublicDocumentAccessService } from './public-document-access.service.js';
import { PublicTrackingModule } from '../public-tracking/public-tracking.module.js';
import { DocumentUploadController,PublicUploadGuard,UploadCapacityInterceptor } from './document-upload.controller.js';
import { DocumentUploadService } from './document-upload.service.js';
import { PrivateDocumentStorageService } from './private-document-storage.service.js';
@Module({imports:[DatabaseModule,PublicTrackingModule],controllers:[DocumentTypeController,DocumentRequestController,DocumentUploadController],providers:[DocumentTypeService,DocumentRequestService,PublicDocumentAccessService,PublicUploadGuard,UploadCapacityInterceptor,DocumentUploadService,PrivateDocumentStorageService]})
export class DocumentsModule {}
