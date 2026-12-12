import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { AccountStatusController } from './account-status.controller.js';
import { AccountStatusService } from './account-status.service.js';
@Module({imports:[DatabaseModule],controllers:[AccountStatusController],providers:[AccountStatusService]})
export class UsersModule {}
