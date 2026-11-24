import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { IoAdapter } from '@nestjs/platform-socket.io';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { bootstrapSecurity } from './config/bootstrap-env';
import { ensureDatabaseUrl } from './config/paths';
import { webOriginCors } from './config/web-origins';
import { I18nService } from './i18n/i18n.service';
import { createValidationPipe } from './i18n/validation-pipe';

async function bootstrap(): Promise<void> {
  bootstrapSecurity();
  ensureDatabaseUrl();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.setGlobalPrefix('api');
  app.enableCors({
    origin: webOriginCors,
    credentials: true,
  });
  app.use(cookieParser());
  app.useWebSocketAdapter(new IoAdapter(app));
  const i18n = app.get(I18nService);
  app.useGlobalPipes(createValidationPipe(i18n));

  const port = Number(process.env.PORT ?? 5081);
  // Bind all interfaces so the API is reachable from LAN devices.
  await app.listen(port, '0.0.0.0');
  console.log(
    `oteam api listening on http://0.0.0.0:${port}/api (LAN: http://<your-ip>:${port}/api, OTEAM_HOME=${process.env.OTEAM_HOME})`,
  );
}

void bootstrap();
