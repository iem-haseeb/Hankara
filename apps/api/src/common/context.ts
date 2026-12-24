import { createParamDecorator, ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { Permission, Role } from '@hankra/shared';
import type { Request } from 'express';

export type MfaState = 'ok' | 'verify' | 'setup';
export type SchoolRef = { id: string; name: string; slug: string };

/** Who is calling. Rebuilt from the database on every request, so role changes apply at once. */
export type Ctx = {
  sessionId: string;
  userId: string;
  email: string;
  fullName: string;
  phone: string | null;
  isPlatformAdmin: boolean;
  mfa: MfaState;
  mfaEnabled: boolean;
  /** This session has passed the second step. */
  mfaVerified: boolean;
  mfaMethod: 'APP' | 'EMAIL';
  mfaRequired: boolean;
  emailCodesAllowed: boolean;
  idleMinutes: number | null;
  trustedDeviceDays: number;
  schools: SchoolRef[];
  school: SchoolRef | null;
  membershipId: string | null;
  roles: Role[];
  permissions: Permission[];
  ip: string | null;
};
export type SchoolCtx = Ctx & { school: SchoolRef; membershipId: string };
export type AppRequest = Request & { ctx?: Ctx };

export const CurrentCtx = createParamDecorator((_: unknown, host: ExecutionContext): Ctx => {
  const ctx = host.switchToHttp().getRequest<AppRequest>().ctx;
  if (!ctx) throw new Error('No session on this route');
  return ctx;
});

export const CurrentSchool = createParamDecorator((_: unknown, host: ExecutionContext): SchoolCtx => {
  const ctx = host.switchToHttp().getRequest<AppRequest>().ctx;
  if (!ctx?.school || !ctx.membershipId) throw new ForbiddenException('Choose a school first');
  return ctx as SchoolCtx;
});
