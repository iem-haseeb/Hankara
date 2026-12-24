import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { totp } from '../src/auth/mfa.service.js';
import { boot, client, cookieOf, makeMember, makeSchool, makeUser, openSession, PASSWORD, SECRET, type World } from './helpers.js';

let w: World;
let schoolId: string;
beforeAll(async () => { w = await boot(); schoolId = (await makeSchool(w.db)).id; });
afterAll(() => w.app.close());

const login = (email: string, password = PASSWORD) => client(w.app).post('/auth/login', { email, password });

describe('sign-in', () => {
  it('signs in, reports who you are, and signs out for good', async () => {
    const t = await makeMember(w, schoolId, 'TEACHER');
    const res = await login(t.user.email.toUpperCase());
    expect(res.status).toBe(204);
    expect(String(res.headers['set-cookie'])).toMatch(/HttpOnly.*SameSite=Lax/i);
    const api = client(w.app, cookieOf(res));
    expect((await api.get('/auth/me')).body).toMatchObject({ mfa: 'ok', roles: ['TEACHER'], school: { id: schoolId } });
    expect((await api.post('/auth/logout')).status).toBe(204);
    expect((await api.get('/auth/me')).status).toBe(401);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const u = await makeUser(w.db);
    const a = await login(u.email, 'wrong');
    const b = await login('nobody@test.dev', 'wrong');
    expect([a.status, a.body]).toEqual([401, b.body]);
    expect(b.status).toBe(401);
  });

  it('locks the account after ten failures, even for the right password', async () => {
    const u = await makeUser(w.db);
    for (let i = 0; i < 10; i++) await login(u.email, 'wrong');
    expect((await login(u.email)).status).toBe(429);
  });

  it('rejects writes sent from another website', async () => {
    const u = await makeUser(w.db);
    const from = (origin: string) => request(w.app.getHttpServer()).post('/api/auth/login').set('Origin', origin).send({ email: u.email, password: PASSWORD });
    expect((await from('https://evil.test')).status).toBe(403);
    expect((await from('http://web.test')).status).toBe(204);
  });

  it('refuses an expired session', async () => {
    const t = await makeMember(w, schoolId, 'TEACHER');
    await w.db.identity.session.updateMany({ where: { userId: t.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await t.api.get('/auth/me')).status).toBe(401);
  });

  it('lets you end your own sessions but not anyone else’s', async () => {
    const a = await makeMember(w, schoolId, 'TEACHER');
    const b = await makeMember(w, schoolId, 'TEACHER');
    const [mine] = (await a.api.get('/auth/sessions')).body;
    await b.api.del(`/auth/sessions/${mine.id}`);
    expect((await a.api.get('/auth/me')).status).toBe(200);
    await a.api.del(`/auth/sessions/${mine.id}`);
    expect((await a.api.get('/auth/me')).status).toBe(401);
  });
});

describe('two-step sign-in', () => {
  it('blocks a privileged account until a valid code is given, and accepts each code once', async () => {
    const p = await makeMember(w, schoolId, 'PROPRIETOR');
    const first = client(w.app, cookieOf(await login(p.user.email)));
    expect((await first.get('/auth/me')).body).toMatchObject({ mfa: 'verify', roles: [], school: null });
    expect((await first.get('/users')).body.code).toBe('MFA_REQUIRED');
    expect((await first.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'another long password' })).status).toBe(403);
    expect((await first.post('/auth/mfa/verify', { code: '000000' })).status).toBe(400);
    const code = totp(SECRET).generate();
    expect((await first.post('/auth/mfa/verify', { code })).status).toBe(204);
    expect((await first.get('/users')).status).toBe(200);
    const second = client(w.app, cookieOf(await login(p.user.email)));
    expect((await second.post('/auth/mfa/verify', { code })).status).toBe(400);
  });

  it('cannot be bypassed by setting up a new authenticator', async () => {
    const p = await makeMember(w, schoolId, 'PROPRIETOR');
    const pending = await openSession(w, p.user.id, schoolId, false);
    expect((await pending.api.post('/auth/mfa/setup')).status).toBe(400);
  });

  it('forces set-up for privileged roles, then hands out recovery codes that work once', async () => {
    const user = await makeUser(w.db);
    await w.db.forSchool(schoolId, (tx) => tx.membership.create({ data: { schoolId, userId: user.id, roles: ['ACCOUNTS_OFFICER'], status: 'ACTIVE', acceptedAt: new Date() } }));
    const api = client(w.app, cookieOf(await login(user.email)));
    expect((await api.get('/auth/me')).body.mfa).toBe('setup');
    expect((await api.get('/students')).status).toBe(403);
    const { secret, qr } = (await api.post('/auth/mfa/setup')).body;
    expect(qr).toMatch(/^data:image\/png/);
    const { recoveryCodes } = (await api.post('/auth/mfa/enable', { code: totp(secret).generate() })).body;
    expect(recoveryCodes).toHaveLength(10);
    expect((await api.get('/students')).status).toBe(200);
    expect((await api.post('/auth/mfa/disable', { code: recoveryCodes[1] })).status).toBe(400);
    const again = client(w.app, cookieOf(await login(user.email)));
    expect((await again.post('/auth/mfa/verify', { code: recoveryCodes[0].toLowerCase() })).status).toBe(204);
    const third = client(w.app, cookieOf(await login(user.email)));
    expect((await third.post('/auth/mfa/verify', { code: recoveryCodes[0] })).status).toBe(400);
  });

  it('locks after repeated wrong codes, and a correct password does not reset the count', async () => {
    const p = await makeMember(w, schoolId, 'PROPRIETOR');
    for (let i = 0; i < 10; i++) {
      const api = client(w.app, cookieOf(await login(p.user.email)));
      await api.post('/auth/mfa/verify', { code: '000000' });
    }
    expect((await login(p.user.email)).status).toBe(429);
  });

  it('stores the secret encrypted', async () => {
    const p = await makeMember(w, schoolId, 'PROPRIETOR');
    expect((await w.db.identity.user.findUniqueOrThrow({ where: { id: p.user.id } })).mfaSecret).not.toContain(SECRET);
  });
});

describe('password reset', () => {
  it('says nothing about unknown emails, works once, and ends every session', async () => {
    const t = await makeMember(w, schoolId, 'TEACHER');
    expect((await client(w.app).post('/auth/forgot-password', { email: 'nobody@test.dev' })).status).toBe(204);
    expect((await client(w.app).post('/auth/forgot-password', { email: t.user.email })).status).toBe(204);
    await expect.poll(() => w.sent.reset.mock.calls.some((c) => c[0] === t.user.email)).toBe(true);
    const token = w.sent.reset.mock.calls.find((c) => c[0] === t.user.email)![2];
    expect((await client(w.app).post('/auth/reset-password', { token, password: 'short' })).status).toBe(400);
    const body = { token, password: 'a brand new password' };
    const both = await Promise.all([client(w.app).post('/auth/reset-password', body), client(w.app).post('/auth/reset-password', body)]);
    expect(both.map((r) => r.status).sort()).toEqual([204, 400]);
    expect((await t.api.get('/auth/me')).status).toBe(401);
    expect((await login(t.user.email)).status).toBe(401);
    expect((await login(t.user.email, body.password)).status).toBe(204);
  });
});

describe('invitations', () => {
  const invite = async (roles: string[], email = `new-${Math.random().toString(36).slice(2)}@test.dev`) => {
    const p = await makeMember(w, schoolId, 'PROPRIETOR');
    const res = await p.api.post('/users', { email, fullName: 'New Person', roles });
    return { p, email, id: res.body.id as string, status: res.status, token: () => w.sent.invite.mock.calls.findLast((c) => c[0] === email)![3] };
  };

  it('invites, lets the person choose a password, and works once', async () => {
    const i = await invite(['TEACHER']);
    expect(i.status).toBe(201);
    expect((await login(i.email)).status).toBe(401);
    expect((await client(w.app).post('/auth/invite/inspect', { token: i.token() })).body).toMatchObject({ email: i.email, needsPassword: true });
    expect((await client(w.app).post('/auth/invite/accept', { token: i.token() })).status).toBe(400);
    expect((await client(w.app).post('/auth/invite/accept', { token: i.token(), password: PASSWORD })).status).toBe(204);
    expect((await client(w.app).post('/auth/invite/accept', { token: i.token(), password: PASSWORD })).status).toBe(400);
    const api = client(w.app, cookieOf(await login(i.email)));
    expect((await api.get('/auth/me')).body.roles).toEqual(['TEACHER']);
  });

  it('cannot be used to replace an existing person’s password', async () => {
    const existing = await makeUser(w.db);
    const i = await invite(['TEACHER'], existing.email);
    await client(w.app).post('/auth/invite/accept', { token: i.token(), password: 'attacker chosen one' });
    expect((await login(existing.email, 'attacker chosen one')).status).toBe(401);
    expect((await login(existing.email)).status).toBe(204);
  });

  it('is cancelled by deactivating, and reactivating does not skip acceptance', async () => {
    const i = await invite(['TEACHER']);
    const old = i.token();
    await i.p.api.put(`/users/${i.id}/status`, { status: 'DEACTIVATED' });
    expect((await client(w.app).post('/auth/invite/accept', { token: old, password: PASSWORD })).status).toBe(400);
    await i.p.api.put(`/users/${i.id}/status`, { status: 'ACTIVE' });
    const row = (await i.p.api.get('/users')).body.find((u: { id: string }) => u.id === i.id);
    expect(row.status).toBe('INVITED');
  });

  it('replaces the old link when resent', async () => {
    const i = await invite(['TEACHER']);
    const old = i.token();
    expect((await i.p.api.post(`/users/${i.id}/resend-invite`)).status).toBe(200);
    expect((await client(w.app).post('/auth/invite/inspect', { token: old })).status).toBe(400);
    expect((await client(w.app).post('/auth/invite/inspect', { token: i.token() })).status).toBe(200);
  });
});
