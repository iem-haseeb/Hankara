import { Catch, HttpException, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../generated/prisma/client.js';

const PRISMA: Record<string, [number, string]> = {
  P2002: [409, 'That already exists'],
  P2003: [400, 'A linked record was not found'],
  P2025: [404, 'Not found'],
};

@Catch()
export class ErrorsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (error instanceof HttpException) {
      const body = error.getResponse();
      return res.status(error.getStatus()).json(typeof body === 'string' ? { message: body } : body);
    }
    const known = error instanceof Prisma.PrismaClientKnownRequestError ? PRISMA[error.code] : undefined;
    if (known) return res.status(known[0]).json({ message: known[1] });
    // Errors raised by Express itself, such as malformed JSON or an oversized body.
    const status = (error as { status?: unknown })?.status;
    if (typeof status === 'number' && status >= 400 && status < 500) return res.status(status).json({ message: 'Bad request' });
    this.log.error(error instanceof Error ? error.stack : String(error));
    return res.status(500).json({ message: 'Something went wrong. Please try again.' });
  }
}
