import './common/runtime/threadpool';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import helmet from 'helmet';
import { createRateLimiter, intFromEnv } from './common/http/rate-limit';
import { startEventLoopMonitor } from './common/runtime/event-loop-monitor';
async function bootstrap() {
  startEventLoopMonitor('api');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Server faqat 127.0.0.1 da tinglaydi, ya'ni oldida reverse proxy turadi.
  // Proxy yuborgan X-Forwarded-For orqali mijozning haqiqiy IP manzilini
  // olamiz, aks holda login limiti barcha foydalanuvchilar uchun umumiy bo'ladi.
  app.set('trust proxy', 1);

  // Terminal HTTP Push bu yerda emas: u alohida portda ishlaydi
  // (src/push-ingest/main.ts, PUSH_PORT).

  // Xavfsizlik sarlavhalari (JSON API uchun). Rasmlar boshqa manzildan (dev: :5173) olinishi mumkin.
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      strictTransportSecurity: { maxAge: 15_552_000, includeSubDomains: false },
    }),
  );

  // Javobni siqish. Real vaqt oqimi (SSE) siqilmaydi — aks holda xabarlar buferda to‘planib qoladi.
  app.use(
    compression({
      threshold: 1024,
      filter: (req, res) =>
        !String(req.headers.accept ?? '').includes('text/event-stream') &&
        compression.filter(req, res),
    }),
  );

  // Umumiy so‘rovlar cheklovi (login/parol uchun alohida, qattiqroq cheklov auth modulida).
  // RATE_LIMIT_DISABLED=1 — o‘chirish; RATE_LIMIT_USER / RATE_LIMIT_ANON — daqiqadagi chegara.
  if (process.env.RATE_LIMIT_DISABLED !== '1') {
    app.use(
      createRateLimiter({
        windowMs: 60_000,
        authedLimit: intFromEnv(process.env.RATE_LIMIT_USER, 600),
        anonLimit: intFromEnv(process.env.RATE_LIMIT_ANON, 120),
        skip: [/^\/api\/health$/, /^\/api\/telegram\/webhook/],
        rules: [
          // Ota-onalarga ommaviy xabar va parolni tiklash: tasodifiy takrorlashdan himoya.
          {
            path: /^\/api\/parent-notify\/broadcasts$/,
            methods: ['POST'],
            limit: 10,
          },
          // «O‘zimga sinov» administratorning Telegramiga ketadi: ketma-ket bosib yuborishdan himoya.
          {
            path: /^\/api\/parent-notify\/broadcasts\/test$/,
            methods: ['POST'],
            limit: 10,
          },
          {
            path: /^\/api\/users\/\d+\/reset-password$/,
            methods: ['POST'],
            limit: 20,
          },
        ],
      }),
    );
  }

  app.use(cookieParser());
  const config = app.get(ConfigService);
  const port = Number(config.get<string>('PORT') ?? '3000');

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Port 1-65535 oralig'idagi butun son bo`lishi kerak");
  }
  app.setGlobalPrefix('api');

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  app.enableCors({
    origin: config.getOrThrow<string>('FRONTEND_URL'),
    credentials: true,
  });

  app.enableShutdownHooks();

  await app.listen(port, '127.0.0.1');

  Logger.log(`Backend ishga tushdi: http://localhost:${port}/api`, 'Bootstrap');
}
void bootstrap();
