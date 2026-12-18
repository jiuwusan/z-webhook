import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminAuthController } from './controller/admin-auth.controller';
import { HealthController } from './controller/health.controller';
import { databaseOptions } from './database/database-options';
import { ApiErrorFilter } from './middleware/api-error.filter';
import { AdminAuthService } from './service/admin-auth.service';
import { AdminSessions } from './service/admin-sessions';
import { HealthService } from './service/health.service';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => ({ ...databaseOptions(), retryAttempts: 1 }),
    }),
  ],
  controllers: [HealthController, AdminAuthController],
  providers: [AdminAuthService, AdminSessions, HealthService, { provide: APP_FILTER, useClass: ApiErrorFilter }],
})
export class AppModule {}
