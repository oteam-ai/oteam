import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { IoAdapter } from '@nestjs/platform-socket.io';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { ensureDatabaseUrl } from './config/paths';
import { getWebOrigins } from './config/web-origins';
import { I18nService } from './i18n/i18n.service';
import { createValidationPipe } from './i18n/validation-pipe';

async function bootstrap(): Promise<void> {
  ensureDatabaseUrl();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.setGlobalPrefix('api');
  app.enableCors({
    origin: getWebOrigins(),
    credentials: true,
  });
  app.use(cookieParser());
  app.useWebSocketAdapter(new IoAdapter(app));
  const i18n = app.get(I18nService);
  app.useGlobalPipes(createValidationPipe(i18n));

  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port);
  console.log(
    `oteam api listening on http://localhost:${port}/api (OTEAM_HOME=${process.env.OTEAM_HOME})`,
  );
}

void bootstrap();
