import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { CommunicationsController } from './communications.controller.js';
import { CommunicationsService } from './communications.service.js';
@Module({imports:[DatabaseModule],controllers:[CommunicationsController],providers:[CommunicationsService]})
export class CommunicationsModule{}
