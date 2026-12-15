import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { DocumentTypeController } from './document-type.controller.js';
import { DocumentTypeService } from './document-type.service.js';
import { DocumentRequestController } from './document-request.controller.js';
import { DocumentRequestService } from './document-request.service.js';
@Module({imports:[DatabaseModule],controllers:[DocumentTypeController,DocumentRequestController],providers:[DocumentTypeService,DocumentRequestService]})
export class DocumentsModule {}

