import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { DatabaseModule } from '../../database/database.module.js';
import { DatabaseService } from '../../database/database.service.js';
import { StaffAccessGuard } from '../../common/auth/staff-access.guard.js';
import { STAFF_AUTH, createStaffAuth } from './auth.factory.js';
import { StaffAuthService } from './auth.service.js';
import { PrincipalService } from './principal.service.js';
import { LoginLimiter } from './login-limiter.service.js';
import { StaffAuthController } from './auth.controller.js';

@Module({
  imports:[DatabaseModule,ConfigModule],
  controllers:[StaffAuthController],
  providers:[{provide:STAFF_AUTH,inject:[DatabaseService,ConfigService],useFactory:createStaffAuth},StaffAuthService,PrincipalService,LoginLimiter,{provide:APP_GUARD,useClass:StaffAccessGuard}],
  exports:[StaffAuthService,PrincipalService],
})
export class StaffAuthModule {}
