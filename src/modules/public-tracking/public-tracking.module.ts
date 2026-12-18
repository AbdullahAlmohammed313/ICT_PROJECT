import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { PublicTrackingController } from './public-tracking.controller.js';
import { PublicTrackingService } from './public-tracking.service.js';
import { PublicRateLimitService } from './public-rate-limit.service.js';
@Module({imports:[DatabaseModule],controllers:[PublicTrackingController],providers:[PublicTrackingService,PublicRateLimitService],exports:[PublicRateLimitService]})
export class PublicTrackingModule{}
