import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, client, makeMember, makeSchool, type World } from './helpers.js';
import request from 'supertest';

const at = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, head: Member, office: Member, teacher: Member, other: Member, mum: Member, dad: Member, ama: string;
const titles = async (m: Member) => (await m.api.get('/notices')).body.items.map((n: { title: string }) => n.title) as string[];
const ask = (o: object, by = mum) => by.api.post('/requests', { studentId: ama, kind: 'OTHER', details: 'Please help', ...o });
const upload = (m: Member, path: string) => m.api.post(path).set('Content-Type', 'application/octet-stream').send(PDF as unknown as object);
const one = async (id: string, m: Member) => m.api.get(`/requests/${id}`);

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [head, office, teacher, other, mum, dad] = await Promise.all((['HEADTEACHER', 'ADMINISTRATOR', 'TEACHER', 'TEACHER', 'PARENT', 'PARENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    const c = await tx.schoolClass.create({ data: { schoolId, name: 'A', level: 1 } }), d = await tx.schoolClass.create({ data: { schoolId, name: 'B', level: 2 } });
    ama = (await tx.student.create({ data: { schoolId, admissionNo: '1', fullName: 'Ama', classId: c.id } })).id;
    await tx.classTeacher.createMany({ data: [{ schoolId, classId: c.id, membershipId: teacher.membershipId }, { schoolId, classId: d.id, membershipId: other.membershipId }] });
    await tx.guardianLink.createMany({ data: [mum, dad].map((m) => ({ schoolId, studentId: ama, membershipId: m.membershipId, relationship: 'Parent' })) });
  });
});
afterAll(() => w.app.close());

describe('a request', () => {
  it('needs what the school has to know', async () => {
    expect((await ask({ kind: 'ABSENCE' })).body.fields).toHaveProperty('startsOn');
    expect((await ask({ kind: 'EARLY_PICKUP', startsOn: at(1) })).body.fields).toHaveProperty('atTime');
    const stranger = await makeMember(w, schoolId, 'PARENT');
    expect((await ask({}, stranger)).status).toBe(404);
    expect((await client(w.app).get('/requests')).status).toBe(401);
  });
  it('reaches the class teacher and the office, and shows when it was read', async () => {
    const { id } = (await ask({ kind: 'ABSENCE', startsOn: at(3), endsOn: at(4), details: 'A family funeral' })).body;
    expect((await titles(teacher))[0]).toBe(`Time off school: ${mum.user.fullName} asks about Ama`);
    expect((await titles(office))[0]).toMatch(/^Time off school/);
    expect(await titles(other)).toEqual([]);
    expect((await one(id, other)).status).toBe(404);
    expect((await one(id, dad)).status).toBe(404); // Private to whoever sent it.
    expect((await one(id, mum)).body.seenAt).toBeNull();
    expect((await teacher.api.get('/dashboard')).body.requests).toHaveLength(1);
    expect((await one(id, teacher)).body).toMatchObject({ canAnswer: true, seenBy: teacher.user.fullName });
    expect((await one(id, mum)).body).toMatchObject({ seenBy: teacher.user.fullName, status: 'WAITING', canAnswer: false });

    expect((await teacher.api.put(`/requests/${id}/answer`, { approve: false })).body.fields).toHaveProperty('answer');
    expect((await teacher.api.put(`/requests/${id}/answer`, { approve: true, answer: 'Our condolences' })).status).toBe(204);
    expect((await head.api.put(`/requests/${id}/answer`, { approve: true })).status).toBe(409);
    expect((await titles(mum))[0]).toBe('Approved: time off school for Ama');
    expect((await one(id, teacher)).body.answerSeenAt).toBeNull();
    expect((await mum.api.get('/dashboard')).body.children[0].requests).toMatchObject([{ id, status: 'APPROVED' }]);
    await one(id, mum);
    expect((await one(id, teacher)).body.answerSeenAt).not.toBeNull();
    // The register knows now.
    expect((await mum.api.get('/attendance/mine')).body[0].coming).toMatchObject([{ startsOn: at(3), endsOn: at(4) }]);
    const log = await w.db.forSchool(schoolId, (tx) => tx.auditLog.findMany({ where: { action: { startsWith: 'request.' } } }));
    expect(log.map((l) => l.action).sort()).toEqual(['request.approved', 'request.sent']);
    expect(JSON.stringify(log.map((l) => l.detail))).not.toMatch(/funeral|condolences/i);
  });
  it('can carry files, which only the sender and those who answer may open', async () => {
    const { id } = (await ask({ kind: 'DOCUMENT' })).body;
    const f = (await upload(mum, `/requests/${id}/files?name=letter.pdf`)).body;
    expect(f).toMatchObject({ name: 'letter.pdf' });
    for (const [m, status] of [[mum, 200], [teacher, 200], [office, 200], [other, 404], [dad, 404]] as const) expect((await m.api.get(`/learning/files/${f.id}`)).status).toBe(status);
    expect((await teacher.api.del(`/learning/files/${f.id}`)).status).toBe(400);
    expect((await mum.api.del(`/learning/files/${f.id}`)).status).toBe(204);
    await office.api.put(`/requests/${id}/answer`, { approve: false, answer: 'Come to the office' });
    expect((await upload(mum, `/requests/${id}/files?name=letter.pdf`)).status).toBe(400);
  });
  it('can be taken back until it is answered', async () => {
    const { id } = (await ask({})).body;
    expect((await mum.api.post(`/requests/${id}/withdraw`)).status).toBe(204);
    expect((await office.api.put(`/requests/${id}/answer`, { approve: true })).body.message).toBe('The family has taken this back');
    expect((await office.api.get('/requests')).body.waiting).toEqual([]);
  });
});

describe('files with an activity', () => {
  it('go to families, come back with the answer, and show who has read it', async () => {
    const { id } = (await office.api.post('/activities', { kind: 'PERMISSION', name: 'Museum', details: 'x', askAll: true })).body;
    const sheet = (await upload(office, `/activities/${id}/files?name=plan.pdf`)).body;
    expect((await mum.api.get(`/learning/files/${sheet.id}`)).status).toBe(200);
    expect((await office.api.get(`/activities/${id}`)).body.answers[0]).toMatchObject({ seenAt: null, canSee: true });
    expect((await mum.api.get(`/activities/${id}`)).body.files).toMatchObject([{ name: 'plan.pdf' }]);
    expect((await office.api.get(`/activities/${id}`)).body.answers[0].seenAt).not.toBeNull();
    const form = (await upload(mum, `/activities/${id}/replies/${ama}/files?name=signed.pdf`)).body;
    expect((await office.api.get(`/activities/${id}`)).body.answers[0].files).toMatchObject([{ name: 'signed.pdf' }]);
    expect((await other.api.get(`/learning/files/${form.id}`)).status).toBe(404);
    expect((await office.api.get(`/learning/files/${form.id}`)).status).toBe(200);
    expect((await office.api.del(`/activities/${id}`)).status).toBe(400);
    expect((await mum.api.del(`/learning/files/${sheet.id}`)).status).toBe(400);
    expect((await mum.api.del(`/learning/files/${form.id}`)).status).toBe(204);
    expect((await office.api.del(`/activities/${id}`)).status).toBe(204);
    expect((await request(w.app.getHttpServer()).get(`/api/learning/files/${sheet.id}`)).status).toBe(401);
  });
});
