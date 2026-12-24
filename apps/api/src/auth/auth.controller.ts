import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  acceptInviteSchema, changePasswordSchema, forgotPasswordSchema, grantableRoles, loginSchema, mfaCodeSchema, mfaEnableSchema, mfaVerifySchema, profileSchema,
  resetPasswordSchema, switchSchoolSchema, tokenSchema,
} from '@hankra/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { Public, SignedIn } from '../common/access.js';
import { CurrentCtx, type Ctx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db } from '../db/db.service.js';
import { BrandingService } from '../branding/branding.service.js';
import { AuthService } from './auth.service.js';
import { MfaService } from './mfa.service.js';
import { SessionsService } from './sessions.service.js';

/** Per address. Generous because a whole school may share one; accounts also lock individually. */
const Sensitive = () => Throttle({ default: { limit: 30, ttl: 60_000 } });

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly mfa: MfaService, private readonly db: Db, private readonly sessionsService: SessionsService, private readonly branding: BrandingService) {}

  @Post('login') @Public() @Sensitive() @HttpCode(204)
  async login(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body(zod(loginSchema)) dto: z.output<typeof loginSchema>) {
    await this.auth.login(req, res, dto.email, dto.password, dto.school);
  }

  @Post('logout') @SignedIn({ allowPendingMfa: true }) @HttpCode(204)
  async logout(@CurrentCtx() ctx: Ctx, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(ctx, res);
  }

  @Get('me') @SignedIn({ allowPendingMfa: true })
  async me(@CurrentCtx() ctx: Ctx) {
    const { baseUrl: _, ...branding } = await this.branding.forSchool(ctx.school?.id);
    const base = {
      email: ctx.email, fullName: ctx.fullName, phone: ctx.phone, mfa: ctx.mfa, mfaEnabled: ctx.mfaEnabled, mfaMethod: ctx.mfaMethod, mfaRequired: ctx.mfaRequired,
      emailCodesAllowed: ctx.emailCodesAllowed || !ctx.mfaRequired, trustedDeviceDays: ctx.trustedDeviceDays, idleMinutes: ctx.idleMinutes, branding,
    };
    // Until the second step is done, say nothing about schools or roles.
    if (ctx.mfa !== 'ok') return { ...base, isPlatformAdmin: false, schools: [], school: null, membershipId: null, roles: [], permissions: [], grantableRoles: [] };
    return {
      ...base, isPlatformAdmin: ctx.isPlatformAdmin, schools: ctx.schools, school: ctx.school, membershipId: ctx.membershipId,
      studentId: ctx.permissions.includes('students.view.self') ? await this.db.forSchool(ctx.school!.id, async (tx) => (await tx.student.findFirst({ where: { accountId: ctx.membershipId }, select: { id: true } }))?.id ?? null) : null,
      roles: ctx.roles, permissions: ctx.permissions, grantableRoles: grantableRoles(ctx.roles),
    };
  }

  @Post('switch-school') @SignedIn() @HttpCode(204)
  async switchSchool(@CurrentCtx() ctx: Ctx, @Body(zod(switchSchoolSchema)) dto: z.output<typeof switchSchoolSchema>) {
    if (!ctx.schools.some((s) => s.id === dto.schoolId)) throw new ForbiddenException('You do not belong to that school');
    await this.db.identity.session.update({ where: { id: ctx.sessionId }, data: { schoolId: dto.schoolId } });
  }

  // ---- Two-step sign-in ----

  @Post('mfa/verify') @SignedIn({ allowPendingMfa: true }) @Sensitive() @HttpCode(204)
  async verify(@CurrentCtx() ctx: Ctx, @Req() req: Request, @Res({ passthrough: true }) res: Response, @Body(zod(mfaVerifySchema)) dto: z.output<typeof mfaVerifySchema>) {
    await this.auth.verifyMfa(ctx, dto.code);
    if (dto.trustDevice) await this.sessionsService.trustDevice(req, res, ctx);
  }
  @Post('mfa/send-code') @SignedIn({ allowPendingMfa: true }) @Sensitive() @HttpCode(204)
  async sendCode(@CurrentCtx() ctx: Ctx) {
    await this.auth.sendCode(ctx);
  }
  @Post('mfa/setup') @SignedIn({ allowPendingMfa: true }) @HttpCode(200)
  setup(@CurrentCtx() ctx: Ctx) {
    this.auth.assertMaySetUp(ctx, 'APP');
    return this.mfa.beginApp(ctx);
  }
  @Post('mfa/setup-email') @SignedIn({ allowPendingMfa: true }) @Sensitive() @HttpCode(204)
  async setupEmail(@CurrentCtx() ctx: Ctx) {
    this.auth.assertMaySetUp(ctx, 'EMAIL');
    await this.mfa.sendEmailCode(ctx);
  }
  @Post('mfa/enable') @SignedIn({ allowPendingMfa: true }) @Sensitive() @HttpCode(200)
  enable(@CurrentCtx() ctx: Ctx, @Body(zod(mfaEnableSchema)) dto: z.output<typeof mfaEnableSchema>) {
    return this.auth.enableMfa(ctx, dto.method, dto.code, dto.password);
  }
  @Post('mfa/disable') @SignedIn() @Sensitive() @HttpCode(204)
  async disable(@CurrentCtx() ctx: Ctx, @Body(zod(mfaCodeSchema)) dto: z.output<typeof mfaCodeSchema>) {
    await this.auth.disableMfa(ctx, dto.code);
  }

  // ---- Passwords and invitations ----

  @Post('forgot-password') @Public() @Sensitive() @HttpCode(204)
  forgot(@Body(zod(forgotPasswordSchema)) dto: z.output<typeof forgotPasswordSchema>) {
    // Not awaited: response time must not reveal whether the account exists.
    void this.auth.forgotPassword(dto.email, dto.school).catch((e: unknown) => console.error('Password reset failed', e));
  }
  @Post('reset-password') @Public() @Sensitive() @HttpCode(204)
  async reset(@Body(zod(resetPasswordSchema)) dto: z.output<typeof resetPasswordSchema>) {
    await this.auth.resetPassword(dto.token, dto.password);
  }
  @Post('change-password') @SignedIn() @Sensitive() @HttpCode(204)
  async change(@CurrentCtx() ctx: Ctx, @Body(zod(changePasswordSchema)) dto: z.output<typeof changePasswordSchema>) {
    await this.auth.changePassword(ctx, dto.currentPassword, dto.newPassword);
  }
  @Post('invite/inspect') @Public() @Sensitive() @HttpCode(200)
  inspect(@Body(zod(tokenSchema)) dto: z.output<typeof tokenSchema>) {
    return this.auth.inspectInvite(dto.token);
  }
  @Post('invite/accept') @Public() @Sensitive() @HttpCode(204)
  async accept(@Body(zod(acceptInviteSchema)) dto: z.output<typeof acceptInviteSchema>) {
    await this.auth.acceptInvite(dto.token, dto.password);
  }

  // ---- Profile and sessions ----

  @Put('profile') @SignedIn() @HttpCode(204)
  async profile(@CurrentCtx() ctx: Ctx, @Body(zod(profileSchema)) dto: z.output<typeof profileSchema>) {
    await this.auth.updateProfile(ctx, dto);
  }
  /** Tells the server the person is still there, when they are reading rather than loading anything. */
  @Post('ping') @SignedIn({ allowPendingMfa: true }) @HttpCode(204)
  ping() {}
  @Post('sign-out-others') @SignedIn() @HttpCode(204)
  async signOutOthers(@CurrentCtx() ctx: Ctx) {
    await this.auth.signOutOthers(ctx);
  }
  @Get('devices') @SignedIn()
  devices(@CurrentCtx() ctx: Ctx) {
    return this.db.identity.trustedDevice.findMany({
      where: { userId: ctx.userId, createdAt: { gt: new Date(Date.now() - ctx.trustedDeviceDays * 86_400_000) } }, orderBy: { lastUsedAt: 'desc' },
      select: { id: true, userAgent: true, createdAt: true, lastUsedAt: true },
    });
  }
  @Delete('devices/:id') @SignedIn() @HttpCode(204)
  async forget(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.identity.trustedDevice.deleteMany({ where: { id, userId: ctx.userId } });
  }

  @Get('sessions') @SignedIn()
  async sessions(@CurrentCtx() ctx: Ctx) {
    const rows = await this.db.identity.session.findMany({
      where: { userId: ctx.userId, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: 'desc' },
      select: { id: true, ip: true, userAgent: true, createdAt: true, lastSeenAt: true },
    });
    return rows.map((s) => ({ ...s, current: s.id === ctx.sessionId }));
  }
  @Delete('sessions/:id') @SignedIn() @HttpCode(204)
  async revoke(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.identity.session.deleteMany({ where: { id, userId: ctx.userId } });
  }
}
