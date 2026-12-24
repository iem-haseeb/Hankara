import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, client, makeMember, makeSchool, type World } from './helpers.js';

const at = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, head: Member, office: Member, teacher: Member, driver: Member, mum: Member, dad: Member, pupil: Member, left: Member;
let classA: string, classB: string, ama: string, kofi: string;
const titles = async (m: Member) => (await m.api.get('/notices')).body.items.map((n: { title: string }) => n.title) as string[];
const list = async (m: Member) => (await m.api.get('/announcements')).body.map((a: { title: string }) => a.title) as string[];
const send = (o: object, by = office) => by.api.post('/announcements', { title: 'News', body: 'Hello', audience: 'ALL', ...o });

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [head, office, teacher, driver, mum, dad, pupil, left] = await Promise.all((['HEADTEACHER', 'ADMINISTRATOR', 'TEACHER', 'DRIVER', 'PARENT', 'PARENT', 'STUDENT', 'PARENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member, Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    classA = (await tx.schoolClass.create({ data: { schoolId, name: 'A', level: 1 } })).id; classB = (await tx.schoolClass.create({ data: { schoolId, name: 'B', level: 2 } })).id;
    ama = (await tx.student.create({ data: { schoolId, admissionNo: '1', fullName: 'Ama', classId: classA, accountId: pupil.membershipId } })).id;
    kofi = (await tx.student.create({ data: { schoolId, admissionNo: '2', fullName: 'Kofi', classId: classB } })).id;
    const gone = (await tx.student.create({ data: { schoolId, admissionNo: '3', fullName: 'Gone', status: 'WITHDRAWN', leftOn: new Date(at(-9)) } })).id;
    await tx.guardianLink.createMany({ data: [[ama, mum], [kofi, dad], [gone, left]].map(([studentId, m]) => ({ schoolId, studentId: studentId as string, membershipId: (m as Member).membershipId, relationship: 'Parent' })) });
  });
});
afterAll(() => w.app.close());

describe('an announcement', () => {
  it('goes to every family, and to staff only when chosen', async () => {
    expect((await send({ title: 'Sports day' })).body.people).toBe(3); // Two parents and one student
    for (const m of [mum, dad, pupil]) { expect(await titles(m)).toEqual(['Sports day']); expect(await list(m)).toEqual(['Sports day']); }
    for (const m of [teacher, driver, left]) { expect(await titles(m)).toEqual([]); expect(await list(m)).toEqual([]); }
    await send({ title: 'Staff too', staffToo: true });
    for (const m of [teacher, driver]) expect(await list(m)).toEqual(['Staff too']);
    expect(await titles(head)).toEqual(['Staff too']);
    expect(await titles(office)).toEqual([]); // Not to whoever sent it
  });
  it('for a class or some students reaches only those families', async () => {
    const c = (await send({ title: 'Class A trip', audience: 'CLASSES', classIds: [classA] })).body.id;
    const s = (await send({ title: 'About Kofi', audience: 'STUDENTS', studentIds: [kofi] })).body.id, own = (await send({ title: 'About Ama', audience: 'STUDENTS', studentIds: [ama] })).body.id;
    expect(await list(mum)).toEqual(['About Ama', 'Class A trip', 'Staff too', 'Sports day']);
    expect(await list(pupil)).toEqual(['Class A trip', 'Staff too', 'Sports day']);
    expect(await list(dad)).toEqual(['About Kofi', 'Staff too', 'Sports day']);
    for (const [m, id] of [[dad, c], [mum, s], [pupil, own], [teacher, c], [driver, s]] as const) expect((await m.api.get(`/announcements/${id}`)).status).toBe(404);
    // Which families got it is for the office to know.
    const seen = (await dad.api.get(`/announcements/${s}`)).body;
    expect(seen).not.toHaveProperty('students'); expect(seen).not.toHaveProperty('seen');
  });
  it('checks what is sent, and who sends it', async () => {
    expect((await send({ audience: 'CLASSES' })).body.fields).toHaveProperty('classIds');
    expect((await send({ audience: 'STUDENTS' })).body.fields).toHaveProperty('studentIds');
    expect((await send({ expiresOn: at(-1) })).body.fields).toHaveProperty('expiresOn');
    expect((await send({}, teacher)).status).toBe(403);
    expect((await send({}, mum)).status).toBe(403);
    expect((await client(w.app).get('/announcements')).status).toBe(401);
  });
  it('shows the office who has opened it', async () => {
    const { id } = (await send({ title: 'Read me' })).body;
    expect((await mum.api.get('/dashboard')).body.announcements[0]).toMatchObject({ title: 'Read me', isNew: true });
    await mum.api.get(`/announcements/${id}`); await mum.api.get(`/announcements/${id}`); await head.api.get(`/announcements/${id}`);
    expect((await mum.api.get('/dashboard')).body.announcements[0]).toMatchObject({ isNew: false });
    const readers = (await office.api.get(`/announcements/${id}/readers`)).body as { id: string; at: string | null; children: string[] }[];
    expect(readers).toHaveLength(3);
    expect(readers.filter((r) => r.at).map((r) => r.id)).toEqual([mum.membershipId]);
    expect(readers.find((r) => r.id === dad.membershipId)!.children).toEqual(['Kofi']);
    expect((await office.api.get(`/announcements/${id}`)).body.seen).toBe(1); // The Headteacher looked, but it was not for them.
    expect((await mum.api.get(`/announcements/${id}/readers`)).status).toBe(403);
  });
  it('carries files only its readers can open', async () => {
    const { id } = (await send({ title: 'With letter', audience: 'CLASSES', classIds: [classA], staffToo: true })).body;
    const up = (m: Member) => m.api.post(`/announcements/${id}/files?name=letter.pdf`).set('Content-Type', 'application/octet-stream').send(PDF as unknown as object);
    expect((await up(mum)).status).toBe(403);
    const f = (await up(office)).body;
    for (const [m, status] of [[mum, 200], [pupil, 200], [driver, 200], [office, 200], [dad, 404]] as const) expect((await m.api.get(`/learning/files/${f.id}`)).status).toBe(status);
    expect((await mum.api.del(`/learning/files/${f.id}`)).status).toBe(400);
    expect((await teacher.api.del(`/learning/files/${f.id}`)).status).toBe(400);
    await office.api.post(`/announcements/${id}/withdraw`);
    expect((await mum.api.get(`/learning/files/${f.id}`)).status).toBe(404);
  });
  it('can be changed, and taken back', async () => {
    const { id } = (await send({ title: 'Closing at 2', email: true, expiresOn: at(0) })).body;
    expect((await head.api.put(`/announcements/${id}`, { title: 'Closing at 1', body: 'New time', expiresOn: at(2), tell: true })).status).toBe(204);
    expect((await titles(mum)).slice(0, 2)).toEqual(['Changed: Closing at 1', 'Closing at 2']);
    expect((await mum.api.get(`/announcements/${id}`)).body).toMatchObject({ title: 'Closing at 1', body: 'New time', changedAt: expect.any(String) });
    expect((await office.api.post(`/announcements/${id}/withdraw`)).status).toBe(204);
    expect((await mum.api.get(`/announcements/${id}`)).status).toBe(404);
    expect(await titles(mum)).not.toContain('Changed: Closing at 1');
    expect((await office.api.get(`/announcements/${id}`)).body).toMatchObject({ canChange: false });
    expect((await office.api.put(`/announcements/${id}`, { title: 'x', body: 'x' })).status).toBe(400);
  });
  it('leaves the home screen after its last day, but can still be read', async () => {
    const { id } = (await send({ title: 'Over soon' })).body;
    await w.db.forSchool(schoolId, (tx) => tx.announcement.update({ where: { id }, data: { expiresOn: new Date(at(-1)) } }));
    expect((await mum.api.get('/dashboard')).body.announcements.map((a: { title: string }) => a.title)).not.toContain('Over soon');
    expect((await mum.api.get('/announcements')).body[0]).toMatchObject({ title: 'Over soon', over: true, isNew: false });
  });
  it('goes by email only to those who want emails', async () => {
    await dad.api.put('/notices/settings', { feeEmails: false });
    await send({ title: 'Mailed', body: 'One\n\nTwo', email: true });
    const rows = await w.db.forSchool(schoolId, (tx) => tx.notification.findMany({ where: { title: 'Mailed' } }));
    expect(rows.find((r) => r.membershipId === mum.membershipId)!.email).toMatchObject({ subject: 'Mailed', lines: ['One', 'Two'] });
    expect(rows.find((r) => r.membershipId === dad.membershipId)!.email).toBeNull();
  });
});
