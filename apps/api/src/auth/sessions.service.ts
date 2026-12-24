import { Injectable, UnauthorizedException } from '@nestjs/common';
import { DEFAULT_POLICY, permissionsFor, requiresMfa, type Role, type SecurityPolicyInput } from '@hankra/shared';
import type { CookieOptions, Request, Response } from 'express';
import type { Ctx } from '../common/context.js';
import { newToken, sha256 } from '../common/crypto.js';
import { isProduction } from '../config.js';
import { Db } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';

const SESSION = 'hankra_session';
const DEVICE = 'hankra_device';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The browser counts down and signs out by itself. The server waits a little longer, to allow for its less exact clock. */
const IDLE_GRACE = 2 * MINUTE;
const cookies: CookieOptions = { httpOnly: true, sameSite: 'lax', secure: isProduction, path: '/api' };

type Rules = { privileged: boolean; maxAgeMs: number; idleMinutes: number | null; trustedDeviceDays: number; emailCodesAllowed: boolean };

/** One login can serve several schools, so the strictest school's rules win. */
export function combineRules(isPlatformAdmin: boolean, memberships: { roles: Role[]; policy: SecurityPolicyInput | null }[]): Rules {
  const all = memberships.map((m) => ({ ...(m.policy ?? DEFAULT_POLICY), needsMfa: requiresMfa(m.roles) }));
  const strict = all.filter((p) => p.needsMfa);
  const privileged = isPlatformAdmin || strict.length > 0;
  const least = (pick: (p: SecurityPolicyInput) => number, from: SecurityPolicyInput[]) => Math.min(...(from.length ? from : [DEFAULT_POLICY]).map(pick));
  return {
    privileged,
    maxAgeMs: privileged ? least((p) => p.privilegedSessionHours, strict) * 60 * MINUTE : least((p) => p.standardSessionDays, all) * DAY,
    idleMinutes: privileged ? least((p) => p.privilegedIdleMinutes, strict) : null,
    trustedDeviceDays: isPlatformAdmin ? 0 : least((p) => p.trustedDeviceDays, all),
    emailCodesAllowed: !isPlatformAdmin && strict.every((p) => p.allowEmailCodes),
  };
}

@Injectable()
export class SessionsService {
  constructor(private readonly db: Db) {}

  private async access(user: { id: string; isPlatformAdmin: boolean }) {
    const memberships = await this.db.forUser(user.id, (tx) => tx.membership.findMany({
      where: { userId: user.id, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' },
      include: { school: { select: { id: true, name: true, slug: true, policy: true } } },
    }));
    return { memberships, rules: combineRules(user.isPlatformAdmin, memberships.map((m) => ({ roles: m.roles, policy: m.school.policy }))) };
  }

  async start(req: Request, res: Response, user: { id: string; isPlatformAdmin: boolean; mfaEnabledAt: Date | null }, slug?: string) {
    const { memberships, rules } = await this.access(user);
    const schoolId = (memberships.find((m) => m.school.slug === slug) ?? memberships[0])?.schoolId ?? null;
    const trusted = !!user.mfaEnabledAt && (await this.isTrusted(req, user.id, rules.trustedDeviceDays));
    const token = newToken();
    const expiresAt = new Date(Date.now() + rules.maxAgeMs);
    await this.db.identity.session.create({
      data: { tokenHash: sha256(token), userId: user.id, schoolId, expiresAt, mfaVerifiedAt: trusted ? new Date() : null, ip: ipOf(req), userAgent: agentOf(req) },
    });
    // Housekeeping: old rows for this person are of no further use.
    await this.lapse({ userId: user.id, expiresAt: { lt: new Date() } });
    res.cookie(SESSION, token, { ...cookies, expires: expiresAt });
    return { schoolId, trusted };
  }

  /** Sessions that simply ran out. Notices keep reaching the device; signing out, or being signed out, ends those as well. */
  private async lapse(where: Prisma.SessionWhereInput) {
    await this.db.identity.pushDevice.updateMany({ where: { session: where }, data: { sessionId: null } });
    await this.db.identity.session.deleteMany({ where });
  }

  clearCookie(res: Response) {
    res.clearCookie(SESSION, cookies);
  }

  // ---- Devices that may skip the second step ----

  private async isTrusted(req: Request, userId: string, days: number): Promise<boolean> {
    const token: unknown = req.cookies?.[DEVICE];
    if (!days || typeof token !== 'string') return false;
    const { count } = await this.db.identity.trustedDevice.updateMany({
      where: { userId, tokenHash: sha256(token), createdAt: { gt: new Date(Date.now() - days * DAY) } }, data: { lastUsedAt: new Date() },
    });
    return count > 0;
  }
  async trustDevice(req: Request, res: Response, ctx: Ctx) {
    if (!ctx.trustedDeviceDays) return;
    const token = newToken();
    await this.db.identity.trustedDevice.create({ data: { userId: ctx.userId, tokenHash: sha256(token), userAgent: agentOf(req) } });
    res.cookie(DEVICE, token, { ...cookies, maxAge: ctx.trustedDeviceDays * DAY });
  }

  // ---- Every request ----

  /** Returns null for a missing, unknown or expired session. */
  async resolve(req: Request): Promise<Ctx | null> {
    const token: unknown = req.cookies?.[SESSION];
    if (typeof token !== 'string' || !token) return null;
    const session = await this.db.identity.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!session) return null;
    const { user } = session;
    const { memberships, rules } = await this.access(user);

    const now = Date.now();
    const idle = now - session.lastSeenAt.getTime();
    // Checked against today's rules, so a stricter policy also reaches sessions that are already open.
    if (session.expiresAt.getTime() <= now || session.createdAt.getTime() + rules.maxAgeMs <= now) return null;
    if (rules.idleMinutes && idle > rules.idleMinutes * MINUTE + IDLE_GRACE) {
      await this.lapse({ id: session.id });
      throw new UnauthorizedException({ message: 'You were signed out because you were away', code: 'SESSION_IDLE' });
    }
    // A page left open may refresh itself. That must not count as the person being there.
    if (idle > MINUTE / 2 && req.get('x-background') !== '1')
      await this.db.identity.session.updateMany({ where: { id: session.id }, data: { lastSeenAt: new Date(now) } });

    const current = memberships.find((m) => m.schoolId === session.schoolId) ?? null;
    const mfaEnabled = !!user.mfaEnabledAt;
    const mfaVerified = !!session.mfaVerifiedAt;
    const mustSetUp = rules.privileged && (!mfaEnabled || (user.mfaMethod === 'EMAIL' && !rules.emailCodesAllowed));
    const roles = current?.roles ?? [];
    return {
      sessionId: session.id, userId: user.id, email: user.email, fullName: user.fullName, phone: user.phone, isPlatformAdmin: user.isPlatformAdmin,
      mfa: mfaEnabled && !mfaVerified ? 'verify' : mustSetUp ? 'setup' : 'ok',
      mfaEnabled, mfaVerified, mfaMethod: user.mfaMethod, mfaRequired: rules.privileged,
      emailCodesAllowed: rules.emailCodesAllowed, idleMinutes: rules.idleMinutes, trustedDeviceDays: rules.trustedDeviceDays,
      schools: memberships.map(({ school: { policy: _, ...s } }) => s), school: current ? { id: current.school.id, name: current.school.name, slug: current.school.slug } : null,
      membershipId: current?.id ?? null, roles, permissions: permissionsFor(roles), ip: ipOf(req),
    };
  }
}

/** Node reports IPv4 visitors as ::ffff:1.2.3.4. */
const ipOf = (req: Request) => req.ip?.replace(/^::ffff:/, '') ?? null;
const agentOf = (req: Request) => req.get('user-agent')?.slice(0, 300) ?? null;
