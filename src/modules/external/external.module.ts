import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { ExternalController } from './external.controller.js';
import { ExternalEntitiesService } from './external-entities.service.js';
import { ExternalTransfersService } from './external-transfers.service.js';
@Module({imports:[DatabaseModule],controllers:[ExternalController],providers:[ExternalEntitiesService,ExternalTransfersService]})
export class ExternalModule{}
