import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { totp } from '../src/auth/mfa.service.js';
import { boot, client, cookieOf, makeMember, makeSchool, makeUser, PASSWORD, SECRET, type World } from './helpers.js';

let w: World;
let schoolId: string;
let boss: Awaited<ReturnType<typeof makeMember>>;
beforeAll(async () => { w = await boot(); });
beforeEach(async () => { ({ id: schoolId } = await makeSchool(w.db)); boss = await makeMember(w, schoolId, 'PROPRIETOR'); });
afterAll(() => w.app.close());

const login = (email: string, cookie = '', extra = {}) => client(w.app, cookie).post('/auth/login', { email, password: PASSWORD, ...extra });
const policy = { privilegedIdleMinutes: 30, privilegedSessionHours: 12, standardSessionDays: 30, trustedDeviceDays: 14, allowEmailCodes: true };
const codeFor = (email: string) => w.sent.code.mock.calls.findLast((c) => c[0] === email)![2];

describe('codes by email', () => {
  async function withEmailCodes() {
    const user = await makeUser(w.db);
    await w.db.forSchool(schoolId, (tx) => tx.membership.create({ data: { schoolId, userId: user.id, roles: ['ADMINISTRATOR'], status: 'ACTIVE', acceptedAt: new Date() } }));
    const api = client(w.app, cookieOf(await login(user.email)));
    expect((await api.get('/auth/me')).body).toMatchObject({ mfa: 'setup', emailCodesAllowed: true });
    expect((await api.post('/auth/mfa/setup-email')).status).toBe(204);
    expect((await api.post('/auth/mfa/enable', { method: 'EMAIL', code: codeFor(user.email) })).body.recoveryCodes).toHaveLength(10);
    return user;
  }
  it('works for set-up and sign-in, once per code', async () => {
    const user = await withEmailCodes();
    const api = client(w.app, cookieOf(await login(user.email)));
    expect((await api.get('/users')).status).toBe(403);
    expect((await api.post('/auth/mfa/send-code')).status).toBe(204);
    expect((await api.post('/auth/mfa/send-code')).status).toBe(429);
    const code = codeFor(user.email);
    expect((await api.post('/auth/mfa/verify', { code })).status).toBe(204);
    expect((await api.get('/users')).status).toBe(200);
    const next = client(w.app, cookieOf(await login(user.email)));
    expect((await next.post('/auth/mfa/verify', { code })).status).toBe(400);
  });
  it('stops accepting a code after five wrong tries', async () => {
    const user = await withEmailCodes();
    const api = client(w.app, cookieOf(await login(user.email)));
    await api.post('/auth/mfa/send-code');
    const code = codeFor(user.email);
    const wrong = code === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) await api.post('/auth/mfa/verify', { code: wrong });
    expect((await api.post('/auth/mfa/verify', { code })).status).toBe(400);
  });
  it('is not a way around an authenticator app', async () => {
    const api = client(w.app, cookieOf(await login(boss.user.email)));
    expect((await api.post('/auth/mfa/send-code')).status).toBe(400);
    expect((await api.post('/auth/mfa/setup-email')).status).toBe(400);
  });
  it('can be ruled out by the school, which moves people to an app', async () => {
    const user = await withEmailCodes();
    await boss.api.put('/school/security', { ...policy, allowEmailCodes: false });
    const api = client(w.app, cookieOf(await login(user.email)));
    await api.post('/auth/mfa/send-code');
    await api.post('/auth/mfa/verify', { code: codeFor(user.email) });
    expect((await api.get('/auth/me')).body.mfa).toBe('setup');
    expect((await api.post('/auth/mfa/setup-email')).status).toBe(400);
    const { secret } = (await api.post('/auth/mfa/setup')).body;
    expect((await api.post('/auth/mfa/enable', { code: totp(secret).generate(), password: PASSWORD })).status).toBe(200);
    expect((await api.get('/users')).status).toBe(200);
  });
  it('needs the password to replace a method that is already on', async () => {
    const { secret } = (await boss.api.post('/auth/mfa/setup')).body;
    expect((await boss.api.post('/auth/mfa/enable', { code: totp(secret).generate() })).status).toBe(400);
    const api = client(w.app, cookieOf(await login(boss.user.email)));
    expect((await api.post('/auth/mfa/verify', { code: totp(SECRET).generate() })).status, 'the old app still works').toBe(204);
  });
});

