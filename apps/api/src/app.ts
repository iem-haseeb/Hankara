import { FILE_LIMIT } from '@hankra/shared';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { json, raw, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { config } from './config.js';

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, config.NODE_ENV === 'test' ? { logger: ['error'] } : {});
  app.setGlobalPrefix('api');
  app.set('trust proxy', config.TRUST_PROXY);
  app.use(helmet());
  app.use(cookieParser());
  app.use((_req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store'); // Personal data must not sit in shared caches.
    next();
  });
  app.use('/api/school/branding/assets', raw({ type: () => true, limit: '500kb' }));
  app.use('/api/students/:id/photo', raw({ type: () => true, limit: '500kb' }));
  app.use('/api/people/:id/photo', raw({ type: () => true, limit: '500kb' }));
  app.use(['/api/learning/items/:id/files', '/api/learning/items/:id/work/:studentId/files', '/api/requests/:id/files', '/api/announcements/:id/files', '/api/vouchers/:id/files', '/api/activities/:id/files', '/api/activities/:id/replies/:studentId/files'], raw({ type: () => true, limit: FILE_LIMIT.bytes }));
  app.use(['/api/documents/students/:id', '/api/documents/people/:id'], raw({ type: () => true, limit: FILE_LIMIT.bytes }));
  app.use('/api/students/import/file', raw({ type: () => true, limit: '3mb' }));
  // Wrapped, because Nest skips its own JSON reader for the whole API if it finds one registered here.
  const largeJson = json({ limit: '4mb' });
  app.use('/api/students/import', (req: Request, res: Response, next: NextFunction) => largeJson(req, res, next));
  app.enableShutdownHooks();
  return app;
}
