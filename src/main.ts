import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { readPort } from './util/config';

/** 完成数据库迁移后启动 HTTP 服务和同源页面。 */
async function bootstrap(): Promise<void> {
  const port = readPort(process.env.PORT);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { abortOnError: false });
  app.useStaticAssets(join(__dirname, '..', 'public'));
  app.enableShutdownHooks();

  try {
    await app.listen(port, '0.0.0.0');
  } catch (error) {
    await app.close();
    throw error;
  }
}

void bootstrap().catch((error: unknown) => {
  Logger.error(error instanceof Error ? error.message : String(error), 'Bootstrap');
  process.exitCode = 1;
});
