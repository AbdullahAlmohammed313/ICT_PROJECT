import { DeadlineNotificationsService } from './deadline-notifications.service.js';
import { StaffAuthModule } from '../auth/auth.module.js';
import { NotificationStreamService } from './notification-stream.service.js';
import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
@Module({imports:[DatabaseModule,StaffAuthModule],controllers:[NotificationsController],providers:[NotificationsService,NotificationStreamService,DeadlineNotificationsService]})
export class NotificationsModule{}