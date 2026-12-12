import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { CitizensController } from './citizens.controller.js';
import { CitizensService } from './citizens.service.js';
import { CitizenHistoryService } from './citizen-history.service.js';
@Module({imports:[DatabaseModule],controllers:[CitizensController],providers:[CitizensService,CitizenHistoryService]})
export class CitizensModule {}
