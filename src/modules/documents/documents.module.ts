import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { DocumentTypeController } from './document-type.controller.js';
import { DocumentTypeService } from './document-type.service.js';
@Module({imports:[DatabaseModule],controllers:[DocumentTypeController],providers:[DocumentTypeService]})
export class DocumentsModule {}
