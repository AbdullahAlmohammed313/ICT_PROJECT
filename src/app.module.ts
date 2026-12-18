import { ReportsModule } from './modules/reports/reports.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { CommunicationsModule } from './modules/communications/communications.module.js';
import { ExternalModule } from './modules/external/external.module.js';
import { PublicTrackingModule } from './modules/public-tracking/public-tracking.module.js';
import { TransactionsModule } from './modules/transactions/transactions.module.js';
import { RbacModule } from './modules/rbac/rbac.module.js';
import { OrganizationModule } from './modules/organization/organization.module.js';
import { TransactionTypesModule } from './modules/transaction-types/transaction-types.module.js';
import { DocumentsModule } from './modules/documents/documents.module.js';
import { Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { validateEnvironment } from './config/env.js';
import { HttpExceptionFilter } from './common/errors/http-exception.filter.js';
import { validationException } from './common/errors/validation-exception.js';
import { DatabaseModule } from './database/database.module.js';
import { CitizensModule } from './modules/citizens/citizens.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { StaffAuthModule } from './modules/auth/auth.module.js';
import { HealthModule } from './modules/health/health.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    DatabaseModule,
    HealthModule,
    StaffAuthModule,
    UsersModule,
    CitizensModule,
    OrganizationModule,
    TransactionTypesModule,
    DocumentsModule,
    CommunicationsModule,
    SettingsModule,
    NotificationsModule,
    AuditModule,
    DashboardModule,
    ReportsModule,
    RbacModule,
    TransactionsModule,
    PublicTrackingModule,
    ExternalModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useFactory: () =>
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
          validationError: { target: false, value: false },
          exceptionFactory: validationException,
        }),
    },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
  ],
})
export class AppModule {}
