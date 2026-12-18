import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminAuthController } from './controller/admin-auth.controller';
import { ChannelController } from './controller/channel.controller';
import { HealthController } from './controller/health.controller';
import { databaseOptions } from './database/database-options';
import { ApiErrorFilter } from './middleware/api-error.filter';
import { AdminGuard } from './middleware/admin.guard';
import { AdminAuthService } from './service/admin-auth.service';
import { AdminSessions } from './service/admin-sessions';
import { ChannelService } from './service/channel.service';
import { HealthService } from './service/health.service';
import { WebhookDeliveryService } from './service/webhook-delivery.service';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => ({ ...databaseOptions(), retryAttempts: 1 }),
    }),
  ],
  controllers: [HealthController, AdminAuthController, ChannelController],
  providers: [
    AdminAuthService, AdminSessions, AdminGuard, ChannelService, HealthService, WebhookDeliveryService,
    { provide: APP_FILTER, useClass: ApiErrorFilter },
  ],
})
export class AppModule {}
