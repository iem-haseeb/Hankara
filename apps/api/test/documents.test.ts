import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, boss: Member, head: Member, admin: Member, hr: Member, teacher: Member, mum: Member, dad: Member, stranger: Member;
let ama: string;
const PDF = Buffer.from('%PDF-1.4 test');
const send = (p: Member, path: string, q: Record<string, string>, body = PDF) => (p.api.post(`${path}?${new URLSearchParams({ name: 'scan.pdf', ...q })}`) as request.Test).set('Content-Type', 'application/octet-stream').send(body);
const list = async (p: Member, path = `/documents/students/${ama}`) => (await p.api.get(path)).body;
const kinds = async (p: Member) => (await list(p)).items.map((d: { type: string }) => d.type);

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [boss, head, admin, hr, teacher, mum, dad, stranger] = await Promise.all((['PROPRIETOR', 'HEADTEACHER', 'ADMINISTRATOR', 'HR_OFFICER', 'TEACHER', 'PARENT', 'PARENT', 'PARENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member, Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    const c = await tx.schoolClass.create({ data: { schoolId, name: 'one', level: 1 } });
    ama = (await tx.student.create({ data: { schoolId, admissionNo: '1', fullName: 'Ama', classId: c.id } })).id;
    await tx.classTeacher.create({ data: { schoolId, classId: c.id, membershipId: teacher.membershipId } });
    await tx.guardianLink.createMany({ data: [mum, dad].map((p) => ({ schoolId, studentId: ama, membershipId: p.membershipId, relationship: 'x' })) });
  });
});
afterAll(() => w.app.close());

describe('a student’s documents', () => {
  it('are kept by the office, which sees what is missing', async () => {
    expect((await list(admin)).missing).toEqual(['BIRTH_CERTIFICATE', 'IMMUNISATION_CARD']);
    const res = await send(admin, `/documents/students/${ama}`, { type: 'BIRTH_CERTIFICATE', issuedOn: '2018-05-01' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ type: 'BIRTH_CERTIFICATE', issuedOn: '2018-05-01', shared: false, name: 'scan.pdf' });
    expect((await list(head)).missing).toEqual(['IMMUNISATION_CARD']);
    expect((await admin.api.get('/students')).body[0].missingDocuments).toBe(1);
    expect((await mum.api.get('/students')).body[0].missingDocuments).toBeNull();
    expect((await boss.api.get('/dashboard')).body.students.withoutDocuments).toBe(1);
    expect((await send(admin, `/documents/students/${ama}`, { type: 'CV' })).status).toBe(400);
    expect((await send(admin, `/documents/students/${ama}`, { type: 'OTHER' }, Buffer.from('<html>'))).status).toBe(400);
    expect((await send(head, `/documents/students/${ama}`, { type: 'OTHER' })).status).toBe(403);
  });
  it('come from parents too, each seeing only their own and what the school shared', async () => {
    expect((await send(mum, `/documents/students/${ama}`, { type: 'IMMUNISATION_CARD', shared: '1' })).body.shared).toBe(false);
    expect(await kinds(mum)).toEqual(['IMMUNISATION_CARD']);
    expect(await kinds(dad)).toEqual([]); // Not what the other parent sent: they may live apart.
    const other = (await send(admin, `/documents/students/${ama}`, { type: 'OTHER', title: 'School letter' })).body.id;
    expect((await dad.api.get(`/documents/${other}/file`)).status).toBe(404);
    expect((await admin.api.put(`/documents/${other}`, { type: 'OTHER', title: 'School letter', shared: true })).status).toBe(204);
    expect(await kinds(dad)).toEqual(['OTHER']);
    expect((await dad.api.get(`/documents/${other}/file`)).status).toBe(200);
    expect((await dad.api.get('/notices')).body.items[0].title).toBe('The school shared a document about Ama: School letter');
    expect((await mum.api.del(`/documents/${other}`)).status).toBe(403);
    expect((await stranger.api.get(`/documents/students/${ama}`)).status).toBe(404);
    expect((await send(stranger, `/documents/students/${ama}`, { type: 'OTHER' })).status).toBe(404);
    expect((await teacher.api.get(`/documents/students/${ama}`)).status).toBe(403);
    for (const p of [teacher, stranger, hr]) expect((await p.api.get(`/documents/${other}/file`)).status).toBe(404);
  });
  it('leave a trace when staff open or remove them, without their titles', async () => {
    const doc = (await list(admin)).items.find((d: { type: string }) => d.type === 'IMMUNISATION_CARD').id;
    for (let i = 0; i < 2; i++) expect((await head.api.get(`/documents/${doc}/file`)).headers['content-disposition']).toMatch(/^attachment/);
    await mum.api.get(`/documents/${doc}/file`);
    expect((await boss.api.get('/school/audit?action=document.opened')).body.map((x: { detail: object }) => x.detail)).toEqual([{ person: 'Ama', document: 'Immunisation card' }]);
    expect((await admin.api.del(`/documents/${doc}`)).status).toBe(204);
    expect(await kinds(mum)).toEqual(['OTHER']);
    expect(JSON.stringify((await boss.api.get('/school/audit')).body)).not.toContain('School letter');
  });
});

describe('a colleague’s documents', () => {
  it('are sent in by them and kept by HR', async () => {
    const mine = '/documents/people/me';
    const id = (await send(teacher, mine, { type: 'POLICE_CLEARANCE', expiresOn: '2026-12-30' })).body.id;
    expect(await list(teacher, mine)).toMatchObject({ canAdd: true, canManage: false, items: [{ id }] });
    const path = `/documents/people/${teacher.membershipId}`;
    expect((await list(hr, path)).canManage).toBe(true);
    expect((await list(head, path)).items).toHaveLength(1);
    expect((await admin.api.get(path)).status).toBe(404);
    expect((await admin.api.get(`/documents/${id}/file`)).status).toBe(404);
    expect((await admin.api.del(`/documents/${id}`)).status).toBe(404);
    expect((await teacher.api.del(`/documents/${id}`)).status).toBe(403);
    expect((await send(head, path, { type: 'OTHER' })).status).toBe(403);
    expect((await hr.api.get('/dashboard')).body.expiring).toEqual([{ id: teacher.membershipId, fullName: teacher.user.fullName, what: 'Police clearance', on: '2026-12-30' }]);
    expect((await mum.api.get(mine)).status).toBe(404);
    expect((await hr.api.del(`/documents/${id}`)).status).toBe(204);
  });
});
