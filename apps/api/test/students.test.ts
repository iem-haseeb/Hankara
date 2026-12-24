import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, boss: Member, admin: Member, head: Member, accounts: Member, teacher: Member, parent: Member;
const cls: Record<string, string> = {};
const years: Record<string, string> = {};
const today = new Date().toISOString().slice(0, 10);
const add = async (o: object) => { const r = await admin.api.post('/students', o); expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body as { id: string; admissionNo: string }; };
const get = async (id: string, as = admin) => (await as.api.get(`/students/${id}`)).body;
const lastLog = async (action: string) => (await boss.api.get(`/school/audit?action=${action}`)).body[0];

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [boss, admin, head, accounts, teacher, parent] = await Promise.all((['PROPRIETOR', 'ADMINISTRATOR', 'HEADTEACHER', 'ACCOUNTS_OFFICER', 'TEACHER', 'PARENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    for (const [i, name] of ['One', 'Two', 'Three'].entries()) cls[name] = (await tx.schoolClass.create({ data: { schoolId, name, level: i } })).id;
    for (const y of [2025, 2026, 2027]) years[y] = (await tx.academicYear.create({ data: { schoolId, name: String(y), isCurrent: y === 2026, startsOn: new Date(`${y}-09-01`), endsOn: new Date(`${y + 1}-07-31`) } })).id;
    await tx.classTeacher.create({ data: { schoolId, classId: cls.One!, membershipId: teacher.membershipId } });
  });
});
afterAll(() => w.app.close());

describe('admission numbers', () => {
  it('follow the school’s format, skip numbers in use, and never repeat under load', async () => {
    expect((await boss.api.put('/school/admission-numbers', { admissionPrefix: 'HC/{YY}/', admissionDigits: 3, admissionNext: 7 })).status).toBe(204);
    expect((await admin.api.put('/school/admission-numbers', { admissionPrefix: 'X', admissionDigits: 3, admissionNext: 1 })).status).toBe(403);
    await add({ fullName: 'Taken Eight', admissionNo: 'HC/26/008', classId: cls.Three });
    const made = await Promise.all(Array.from({ length: 6 }, (_, i) => add({ fullName: `Numbered ${i}`, admittedOn: '2026-09-10', classId: cls.Three })));
    expect(made.map((m) => m.admissionNo).sort()).toEqual(['007', '009', '010', '011', '012', '013'].map((n) => `HC/26/${n}`));
  });
  it('are refused when someone else has them, whatever the case', async () => {
    const r = await admin.api.post('/students', { fullName: 'Copy', admissionNo: 'hc/26/008' });
    expect(r.status).toBe(409);
    expect(r.body.fields.admissionNo).toBe('Used by Taken Eight');
  });
});

describe('a student record', () => {
  it('asks before adding a child who seems to be here already', async () => {
    await add({ fullName: 'Efua Same', dateOfBirth: '2018-01-02' });
    const again = { fullName: 'efua same', dateOfBirth: '2018-01-02' };
    expect((await admin.api.post('/students', again)).body.code).toBe('POSSIBLE_DUPLICATE');
    expect((await admin.api.post('/students', { ...again, dateOfBirth: '2019-01-02' })).status).toBe(201);
    expect((await admin.api.post('/students', { ...again, confirmDuplicate: true })).status).toBe(201);
  });
  it('checks dates and logs exactly what changed', async () => {
    expect((await admin.api.post('/students', { fullName: 'X', dateOfBirth: '2099-01-01' })).body.fields.dateOfBirth).toMatch(/date of birth/);
    const { id, admissionNo } = await add({ fullName: 'Change Me', admittedOn: '2026-09-10', address: 'Old Road' });
    expect((await admin.api.put(`/students/${id}`, { fullName: 'Change Me', admissionNo, admittedOn: '2026-09-10', address: 'New Road', sex: 'FEMALE' })).status).toBe(204);
    expect((await lastLog('student.updated')).detail).toEqual({ student: 'Change Me', address: ['Old Road', 'New Road'], sex: [null, 'FEMALE'] });
  });
  it('gives teachers and parents the basics, without addresses or contacts', async () => {
    const { id } = await add({ fullName: 'Private Child', classId: cls.One, address: 'Secret Street' });
    await admin.api.post(`/students/${id}/contacts`, { fullName: 'Ma', relationship: 'Mother', phone: '0244000001' });
    await admin.api.post(`/students/${id}/guardians`, { membershipId: parent.membershipId, relationship: 'Father' });
    for (const who of [teacher, parent]) {
      const one = await who.api.get(`/students/${id}`);
      expect(one.body).toMatchObject({ fullName: 'Private Child', office: null });
      const list = await who.api.get('/students');
      expect(list.text + one.text).not.toMatch(/Secret|244000001|"Ma"/);
    }
    expect((await get(id, accounts)).office).toMatchObject({ address: 'Secret Street', contacts: [{ fullName: 'Ma', phone: '+233244000001' }] });
  });
});

describe('medical information', () => {
  it('is seen and changed only by the right roles, every look is logged, and the log never repeats it', async () => {
    const { id } = await add({ fullName: 'Med Child', classId: cls.One });
    expect((await admin.api.put(`/students/${id}/medical`, { allergies: 'Groundnuts', doctorPhone: '024 400 0002' })).status).toBe(204);
    expect((await head.api.get(`/students/${id}/medical`)).body).toMatchObject({ allergies: 'Groundnuts', doctorPhone: '+233244000002', notes: null });
    await head.api.get(`/students/${id}/medical`);
    expect((await head.api.put(`/students/${id}/medical`, {})).status).toBe(403);
    for (const who of [accounts, teacher]) expect((await who.api.get(`/students/${id}/medical`)).status).toBe(403);
    expect((await parent.api.get(`/students/${id}/medical`)).status).toBe(404); // Not their child.
    for (const who of [admin, accounts, teacher]) expect((await who.api.get(`/students/${id}`)).text).not.toMatch(/Groundnuts/);
    const log = (await boss.api.get('/school/audit')).body.filter((e: { action: string }) => e.action.startsWith('student.medical'));
    expect(log.map((e: { action: string }) => e.action)).toEqual(['student.medical_viewed', 'student.medical_changed']); // One entry for two looks in a row.
    expect(JSON.stringify(log)).not.toMatch(/Groundnuts/);
    expect(log[1].detail.parts).toEqual(['allergies', 'doctorPhone']);
  });
});

describe('contacts', () => {
  it('are shared by brothers and sisters, so a new number is changed once', async () => {
    const [a, b] = [await add({ fullName: 'Sib A', classId: cls.Three }), await add({ fullName: 'Sib B', classId: cls.Three })];
    for (const s of [a, b]) expect((await admin.api.post(`/students/${s.id}/contacts`, { fullName: s === a ? 'Yaa Mum' : 'yaa  mum', relationship: 'Mother', phone: s === a ? '0201112223' : '+233 20 111 2223' })).status).toBe(204);
    expect((await admin.api.post(`/students/${a.id}/contacts`, { fullName: 'Yaa Mum', relationship: 'Mother', phone: '0201112223' })).status).toBe(409);
    const [contact] = (await get(a.id)).office.contacts;
    expect(contact.sharedWith).toEqual(['Sib B']);
    expect((await get(a.id)).office.siblings.map((s: { fullName: string }) => s.fullName)).toEqual(['Sib B']);
    await admin.api.put(`/students/${a.id}/contacts/${contact.id}`, { fullName: 'Yaa Mum', relationship: 'Mother', phone: '0209998887', mayCollect: true });
    const other = (await get(b.id)).office.contacts[0];
    expect(other).toMatchObject({ phone: '+233209998887', mayCollect: false }); // Who may collect is decided per child.
    await admin.api.del(`/students/${a.id}/contacts/${contact.id}`);
    expect((await get(b.id)).office.contacts).toHaveLength(1);
    expect((await admin.api.post(`/students/${a.id}/contacts`, { fullName: 'No Way', relationship: 'Aunt' })).body.fields.phone).toMatch(/phone number or an email/);
    expect((await admin.api.post(`/students/${a.id}/contacts`, { fullName: 'Bad', relationship: 'Aunt', phone: '12345' })).body.fields.phone).toMatch(/024/);
  });
  it('can be given an account that shows all their children here', async () => {
    const mail = `mum-${Date.now()}@test.dev`;
    const [a, b] = [await add({ fullName: 'Inv A', classId: cls.Three }), await add({ fullName: 'Inv B', classId: cls.Three })];
    for (const s of [a, b]) await admin.api.post(`/students/${s.id}/contacts`, { fullName: 'Inv Mum', relationship: 'Mother', email: mail });
    const contact = (await get(a.id)).office.contacts[0].id;
    expect((await admin.api.post(`/students/${a.id}/contacts/${contact}/invite`)).body).toEqual({ invited: true, emailSent: true, children: ['Inv A', 'Inv B'] });
    expect((await get(b.id)).office.guardians).toMatchObject([{ email: mail, status: 'INVITED' }]);
    expect((await admin.api.post(`/students/${a.id}/contacts/${contact}/invite`)).body.invited).toBe(false);
    // A staff login must not quietly become a parent login.
    await admin.api.post(`/students/${a.id}/contacts`, { fullName: 'Staff', relationship: 'Father', email: teacher.user.email });
    const staff = (await get(a.id)).office.contacts[1].id;
    expect((await admin.api.post(`/students/${a.id}/contacts/${staff}/invite`)).status).toBe(400);
  });
});

describe('photos', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  it('are private to people who may see the child', async () => {
    const { id } = await add({ fullName: 'Photo Child', classId: cls.Three });
    const put = (b: Buffer) => admin.api.put(`/students/${id}/photo`).set('Content-Type', 'image/png').send(b);
    expect((await put(Buffer.from('<svg onload="x"/>'))).status).toBe(400);
    expect((await put(PNG)).status).toBe(204);
    const seen = await head.api.get(`/students/${id}/photo`);
    expect(seen.headers['content-type']).toBe('image/png');
    expect(seen.headers['cache-control']).toBe('private, no-cache');
    for (const who of [teacher, parent]) expect((await who.api.get(`/students/${id}/photo`)).status).toBe(404);
    expect((await admin.api.del(`/students/${id}/photo`)).status).toBe(204);
    expect((await head.api.get(`/students/${id}/photo`)).status).toBe(404);
  });
});

describe('moving, leaving and coming back', () => {
  it('keeps every step in the history, and hides leavers from their old teacher', async () => {
    const { id } = await add({ fullName: 'Mover', classId: cls.One, admittedOn: '2026-09-10' });
    const sees = async () => (await teacher.api.get('/students')).body.some((s: { id: string }) => s.id === id);
    expect(await sees()).toBe(true);
    expect((await admin.api.post(`/students/${id}/class`, { classId: cls.One, on: today })).status).toBe(400);
    expect((await admin.api.post(`/students/${id}/leave`, { status: 'TRANSFERRED', on: '2026-01-01' })).body.fields.on).toMatch(/before 2026-09-10/);
    expect((await admin.api.post(`/students/${id}/leave`, { status: 'TRANSFERRED', on: '2099-01-01' })).body.fields.on).toMatch(/future/);
    expect((await admin.api.post(`/students/${id}/leave`, { status: 'TRANSFERRED', on: '2026-10-10', note: 'Moved to Kumasi' })).status).toBe(204);
    expect(await sees()).toBe(false);
    expect(await get(id)).toMatchObject({ status: 'TRANSFERRED', leftOn: '2026-10-10', class: null });
    expect((await admin.api.post(`/students/${id}/leave`, { status: 'WITHDRAWN', on: today })).status).toBe(400);
    expect((await admin.api.post(`/students/${id}/class`, { classId: cls.Two, on: today })).status).toBe(204);
    const s = await get(id);
    expect(s).toMatchObject({ status: 'ACTIVE', leftOn: null, class: { name: 'Two' } });
    expect(s.office.history.map((h: { type: string; from: string | null; to: string | null }) => [h.type, h.from, h.to])).toEqual([['RETURNED', null, 'Two'], ['TRANSFERRED', 'One', null], ['ADMITTED', null, 'One']]);
  });
  it('cannot have its history rewritten, even by faulty code', async () => {
    await expect(w.db.forSchool(schoolId, (tx) => tx.studentEvent.updateMany({ data: { note: 'x' } }))).rejects.toThrow(/permission denied/);
    await expect(w.db.forSchool(schoolId, (tx) => tx.studentEvent.deleteMany())).rejects.toThrow(/permission denied/);
  });
});

describe('a new school year', () => {
  it('moves everyone up one class at once, once only', async () => {
    const own = await makeSchool(w.db);
    const a = await makeMember(w, own.id, 'ADMINISTRATOR');
    const ids = await w.db.forSchool(own.id, async (tx) => {
      const c = [];
      for (const [level, name] of ['A', 'B', 'C'].entries()) c.push((await tx.schoolClass.create({ data: { schoolId: own.id, name, level } })).id);
      const y = [];
      for (const n of [2025, 2026, 2027]) y.push((await tx.academicYear.create({ data: { schoolId: own.id, name: `Y${n}`, isCurrent: n === 2026, startsOn: new Date(`${n}-09-01`), endsOn: new Date(`${n + 1}-07-31`) } })).id);
      const s = [];
      for (const [i, n] of ['a1', 'a2', 'b1', 'c1'].entries()) s.push((await tx.student.create({ data: { schoolId: own.id, admissionNo: n, fullName: n, classId: c['aabc'.charCodeAt(i) - 97]! } })).id);
      return { c, y, s };
    });
    const [A, B, C] = ids.c as [string, string, string];
    const plan = { yearId: ids.y[2], on: today, stay: [ids.s[1]], moves: [{ classId: A, toClassId: B }, { classId: B, toClassId: C }, { classId: C, toClassId: null }] };
    expect((await a.api.post('/students/promote', { ...plan, yearId: ids.y[0] })).status).toBe(400);
    expect((await a.api.post('/students/promote', { ...plan, moves: [plan.moves[0], plan.moves[0]] })).status).toBe(400);
    expect((await a.api.post('/students/promote', { ...plan, moves: [{ classId: A, toClassId: cls.One }] })).status).toBe(400); // Another school's class
    // Pressed twice at the same moment.
    const both = await Promise.all([a.api.post('/students/promote', plan), a.api.post('/students/promote', plan)]);
    expect(both.map((r) => r.body.promoted).sort()).toEqual([0, 2]);
    const now = Object.fromEntries((await a.api.get('/students')).body.map((s: { fullName: string; status: string; class: { name: string } | null }) => [s.fullName, s.class?.name ?? s.status]));
    expect(now).toEqual({ a1: 'B', a2: 'A', b1: 'C', c1: 'GRADUATED' });
    expect((await get(ids.s[0]!, a)).office.history[0]).toMatchObject({ type: 'PROMOTED', year: 'Y2027', from: 'A', to: 'B' });
  });
});
