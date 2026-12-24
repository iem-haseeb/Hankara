import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { totp } from '../src/auth/mfa.service.js';
import { boot, client, cookieOf, makeMember, makeSchool, PASSWORD, SECRET, type World } from './helpers.js';

let w: World;
let schoolId: string;
let boss: Awaited<ReturnType<typeof makeMember>>;
beforeAll(async () => { w = await boot(); });
beforeEach(async () => { ({ id: schoolId } = await makeSchool(w.db)); boss = await makeMember(w, schoolId, 'PROPRIETOR'); });
afterAll(() => w.app.close());

const login = (email: string, cookie = '', extra = {}) => client(w.app, cookie).post('/auth/login', { email, password: PASSWORD, ...extra });
const policy = { privilegedIdleMinutes: 30, privilegedSessionHours: 12, standardSessionDays: 30, trustedDeviceDays: 14, allowEmailCodes: true };

describe('session rules', () => {
  const away = (userId: string, minutes: number) => w.db.identity.session.updateMany({ where: { userId }, data: { lastSeenAt: new Date(Date.now() - minutes * 60_000) } });
  it('signs privileged people out when idle, by the school’s own limit', async () => {
    await boss.api.put('/school/security', { ...policy, privilegedIdleMinutes: 5 });
    await away(boss.user.id, 6);
    expect((await boss.api.get('/auth/me')).body.idleMinutes).toBe(5);
    await away(boss.user.id, 8);
    expect((await boss.api.get('/auth/me')).body.code).toBe('SESSION_IDLE');
    const t = await makeMember(w, schoolId, 'TEACHER');
    await away(t.user.id, 600);
    expect((await t.api.get('/auth/me')).status).toBe(200);
  });
  it('does not count background refreshes as activity', async () => {
    await away(boss.user.id, 10);
    const seen = async () => (await w.db.identity.session.findFirstOrThrow({ where: { userId: boss.user.id } })).lastSeenAt.getTime();
    const before = await seen();
    await boss.api.get('/dashboard').set('X-Background', '1');
    expect(await seen()).toBe(before);
    await boss.api.post('/auth/ping');
    expect(await seen()).toBeGreaterThan(before);
  });
  it('applies a shorter maximum to sessions that are already open', async () => {
    await w.db.identity.session.updateMany({ where: { userId: boss.user.id }, data: { createdAt: new Date(Date.now() - 2 * 3_600_000) } });
    expect((await boss.api.put('/school/security', { ...policy, privilegedSessionHours: 1 })).status).toBe(204);
    expect((await boss.api.get('/auth/me')).status).toBe(401);
  });
  it('lets a trusted device skip the code, until the password changes or the school says no', async () => {
    const first = await login(boss.user.email);
    const verified = await client(w.app, cookieOf(first)).post('/auth/mfa/verify', { code: totp(SECRET).generate(), trustDevice: true });
    const device = cookieOf(verified);
    expect(device).toMatch(/^hankra_device=/);
    const state = async (cookie: string) => (await client(w.app, cookieOf(await login(boss.user.email, cookie))).get('/auth/me')).body.mfa;
    expect(await state(device)).toBe('ok');
    expect(await state('')).toBe('verify');
    const other = await makeMember(w, schoolId, 'HEADTEACHER');
    expect((await client(w.app, cookieOf(await login(other.user.email, device))).get('/auth/me')).body.mfa).toBe('verify');
    await boss.api.put('/school/security', { ...policy, trustedDeviceDays: 0 });
    expect(await state(device)).toBe('verify');
    await boss.api.put('/school/security', policy);
    expect(await state(device)).toBe('ok');
    await boss.api.post('/auth/sign-out-others');
    expect(await state(device)).toBe('verify');
  });
  it('lets managers end sessions, but only of people they manage, in their own school', async () => {
    const t = await makeMember(w, schoolId, 'TEACHER');
    const admin = await makeMember(w, schoolId, 'ADMINISTRATOR');
    const rows: { id: string; fullName: string; canEnd: boolean }[] = (await admin.api.get('/school/sessions')).body;
    const of = (name: string) => rows.find((r) => r.fullName === name)!;
    expect(of(boss.user.fullName).canEnd).toBe(false);
    expect((await admin.api.del(`/school/sessions/${of(boss.user.fullName).id}`)).status).toBe(403);
    const stranger = await makeMember(w, (await makeSchool(w.db)).id, 'PROPRIETOR');
    expect((await stranger.api.del(`/school/sessions/${of(t.user.fullName).id}`)).status).toBe(404);
    expect((await admin.api.del(`/school/sessions/${of(t.user.fullName).id}`)).status).toBe(204);
    expect((await t.api.get('/auth/me')).status).toBe(401);
  });
});

describe('dashboards', () => {
  it('gives each role only its own sections, with correct numbers', async () => {
    const teacher = await makeMember(w, schoolId, 'TEACHER');
    const parent = await makeMember(w, schoolId, 'PARENT');
    await w.db.forSchool(schoolId, async (tx) => {
      const [a, b] = [await tx.schoolClass.create({ data: { schoolId, name: 'A', level: 1 } }), await tx.schoolClass.create({ data: { schoolId, name: 'B', level: 2 } })];
      const s = await tx.student.create({ data: { schoolId, admissionNo: '1', fullName: 'One', classId: a.id } });
      await tx.student.create({ data: { schoolId, admissionNo: '2', fullName: 'Two', classId: b.id } });
      await tx.student.create({ data: { schoolId, admissionNo: '3', fullName: 'Three' } });
      await tx.classTeacher.create({ data: { schoolId, classId: a.id, membershipId: teacher.membershipId } });
      await tx.guardianLink.create({ data: { schoolId, studentId: s.id, membershipId: parent.membershipId, relationship: 'x' } });
    });
    const full = (await boss.api.get('/dashboard')).body;
    expect(full.students).toMatchObject({ total: 3, withoutClass: 1, withoutParent: 2, byClass: [{ name: 'A', students: 1, hasTeacher: true }, { name: 'B', students: 1, hasTeacher: false }] });
    expect(full.people).toMatchObject({ staff: 2, teachers: 1, parents: 1 });
    expect(full.signIns).toHaveLength(14);
    expect(Object.keys((await teacher.api.get('/dashboard')).body).sort()).toEqual(['announcements', 'classes', 'requests', 'term', 'toMark']);
    const mine = (await parent.api.get('/dashboard')).body;
    expect(Object.keys(mine).sort()).toEqual(['announcements', 'children', 'term']);
    expect(mine.children).toMatchObject([{ fullName: 'One', className: 'A', teachers: [teacher.user.fullName] }]);
  });
});
