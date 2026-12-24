import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { attendanceRate, bandOf, DEFAULT_GRADING, noCounts, ordinal, placeOf, totalScore } from '@hankra/shared';
import { readSpreadsheet } from '../src/students/spreadsheet.js';
import { boot, client, makeMember, makeSchool, type World } from './helpers.js';

const at = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const TODAY = at(0), YESTERDAY = at(-1);
let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, head: Member, boss: Member, admin: Member, teacher: Member, other: Member, parent: Member, hr: Member, driver: Member;
let classA: string, classB: string, ama: string, kofi: string, esi: string, yearId: string;

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [head, boss, admin, teacher, other, parent, hr, driver] = await Promise.all((['HEADTEACHER', 'PROPRIETOR', 'ADMINISTRATOR', 'TEACHER', 'TEACHER', 'PARENT', 'HR_OFFICER', 'DRIVER'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member, Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    yearId = (await tx.academicYear.create({ data: { schoolId, name: 'Y', startsOn: new Date(at(-200)), endsOn: new Date(at(100)), isCurrent: true } })).id;
    await tx.term.create({ data: { schoolId, yearId, name: 'Old term', startsOn: new Date(at(-190)), endsOn: new Date(at(-100)) } });
    await tx.term.create({ data: { schoolId, yearId, name: 'Term', startsOn: new Date(at(-60)), endsOn: new Date(at(30)), isCurrent: true } });
    classA = (await tx.schoolClass.create({ data: { schoolId, name: 'Hawks', level: 1 } })).id;
    classB = (await tx.schoolClass.create({ data: { schoolId, name: 'Robins', level: 2 } })).id;
    await tx.classTeacher.create({ data: { schoolId, classId: classA, membershipId: teacher.membershipId } });
    await tx.classTeacher.create({ data: { schoolId, classId: classB, membershipId: other.membershipId } });
    const add = async (admissionNo: string, fullName: string, classId: string) => (await tx.student.create({ data: { schoolId, admissionNo, fullName, classId } })).id;
    ama = await add('1', 'Ama', classA); kofi = await add('2', 'Kofi', classA); esi = await add('3', 'Esi', classB);
    await tx.guardianLink.create({ data: { schoolId, studentId: ama, membershipId: parent.membershipId, relationship: 'Mother' } });
  });
  expect((await head.api.put('/attendance/rules', { dueAt: '09:00', flagBelow: 90, tellParents: true, staffStartAt: '07:30', schoolDays: [1, 2, 3, 4, 5, 6, 7] })).status).toBe(204);
});
afterAll(() => { vi.useRealTimers(); return w.app.close(); });
const path = (d = TODAY, c = classA) => `/attendance/registers/${c}/${d}`;
const send = (m: Member, a: string, k: string, version = 0, d = TODAY) => m.api.put(path(d), { version, marks: [{ studentId: ama, code: a }, { studentId: kofi, code: k }] });
const notices = async (m: Member) => (await m.api.get('/notices')).body.items.map((n: { title: string }) => n.title) as string[];

describe('sums', () => {
  it('counts late as at school, and never rounds up over the limit', () => {
    expect(attendanceRate(noCounts())).toBeNull();
    expect(attendanceRate({ P: 8, L: 1, A: 1, I: 0, E: 0 })).toBe(90);
    expect(attendanceRate({ P: 8995, L: 0, A: 1000, I: 5, E: 0 })).toBe(89.9);
  });
  it('gives no total until every part that counts is in', () => {
    expect(totalScore({ classScore: 80, examScore: 61 }, 50)).toBe(71);
    expect(totalScore({ classScore: 80, examScore: null }, 50)).toBeNull();
    expect(totalScore({ classScore: null, examScore: 64 }, 0)).toBe(64);
    expect(bandOf(80, DEFAULT_GRADING.bands)?.grade).toBe('A');
    expect(bandOf(79, DEFAULT_GRADING.bands)?.grade).toBe('B');
    expect([90, 80, 80, 70].map((x) => placeOf(x, [90, 80, 80, 70]))).toEqual([1, 2, 2, 4]);
    expect([1, 2, 3, 4, 11, 12, 13, 21, 111].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '111th']);
  });
});

describe('a register', () => {
  it('needs every child marked', async () => {
    const r = await teacher.api.put(path(), { version: 0, marks: [{ studentId: ama, code: 'P' }] });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'LIST_CHANGED', message: 'Not marked yet: Kofi' });
  });
  it('is sent once, and a repeat from a weak signal changes nothing', async () => {
    expect((await send(teacher, 'A', 'P')).body).toEqual({ version: 1, changed: 2 });
    expect((await send(teacher, 'A', 'P')).body).toEqual({ version: 1, changed: 0 });
    expect(await notices(parent)).toEqual([expect.stringContaining('Ama was marked absent today')]);
  });
  it('is not overwritten by a phone that has not seen the latest one', async () => {
    const r = await send(head, 'P', 'P', 0);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('REGISTER_CHANGED');
  });
  it('can be put right: the alert goes away, and someone who read it is told', async () => {
    expect((await send(teacher, 'L', 'P', 1)).body).toEqual({ version: 2, changed: 1 });
    expect(await notices(parent)).toEqual([]);
    await send(teacher, 'A', 'P', 2);
    await parent.api.post('/notices/read', {});
    await send(head, 'E', 'P', 3);
    expect(await notices(parent)).toEqual([expect.stringMatching(/^Correction: Ama is now marked excused, not absent/)]);
    const log = (await boss.api.get('/school/audit?action=attendance.register')).body;
    expect(log[0]).toMatchObject({ action: 'attendance.register_changed', detail: { changes: ['Ama: A to E'] } });
  });
  it('two phones at once: one wins, and nothing is lost quietly', async () => {
    const both = await Promise.all([send(teacher, 'P', 'L', 0, YESTERDAY), send(head, 'A', 'P', 0, YESTERDAY)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });
  it('belongs to the class teacher and the Headteacher, and the office only reads', async () => {
    expect((await other.api.get(path())).status).toBe(404);
    expect((await send(other, 'P', 'P')).status).toBe(404);
    expect((await admin.api.get(path())).body).toMatchObject({ canMark: false, sentAt: expect.any(String) });
    expect((await send(admin, 'P', 'P')).status).toBe(403);
    expect((await parent.api.get(path())).status).toBe(403);
  });
  it('is refused in the future, outside terms, on holidays and at weekends', async () => {
    expect((await send(teacher, 'P', 'P', 0, at(1))).body.message).toBe('This day has not come yet');
    expect((await send(teacher, 'P', 'P', 0, at(-80))).body.message).toMatch(/outside the school terms/);
    const { body } = await head.api.post('/attendance/closures', { name: 'Founders’ Day', startsOn: at(-3), endsOn: at(-3) });
    expect((await send(teacher, 'P', 'P', 0, at(-3))).body.message).toBe('The school is closed: Founders’ Day');
    expect((await head.api.del(`/attendance/closures/${body.id}`)).status).toBe(204);
    // An earlier term is for the Headteacher.
    expect((await send(teacher, 'P', 'P', 0, at(-120))).body.message).toMatch(/This term is over/);
    expect((await send(head, 'P', 'P', 0, at(-120))).status).toBe(200);
    expect((await teacher.api.get(path('nonsense'))).status).toBe(400);
  });
  it('ignores a child from another class instead of marking them', async () => {
    const r = await teacher.api.put(path(at(-5)), { version: 0, marks: [{ studentId: ama, code: 'P' }, { studentId: kofi, code: 'P' }, { studentId: esi, code: 'A' }] });
    expect(r.body.changed).toBe(2);
    expect((await head.api.get(`/attendance/students/${esi}`)).body.marked).toBe(0);
  });
});

describe('what families do and see', () => {
  it('lets a parent say ahead of time that a child stays home', async () => {
    const r = await parent.api.post(`/attendance/students/${ama}/absences`, { startsOn: at(1), endsOn: at(2), ill: true, reason: 'Fever' });
    expect(r.status).toBe(201);
    expect((await teacher.api.get(path(at(1)))).body.students[0]).toMatchObject({ fullName: 'Ama', code: null, told: { ill: true, reason: 'Fever' } });
    expect(await notices(teacher)).toEqual([expect.stringContaining('Ama will be away from')]);
    expect((await parent.api.post(`/attendance/students/${ama}/absences`, { startsOn: at(2), endsOn: at(2) })).body.message).toMatch(/already knows/);
    expect((await parent.api.post(`/attendance/students/${kofi}/absences`, { startsOn: at(1), endsOn: at(1) })).status).toBe(404);
    // The reason stays out of the log.
    expect(JSON.stringify((await boss.api.get('/school/audit?action=attendance.absence')).body)).not.toMatch(/Fever/);
    expect((await other.api.del(`/attendance/absences/${r.body.id}`)).status).toBe(404);
    expect((await parent.api.del(`/attendance/absences/${r.body.id}`)).status).toBe(204);
  });
  it('shows a parent only their own child', async () => {
    const mine = (await parent.api.get('/attendance/mine')).body;
    expect(mine.map((c: { fullName: string }) => c.fullName)).toEqual(['Ama']);
    expect((await parent.api.get(`/attendance/students/${kofi}`)).status).toBe(404);
    expect((await other.api.get(`/attendance/students/${ama}`)).status).toBe(404);
  });
});

describe('reports', () => {
  it('lists the day, with classes that have not sent a register', async () => {
    const d = (await boss.api.get(`/attendance/day?date=${TODAY}`)).body;
    expect(d.classes.map((c: { name: string; sentAt: string | null }) => [c.name, !!c.sentAt])).toEqual([['Hawks', true], ['Robins', false]]);
    expect(d.away).toEqual([expect.objectContaining({ fullName: 'Ama', code: 'E', className: 'Hawks' })]);
    expect((await teacher.api.get(`/attendance/day?date=${TODAY}`)).body.classes).toHaveLength(1);
  });
  it('flags a child below the limit after enough days', async () => {
    expect((await head.api.get('/attendance/below')).body.students).toEqual([]);
    for (const n of [-10, -11, -12, -13]) await send(teacher, 'A', 'P', 0, at(n));
    const { students } = (await head.api.get('/attendance/below')).body;
    expect(students.map((s: { fullName: string }) => s.fullName)).toEqual(['Ama']);
    expect((await other.api.get('/attendance/below')).body.students).toEqual([]);
  });
  it('makes a month for one class and for the school, and an Excel file', async () => {
    const month = TODAY.slice(0, 7);
    const one = (await teacher.api.get(`/attendance/month?month=${month}&classId=${classA}`)).body;
    expect(one.students.find((s: { id: string }) => s.id === ama).codes[TODAY]).toBe('E');
    expect((await teacher.api.get(`/attendance/month?month=${month}&classId=${classB}`)).status).toBe(404);
    expect((await head.api.get(`/attendance/month?month=${month}`)).body.classes).toHaveLength(2);
    const file = await head.api.get(`/attendance/month?month=${month}&classId=${classA}&format=xlsx`).buffer(true).parse((res, done) => { const parts: Buffer[] = []; res.on('data', (c: Buffer) => parts.push(c)); res.on('end', () => done(null, Buffer.concat(parts))); });
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toContain(`attendance-hawks-${month}.xlsx`);
    const rows = readSpreadsheet(file.body);
    expect(rows[0]!.cells.slice(0, 2)).toEqual(['Admission no.', 'Name']);
    expect(rows[1]!.cells.slice(0, 2)).toEqual(['1', 'Ama']);
  });
});

describe('staff clocking', () => {
  const codeFrom = async (path: string) => {
    const r = await client(w.app).get(path.replace('/clock-screen/', '/staff-attendance/screen/'));
    return { status: r.status, body: r.body };
  };
  it('signs staff in and out with the code on the screen, and nobody else', async () => {
    const { body: { path: link } } = await hr.api.post('/staff-attendance/screen');
    const screen = await codeFrom(link);
    expect(screen.body).toMatchObject({ qr: expect.stringMatching(/^data:image\/png/), school: expect.any(String) });
    const { keyedHash, sha256 } = await import('../src/common/crypto.js');
    const code = (ago = 0) => keyedHash(`clock|${schoolId}|${sha256(link.split('/').pop()!)}|${Math.floor(Date.now() / 30_000) - ago}`).slice(0, 24);
    expect((await driver.api.post('/staff-attendance/clock', { code: code() })).body.did).toBe('in');
    expect((await driver.api.post('/staff-attendance/clock', { code: code() })).body.did).toBe('already');
    expect((await parent.api.post('/staff-attendance/clock', { code: code() })).status).toBe(403);
    expect((await teacher.api.post('/staff-attendance/clock', { code: code(10) })).body.message).toMatch(/expired/);
    expect((await teacher.api.post('/staff-attendance/clock', { code: 'made-up-code-made-up' })).status).toBe(400);
    // An hour later the same scan means going home.
    await w.db.forSchool(schoolId, (tx) => tx.staffDay.updateMany({ where: { membershipId: driver.membershipId }, data: { inAt: '00:00' } }));
    const now = new Date(); now.setUTCHours(16, 0, 0, 0);
    vi.useFakeTimers({ toFake: ['Date'], now });
    await w.db.identity.session.updateMany({ where: { userId: driver.user.id }, data: { expiresAt: new Date(+now + 3_600_000) } });
    expect((await driver.api.post('/staff-attendance/clock', { code: code() })).body).toEqual({ did: 'out', at: '16:00' });
    vi.useRealTimers();
    // A new link switches the old one off.
    await hr.api.post('/staff-attendance/screen');
    expect((await codeFrom(link)).status).toBe(404);
    expect((await driver.api.post('/staff-attendance/clock', { code: code() })).status).toBe(400);
  });
  it('lets HR put a day right, but not their own', async () => {
    const put = (m: Member, id: string, body: object, d = YESTERDAY) => m.api.put(`/staff-attendance/${id}/${d}`, body);
    expect((await put(hr, teacher.membershipId, { inAt: '08:10', outAt: '15:00' })).status).toBe(204);
    expect((await put(hr, teacher.membershipId, { inAt: '15:00', outAt: '08:10' })).status).toBe(400);
    expect((await put(hr, teacher.membershipId, { inAt: '08:00', away: 'SICK' })).status).toBe(400);
    expect((await put(hr, hr.membershipId, { inAt: '07:00' })).status).toBe(403);
    expect((await put(hr, parent.membershipId, { inAt: '07:00' })).status).toBe(404);
    expect((await put(hr, other.membershipId, { away: 'SICK', note: 'Malaria' })).status).toBe(204);
    expect((await put(hr, other.membershipId, { inAt: '07:00' }, at(1))).status).toBe(400);
    expect((await put(hr, other.membershipId, { away: 'LEAVE' }, at(1))).status).toBe(204);
    expect(JSON.stringify((await boss.api.get('/school/audit?action=staff.day')).body)).not.toMatch(/Malaria/);
    const d = (await head.api.get(`/staff-attendance/day?date=${YESTERDAY}`)).body;
    const of = (id: string) => d.staff.find((s: { id: string }) => s.id === id).day;
    expect(of(teacher.membershipId)).toMatchObject({ inAt: '08:10', late: true, byHand: hr.user.fullName });
    const m = (await hr.api.get(`/staff-attendance/month?month=${YESTERDAY.slice(0, 7)}`)).body.staff.find((s: { id: string }) => s.id === teacher.membershipId);
    expect(m).toMatchObject({ late: 1, present: 1 });
    expect((await hr.api.get(`/staff-attendance/month?month=${YESTERDAY.slice(0, 7)}&format=xlsx`)).status).toBe(200);
    expect((await teacher.api.get('/staff-attendance/mine')).body.days).toHaveLength(1);
  });
});
