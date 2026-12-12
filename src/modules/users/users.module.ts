import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { AccountStatusController } from './account-status.controller.js';
import { AccountStatusService } from './account-status.service.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';
@Module({imports:[DatabaseModule],controllers:[AccountStatusController,UsersController],providers:[AccountStatusService,UsersService]})
export class UsersModule {}
