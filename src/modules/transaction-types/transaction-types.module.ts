import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { TransactionTypeController } from './transaction-type.controller.js';
import { TransactionTypeService } from './transaction-type.service.js';
import { RequirementsService } from './requirements.service.js';
import { RequirementsController } from './requirements.controller.js';
@Module({imports:[DatabaseModule],controllers:[TransactionTypeController,RequirementsController],providers:[TransactionTypeService,RequirementsService]})
export class TransactionTypesModule {}
