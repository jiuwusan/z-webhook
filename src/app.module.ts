import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminAuthController } from './controller/admin-auth.controller';
import { ChannelController } from './controller/channel.controller';
import { HealthController } from './controller/health.controller';
import { NotificationController } from './controller/notification.controller';
import { ProjectController } from './controller/project.controller';
import { SendLogController } from './controller/send-log.controller';
import { SettingsController } from './controller/settings.controller';
import { databaseOptions } from './database/database-options';
import { ApiErrorFilter } from './middleware/api-error.filter';
import { AdminGuard } from './middleware/admin.guard';
import { AdminAuthService } from './service/admin-auth.service';
import { AdminSessions } from './service/admin-sessions';
import { ChannelService } from './service/channel.service';
import { HealthService } from './service/health.service';
import { NotificationService } from './service/notification.service';
import { ProjectRateLimit } from './service/project-rate-limit.service';
import { ProjectService } from './service/project.service';
import { RecordedDeliveryService } from './service/recorded-delivery.service';
import { SendLogService } from './service/send-log.service';
import { SettingsService } from './service/settings.service';
import { WebhookDeliveryService } from './service/webhook-delivery.service';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => ({ ...databaseOptions(), retryAttempts: 1 }),
    }),
  ],
  controllers: [
    HealthController, AdminAuthController, ChannelController, ProjectController, NotificationController,
    SendLogController, SettingsController,
  ],
  providers: [
    AdminAuthService, AdminSessions, AdminGuard, ChannelService, HealthService, WebhookDeliveryService,
    ProjectRateLimit, ProjectService, NotificationService,
    RecordedDeliveryService, SendLogService, SettingsService,
    { provide: APP_FILTER, useClass: ApiErrorFilter },
  ],
})
export class AppModule {}
