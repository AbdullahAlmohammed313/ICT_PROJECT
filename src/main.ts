import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);
  app.set('trust proxy', config.getOrThrow<false | number | string>('TRUST_PROXY'));
  app.enableShutdownHooks();
  app.enableCors({ origin: config.getOrThrow<string>('CORS_ORIGINS').split(','), credentials: true });
  await app.listen(config.getOrThrow<number>('PORT'));
}

void bootstrap().catch(() => {
  new Logger('Bootstrap').error('MASAR API startup failed');
  process.exitCode = 1;
});
