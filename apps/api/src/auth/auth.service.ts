import { BadRequestException, ForbiddenException, HttpException, Injectable, UnauthorizedException } from '@nestjs/common';
import { usernameOf } from '@hankra/shared';
import type { Request, Response } from 'express';
import { audit, auditAlone, diff } from '../audit/audit.js';
import type { Ctx } from '../common/context.js';
import { BrandingService } from '../branding/branding.service.js';
import { checkPassword, hashPassword, newToken, sha256 } from '../common/crypto.js';
import { Db, type Tx } from '../db/db.service.js';
import type { AuthToken, MfaMethod } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { MfaService } from './mfa.service.js';
import { SessionsService } from './sessions.service.js';

const MAX_FAILURES = 10;
const LOCK_MS = 15 * 60_000;
const BAD_LINK = 'This link is not valid or has expired';

@Injectable()
export class AuthService {
  constructor(
    private readonly db: Db, private readonly sessions: SessionsService,
    private readonly mfa: MfaService, private readonly mail: MailService, private readonly branding: BrandingService,
  ) {}

  // ---- Sign-in ----

  private async notice(p: { email: string; fullName: string }, schoolId: string | undefined, what: string) {
    await this.mail.securityNotice(p.email, p.fullName, what, await this.branding.forSchool(schoolId));
  }

  async login(req: Request, res: Response, email: string, password: string, slug?: string) {
    const user = await this.db.identity.user.findUnique({ where: { email } });
    const ok = await checkPassword(user?.passwordHash, password);
    if (user) this.assertNotLocked(user);
    if (!user || !ok) {
      if (user) await this.recordFailure(user, req.ip);
      throw new UnauthorizedException('The email, username or password is incorrect');
    }
    // With a second step still to come, the counter resets only once that succeeds.
    if (!user.mfaEnabledAt) await this.clearFailures(user.id);
    const { schoolId, trusted } = await this.sessions.start(req, res, user, slug);
    if (trusted) await this.clearFailures(user.id);
    await auditAlone(this.db, { schoolId, actor: { userId: user.id, fullName: user.fullName, ip: req.ip?.replace(/^::ffff:/, '') }, action: 'auth.login' });
  }

  private assertNotLocked(user: { lockedUntil: Date | null }) {
    if (user.lockedUntil && user.lockedUntil > new Date())
      throw new HttpException('Too many attempts. Try again in 15 minutes.', 429);
  }

  private async recordFailure(user: { id: string; fullName: string }, ip?: string | null) {
    const { failedLogins } = await this.db.identity.user.update({ where: { id: user.id }, data: { failedLogins: { increment: 1 } } });
    if (failedLogins < MAX_FAILURES) return;
    await this.db.identity.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MS) } });
    const membership = await this.db.forUser(user.id, (tx) => tx.membership.findFirst({ where: { userId: user.id, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' } }));
    await auditAlone(this.db, { schoolId: membership?.schoolId, actor: { userId: user.id, fullName: user.fullName, ip }, action: 'auth.locked' });
  }

  private clearFailures(userId: string) {
    return this.db.identity.user.update({ where: { id: userId }, data: { failedLogins: 0, lockedUntil: null } });
  }

  async logout(ctx: Ctx, res: Response) {
    await this.db.identity.session.deleteMany({ where: { id: ctx.sessionId } });
    this.sessions.clearCookie(res);
  }

  // ---- Two-step sign-in ----

  private async requireCode(ctx: Ctx, code: string) {
    const user = await this.db.identity.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    this.assertNotLocked(user);
    const method = await this.mfa.check(ctx.userId, code);
    if (!method) {
      await this.recordFailure(user, ctx.ip);
      throw new BadRequestException({ message: 'That code is not correct', fields: { code: 'That code is not correct' } });
    }
    await this.clearFailures(ctx.userId);
    return method;
  }

  async sendCode(ctx: Ctx) {
    if (!ctx.mfaEnabled || ctx.mfaMethod !== 'EMAIL') throw new BadRequestException('Codes by email are not on for this account');
    await this.mfa.sendEmailCode(ctx);
  }

  async verifyMfa(ctx: Ctx, code: string) {
    if (!ctx.mfaEnabled) throw new BadRequestException('Two-step sign-in is not on');
    const method = await this.requireCode(ctx, code);
    await this.db.identity.session.update({ where: { id: ctx.sessionId }, data: { mfaVerifiedAt: new Date() } });
    if (method === 'recovery') {
      await auditAlone(this.db, { schoolId: ctx.school?.id, actor: ctx, action: 'auth.recovery_code_used' });
      void this.notice(ctx, ctx.school?.id, 'A recovery code was used to sign in.');
    }
  }

  /** Turning on, or replacing, a method starts here. Someone who still owes the second step may do neither. */
  assertMaySetUp(ctx: Ctx, method: MfaMethod) {
    // A child who loses the phone would be locked out, and nobody could reset it.
    if (usernameOf(ctx.email)) throw new BadRequestException('Student accounts sign in with a password only');
    if (ctx.mfaEnabled && !ctx.mfaVerified) throw new BadRequestException('Finish signing in first');
    if (method === 'EMAIL' && ctx.mfaRequired && !ctx.emailCodesAllowed) throw new BadRequestException('Your school requires an authenticator app for your role');
  }

  async enableMfa(ctx: Ctx, method: MfaMethod, code: string, password?: string) {
    this.assertMaySetUp(ctx, method);
    const user = await this.db.identity.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    this.assertNotLocked(user);
    // An unlocked computer alone must not be enough to swap the second step for someone else's.
    if (ctx.mfaEnabled && !(await checkPassword(user.passwordHash, password ?? ''))) {
      if (password) await this.recordFailure(user, ctx.ip);
      throw new BadRequestException({ message: 'Your password is not correct', fields: { password: 'Not correct' } });
    }
    const confirmed = await this.mfa.confirmNew(ctx.userId, method, code);
    if (!confirmed) {
      await this.recordFailure(user, ctx.ip);
      throw new BadRequestException({ message: 'That code is not correct', fields: { code: 'That code is not correct' } });
    }
    const recoveryCodes = await this.db.run({ schoolId: ctx.school?.id }, async (tx) => {
      await tx.user.update({ where: { id: ctx.userId }, data: {
        mfaMethod: method, mfaEnabledAt: new Date(), mfaSecret: confirmed.secret, mfaLastStep: confirmed.step, mfaPendingSecret: null, failedLogins: 0, lockedUntil: null,
      } });
      await tx.session.update({ where: { id: ctx.sessionId }, data: { mfaVerifiedAt: new Date() } });
      await endOthers(tx, ctx);
      await audit(tx, { schoolId: ctx.school?.id, actor: ctx, action: 'auth.mfa_enabled', detail: { method: method === 'APP' ? 'authenticator app' : 'email' } });
      return this.mfa.createRecoveryCodes(tx, ctx.userId);
    });
    if (ctx.mfaEnabled) void this.notice(ctx, ctx.school?.id, 'Your two-step sign-in method was changed.');
    return { recoveryCodes };
  }

  async disableMfa(ctx: Ctx, code: string) {
    if (ctx.mfaRequired) throw new BadRequestException('Your role requires two-step sign-in');
    if (!ctx.mfaEnabled) throw new BadRequestException('Two-step sign-in is not on');
    await this.requireCode(ctx, code);
    await this.db.run({ schoolId: ctx.school?.id }, async (tx) => {
      await clearMfa(tx, ctx.userId);
      await audit(tx, { schoolId: ctx.school?.id, actor: ctx, action: 'auth.mfa_disabled' });
    });
    void this.notice(ctx, ctx.school?.id, 'Two-step sign-in was turned off.');
  }

  // ---- Profile and sessions ----

  async updateProfile(ctx: Ctx, dto: { fullName: string; phone: string | null }) {
    if (usernameOf(ctx.email)) throw new ForbiddenException('The school office keeps student names up to date');
    await this.db.run({ schoolId: ctx.school?.id }, async (tx) => {
      await tx.user.update({ where: { id: ctx.userId }, data: dto });
      await audit(tx, { schoolId: ctx.school?.id, actor: ctx, action: 'user.profile_updated', detail: diff({ fullName: ctx.fullName, phone: ctx.phone }, dto) });
    });
  }
  async signOutOthers(ctx: Ctx) {
    await this.db.run({ schoolId: ctx.school?.id }, async (tx) => {
      await endOthers(tx, ctx);
      await audit(tx, { schoolId: ctx.school?.id, actor: ctx, action: 'auth.signed_out_others' });
    });
  }

  // ---- Passwords ----

  /** Always looks the same to the caller, so it cannot be used to find out who has an account. */
  async forgotPassword(email: string, slug?: string) {
    if (usernameOf(email)) return; // Students get a new password from the office, a parent or their class teacher.
    const user = await this.db.identity.user.findUnique({ where: { email } });
    if (!user?.passwordHash) return;
    // At most one email a minute, so this cannot be used to flood someone's inbox.
    const recent = await this.db.identity.authToken.findFirst({ where: { userId: user.id, purpose: 'PASSWORD_RESET', expiresAt: { gt: new Date(Date.now() + 59 * 60_000) } } });
    if (recent) return;
    const memberships = await this.db.forUser(user.id, (tx) => tx.membership.findMany({ where: { userId: user.id, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' }, include: { school: true } }));
    const schoolId = (memberships.find((m) => m.school.slug === slug) ?? memberships[0])?.schoolId;
    const token = newToken();
    await this.db.identity.authToken.deleteMany({ where: { userId: user.id, purpose: 'PASSWORD_RESET' } });
    await this.db.identity.authToken.create({
      data: { tokenHash: sha256(token), purpose: 'PASSWORD_RESET', userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) },
    });
    await this.mail.passwordReset(user.email, user.fullName, token, await this.branding.forSchool(schoolId));
  }

  async resetPassword(token: string, password: string) {
    const passwordHash = await hashPassword(password);
    const user = await this.db.run({}, async (tx) => {
      const { userId } = await consume(tx, token, 'PASSWORD_RESET');
      // Two-step sign-in stays on: control of an inbox alone must not be enough for a privileged account.
      const u = await tx.user.update({ where: { id: userId }, data: { passwordHash, failedLogins: 0, lockedUntil: null } });
      await tx.session.deleteMany({ where: { userId } });
      await tx.trustedDevice.deleteMany({ where: { userId } });
      await tx.pushDevice.deleteMany({ where: { userId } });
      await audit(tx, { actor: { userId, fullName: u.fullName }, action: 'auth.password_reset' });
      return u;
    });
    void this.notice(user, undefined, 'Your password was reset.');
  }

  async changePassword(ctx: Ctx, currentPassword: string, newPassword: string) {
    const user = await this.db.identity.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    this.assertNotLocked(user);
    if (!(await checkPassword(user.passwordHash, currentPassword))) {
      await this.recordFailure(user, ctx.ip);
      throw new BadRequestException({ message: 'Your current password is not correct', fields: { currentPassword: 'Not correct' } });
    }
    const passwordHash = await hashPassword(newPassword);
    await this.db.run({ schoolId: ctx.school?.id }, async (tx) => {
      await tx.user.update({ where: { id: ctx.userId }, data: { passwordHash } });
      await endOthers(tx, ctx);
      await audit(tx, { schoolId: ctx.school?.id, actor: ctx, action: 'auth.password_changed' });
    });
    void this.notice(ctx, ctx.school?.id, 'Your password was changed.');
  }

  // ---- Invitations ----

  async inspectInvite(token: string) {
    const found = await this.db.identity.authToken.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!found || found.purpose !== 'INVITE' || found.usedAt || found.expiresAt <= new Date()) throw new BadRequestException(BAD_LINK);
    const school = await this.db.forSchool(found.schoolId!, (tx) => tx.school.findUniqueOrThrow({ where: { id: found.schoolId! } }));
    return { email: found.user.email, fullName: found.user.fullName, school: school.name, needsPassword: !found.user.passwordHash };
  }

  async acceptInvite(token: string, password?: string) {
    const found = await this.db.identity.authToken.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!found?.schoolId || !found.membershipId) throw new BadRequestException(BAD_LINK);
    const { schoolId, membershipId, user } = found;
    if (!user.passwordHash && !password) throw new BadRequestException({ message: 'Choose a password', fields: { password: 'Required' } });
    // Someone who already has an account keeps their password; an invitation must not be a way to replace it.
    const passwordHash = user.passwordHash ? undefined : await hashPassword(password!);
    await this.db.forSchool(schoolId, async (tx) => {
      await consume(tx, token, 'INVITE');
      const { count } = await tx.membership.updateMany({
        where: { id: membershipId, status: 'INVITED' }, data: { status: 'ACTIVE', acceptedAt: new Date() },
      });
      if (!count) throw new BadRequestException(BAD_LINK);
      if (passwordHash) await tx.user.updateMany({ where: { id: user.id, passwordHash: null }, data: { passwordHash } });
      await audit(tx, { schoolId, actor: { userId: user.id, fullName: user.fullName }, action: 'user.invite_accepted', entity: 'Membership', entityId: membershipId });
    });
  }
}

/** Marks a token used, or throws. Conditional update, so a link works once even if opened twice at the same moment. */
async function consume(tx: Tx, token: string, purpose: AuthToken['purpose']) {
  const tokenHash = sha256(token);
  const { count } = await tx.authToken.updateMany({
    where: { tokenHash, purpose, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() },
  });
  if (!count) throw new BadRequestException(BAD_LINK);
  return tx.authToken.findUniqueOrThrow({ where: { tokenHash } });
}

/** Leaves only the session in use, forgets every trusted device, and stops notices everywhere else. */
export async function endOthers(tx: Tx, ctx: Ctx) {
  await tx.session.deleteMany({ where: { userId: ctx.userId, id: { not: ctx.sessionId } } });
  await tx.trustedDevice.deleteMany({ where: { userId: ctx.userId } });
  await tx.pushDevice.deleteMany({ where: { userId: ctx.userId, sessionId: null } });
}

export async function clearMfa(tx: Tx, userId: string) {
  await tx.user.update({ where: { id: userId }, data: { mfaSecret: null, mfaPendingSecret: null, mfaMethod: 'APP', mfaEnabledAt: null, mfaLastStep: null } });
  await tx.emailCode.deleteMany({ where: { userId } });
  await tx.trustedDevice.deleteMany({ where: { userId } });
  await tx.recoveryCode.deleteMany({ where: { userId } });
}
