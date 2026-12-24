import { parseBloodGroup, parseGenotype, suggestUsername } from '@hankra/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, client, cookieOf, makeMember, makeSchool, type World } from './helpers.js';

let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, slug: string, admin: Member, boss: Member, main: Member, subject: Member, parent: Member, other: Member;
const id: Record<string, string> = {};
const signIn = async (email: string, password: string) => {
  const res = await client(w.app).post('/auth/login', { email, password, school: slug });
  return { status: res.status, message: res.body?.message as string, api: client(w.app, cookieOf(res)) };
};
const notices = async (p: { api: Member['api'] }) => (await p.api.get('/notices')).body.items.map((n: { title: string }) => n.title) as string[];

beforeAll(async () => {
  w = await boot();
  ({ id: schoolId, slug } = await makeSchool(w.db));
  [admin, boss, main, subject, parent, other] = await Promise.all((['ADMINISTRATOR', 'PROPRIETOR', 'TEACHER', 'TEACHER', 'PARENT', 'PARENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    for (const [i, n] of ['one', 'two'].entries()) id[n] = (await tx.schoolClass.create({ data: { schoolId, name: n, level: i } })).id;
    for (const [n, c] of [['Ama Sowah', 'one'], ['Kofi Sowah', 'one'], ['Ama K. Sowah', 'one'], ['Esi Badu', 'two']] as const) id[n] = (await tx.student.create({ data: { schoolId, admissionNo: n, fullName: n, classId: id[c] } })).id;
    await tx.classTeacher.create({ data: { schoolId, classId: id.one!, membershipId: main.membershipId } });
    const s = await tx.subject.create({ data: { schoolId, name: 'Art' } });
    await tx.course.create({ data: { schoolId, classId: id.one!, subjectId: s.id, teacherId: subject.membershipId } });
    await tx.guardianLink.createMany({ data: [{ schoolId, studentId: id['Ama Sowah']!, membershipId: parent.membershipId, relationship: 'Mother' }, { schoolId, studentId: id['Esi Badu']!, membershipId: other.membershipId, relationship: 'Father' }] });
  });
});
afterAll(() => w.app.close());
const base = (n = 'Ama Sowah') => `/students/${id[n]}/account`;

describe('a student account', () => {
  let made: { username: string; password: string };
  it('is made by the office, and parents are told', async () => {
    expect((await parent.api.post(base())).status).toBe(403);
    const res = await admin.api.post(base());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    made = res.body;
    expect(made.username).toMatch(/^ama\.sowah\d*$/);
    expect(made.password).toMatch(/^[a-z]+-[a-z]+-[a-z]+-\d\d$/);
    expect(made.password.length).toBeGreaterThanOrEqual(12);
    expect((await admin.api.post(base())).status).toBe(400);
    expect((await notices(parent))[0]).toMatch(/can now sign in/);
    expect(await notices(other)).toEqual([]);
    const log = (await boss.api.get('/school/audit')).body;
    expect(log[0].action).toBe('student.account_created');
    expect(JSON.stringify(log)).not.toContain(made.password);
  });
  it('signs in with a username, and sees only its own student', async () => {
    const s = await signIn(` ${made.username.toUpperCase()} `, made.password);
    expect(s.status, s.message).toBe(204);
    expect((await s.api.get('/auth/me')).body).toMatchObject({ roles: ['STUDENT'], permissions: ['students.view.self'], studentId: id['Ama Sowah'], mfa: 'ok' });
    expect((await s.api.get('/students')).body.map((x: { fullName: string }) => x.fullName)).toEqual(['Ama Sowah']);
    expect((await s.api.get(`/students/${id['Ama Sowah']}`)).body.office).toBeNull();
    for (const path of [`/students/${id['Kofi Sowah']}`, `/classes/${id.two}`, `/people/${parent.membershipId}`, `/people/${admin.membershipId}`, '/people/me', '/documents/people/me']) expect((await s.api.get(path)).status, path).toBe(404);
    for (const path of ['/users', `/students/${id['Ama Sowah']}/medical`, `/documents/students/${id['Ama Sowah']}`, base()]) expect((await s.api.get(path)).status, path).toBe(403);
    expect((await s.api.get(`/people/${main.membershipId}`)).body).toMatchObject({ contact: null, personal: null, staff: null });
    expect((await s.api.get(`/classes/${id.one}`)).body.students).toHaveLength(1);
    expect((await s.api.get('/dashboard')).body.children).toMatchObject([{ fullName: 'Ama Sowah', toAnswer: 0 }]);
  });
  it('cannot rename itself, turn on two-step sign-in or get email', async () => {
    const s = await signIn(made.username, made.password);
    expect((await s.api.put('/auth/profile', { fullName: 'Someone Else' })).status).toBe(403);
    for (const path of ['/auth/mfa/setup', '/auth/mfa/setup-email']) expect((await s.api.post(path)).status).toBe(400);
    w.sent.reset.mockClear();
    expect((await client(w.app).post('/auth/forgot-password', { email: made.username })).status).toBe(204);
    await new Promise((r) => setTimeout(r, 100));
    expect(w.sent.reset).not.toHaveBeenCalled();
  });
  it('stays out of the people list, and out of reach of role changes and invitations', async () => {
    const membershipId = await w.db.forSchool(schoolId, async (tx) => (await tx.student.findUniqueOrThrow({ where: { id: id['Ama Sowah'] } })).accountId!);
    expect((await boss.api.get('/users')).body.map((u: { id: string }) => u.id)).not.toContain(membershipId);
    expect((await boss.api.put(`/users/${membershipId}/roles`, { roles: ['PROPRIETOR'] })).status).toBe(403);
    expect((await boss.api.post('/users', { email: 'x@test.dev', fullName: 'X', roles: ['STUDENT'] })).status).toBe(403);
    expect((await boss.api.post('/users', { email: `${made.username}@pupil.invalid`, fullName: 'X', roles: ['TEACHER'] })).status).toBe(400);
    expect((await admin.api.post(`/students/${id['Kofi Sowah']}/guardians`, { membershipId, relationship: 'x' })).status).toBe(400);
  });
  it('gets a new password from the office, a parent or the class teacher, and from nobody else', async () => {
    const before = await signIn(made.username, made.password);
    expect((await subject.api.post(`${base()}/password`)).status).toBe(403);
    expect((await other.api.post(`${base()}/password`)).status).toBe(404);
    expect((await subject.api.get(base())).body.account).toBeNull();
    for (const p of [admin, main, parent]) { const r = await p.api.post(`${base()}/password`); expect(r.status).toBe(200); made = r.body; }
    expect((await before.api.get('/auth/me')).status).toBe(401);
    expect((await signIn(made.username, made.password)).status).toBe(204);
  });
  it('can be switched off by a parent at any time', async () => {
    const s = await signIn(made.username, made.password);
    expect((await main.api.put(`${base()}/status`, { active: false })).status).toBe(403);
    expect((await parent.api.put(`${base()}/status`, { active: false })).status).toBe(204);
    expect((await s.api.get('/students')).status).toBe(401);
    expect((await (await signIn(made.username, made.password)).api.get('/students')).status).toBe(403);
    expect((await parent.api.get(base())).body.account.active).toBe(false);
    expect((await admin.api.put(`${base()}/status`, { active: true })).status).toBe(204);
    expect((await notices(parent))[0]).toMatch(/switched on by/); // The parent hears when someone else turns it back on.
  });
  it('is made for a whole class at once, each with its own name', async () => {
    const res = await admin.api.post('/students/accounts', { classId: id.one });
    expect(res.body.map((x: { fullName: string }) => x.fullName)).toEqual(['Ama K. Sowah', 'Kofi Sowah']);
    expect(new Set([made.username, ...res.body.map((x: { username: string }) => x.username)]).size).toBe(3);
    expect((await signIn(res.body[0].username, res.body[0].password)).status).toBe(204);
    expect((await admin.api.post('/students/accounts', { classId: id.one })).body).toEqual([]);
  });
  it('follows the student’s name, and ends when they leave', async () => {
    await admin.api.put(`/students/${id['Ama Sowah']}`, { fullName: 'Ama Sowah-Mills', admissionNo: 'Ama Sowah' });
    const s = await signIn(made.username, made.password);
    expect((await s.api.get('/auth/me')).body.fullName).toBe('Ama Sowah-Mills');
    await admin.api.post(`/students/${id['Ama Sowah']}/leave`, { status: 'WITHDRAWN', on: '2026-10-01' });
    expect((await s.api.get('/auth/me')).status).toBe(401);
    expect((await admin.api.put(`${base()}/status`, { active: true })).status).toBe(400);
  });
});

describe('blood group and genotype', () => {
  it('reads the usual ways of writing them, and never guesses', () => {
    for (const [raw, want] of [['O+', 'O+'], ['o positive', 'O+'], ['O +ve', 'O+'], ['AB Rh-', 'AB-'], ['Group B neg', 'B-'], ['A –', 'A-'], ['0+', 'O+'], ['O', null], ['AS', null], ['?', null]] as const) expect(parseBloodGroup(raw), raw).toBe(want);
    expect([parseGenotype('as'), parseGenotype('S S'), parseGenotype('O+')]).toEqual(['AS', 'SS', null]);
  });
  it('takes a genotype out of the blood group column of an imported file', async () => {
    const rows = [['Yaw One', 'AS'], ['Yaw Two', 'O pos'], ['Yaw Three', 'O']].map(([fullName, bloodGroup], row) => ({ row, values: { fullName, bloodGroup } }));
    const res = (await admin.api.post('/students/import', { save: true, rows })).body;
    expect(res.created).toBe(3);
    expect(res.rows[2].messages.some((m: { text: string }) => /not clear/.test(m.text))).toBe(true);
    const got = await w.db.forSchool(schoolId, (tx) => tx.studentMedical.findMany({ select: { bloodGroup: true, genotype: true }, orderBy: { genotype: 'asc' } }));
    expect(got).toEqual([{ bloodGroup: null, genotype: 'AS' }, { bloodGroup: 'O+', genotype: null }]);
  });
  it('are shown to the child’s own parents without the school’s notes, and to no other family', async () => {
    const path = `/students/${id['Esi Badu']}/medical`;
    expect((await admin.api.put(path, { bloodGroup: 'X' })).status).toBe(400);
    expect((await admin.api.put(path, { bloodGroup: 'B+', genotype: 'AA', allergies: 'Eggs', notes: 'Private remark' })).status).toBe(204);
    expect((await other.api.get(path)).body).toMatchObject({ bloodGroup: 'B+', genotype: 'AA', allergies: 'Eggs', notes: null });
    expect((await parent.api.get(path)).status).toBe(404);
    expect((await other.api.put(path, { bloodGroup: 'A+' })).status).toBe(403);
    // A teacher who is also a parent reaches their own child, not their class.
    const both = await makeMember(w, schoolId, 'TEACHER', 'PARENT');
    await w.db.forSchool(schoolId, async (tx) => { await tx.classTeacher.create({ data: { schoolId, classId: id.two!, membershipId: both.membershipId } }); await tx.guardianLink.create({ data: { schoolId, studentId: id['Kofi Sowah']!, membershipId: both.membershipId, relationship: 'x' } }); });
    expect((await both.api.get(`/students/${id['Esi Badu']}`)).status).toBe(200);
    expect((await both.api.get(path)).status).toBe(404);
    expect((await both.api.get(`/students/${id['Kofi Sowah']}/medical`)).status).toBe(200);
  });
  it('makes usernames from any name', () => {
    expect(['Nana Akosua Asante-Boateng', 'Yɛboah Ɔsei', 'Cher', '李'].map(suggestUsername)).toEqual(['nana.boateng', 'yeboah.osei', 'cher', 'student']);
  });
});
