import type { Role } from '@hankra/shared';
import { requiresMfa } from '@hankra/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { vi } from 'vitest';
import { createApp } from '../src/app.js';
import { encrypt, hashPassword, newToken, sha256 } from '../src/common/crypto.js';
import { Db } from '../src/db/db.service.js';
import { MailService } from '../src/mail/mail.service.js';

export const PASSWORD = 'correct horse battery';
export const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const passwordHash = hashPassword(PASSWORD);

export async function boot() {
  const app = await createApp();
  await app.init();
  const mail = app.get(MailService);
  const sent = {
    invite: vi.spyOn(mail, 'invite').mockResolvedValue(true),
    reset: vi.spyOn(mail, 'passwordReset').mockResolvedValue(true),
    code: vi.spyOn(mail, 'signInCode').mockResolvedValue(true),
    notice: vi.spyOn(mail, 'securityNotice').mockResolvedValue(true),
  };
  return { app, db: app.get(Db), sent };
}
export type World = Awaited<ReturnType<typeof boot>>;

export async function makeUser(db: Db, o: { mfa?: boolean; platform?: boolean; password?: boolean } = {}) {
  const id = randomUUID().slice(0, 8);
  return db.identity.user.create({ data: {
    email: `u-${id}@test.dev`, fullName: `User ${id}`, isPlatformAdmin: o.platform ?? false,
    passwordHash: o.password === false ? null : await passwordHash,
    ...(o.mfa ? { mfaSecret: encrypt(SECRET), mfaEnabledAt: new Date() } : {}),
  } });
}
export function makeSchool(db: Db) {
  const slug = `s-${randomUUID().slice(0, 8)}`;
  return db.run({ platform: true }, (tx) => tx.school.create({ data: { name: `School ${slug}`, slug } }));
}
/** A member with an open session that has already passed two-step sign-in where the role needs it. */
export async function makeMember(w: World, schoolId: string, ...roles: Role[]) {
  const user = await makeUser(w.db, { mfa: requiresMfa(roles) });
  const membership = await w.db.forSchool(schoolId, (tx) => tx.membership.create({ data: { schoolId, userId: user.id, roles, status: 'ACTIVE', acceptedAt: new Date() } }));
  return { user, membershipId: membership.id, ...(await openSession(w, user.id, schoolId)) };
}
export async function openSession(w: World, userId: string, schoolId?: string, mfaDone = true) {
  const token = newToken();
  await w.db.identity.session.create({ data: { tokenHash: sha256(token), userId, schoolId, mfaVerifiedAt: mfaDone ? new Date() : null, expiresAt: new Date(Date.now() + 3_600_000), createdAt: new Date(), lastSeenAt: new Date() } });
  return { api: client(w.app, `hankra_session=${token}`) };
}
export function client(app: NestExpressApplication, cookie = '') {
  const call = (method: 'get' | 'post' | 'put' | 'delete') => (path: string, body?: object) => {
    const r = request(app.getHttpServer())[method](`/api${path}`).set('Cookie', cookie);
    return body ? r.send(body) : r;
  };
  return { get: call('get'), post: call('post'), put: call('put'), del: call('delete') };
}
export const cookieOf = (res: { headers: Record<string, unknown> }) =>
  ((res.headers['set-cookie'] as string[] | undefined)?.[0] ?? '').split(';')[0]!;
