import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PERIODS, weekdayOf } from '@hankra/shared';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

const at = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const long = (d: string) => new Date(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, head: Member, teacher: Member, parent: Member, stranger: Member;
let a: string, b: string, mathsA: string, mathsB: string, artA: string, termId: string;
type P = { id: string; name: string; isBreak: boolean };
let periods: P[];

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [head, teacher, parent, stranger] = await Promise.all((['HEADTEACHER', 'TEACHER', 'PARENT', 'PARENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    const { id: yearId } = await tx.academicYear.create({ data: { schoolId, name: 'Y', startsOn: new Date(at(-100)), endsOn: new Date(at(200)), isCurrent: true } });
    termId = (await tx.term.create({ data: { schoolId, yearId, name: 'Term 1', startsOn: new Date(at(-60)), endsOn: new Date(at(60)), isCurrent: true } })).id;
    a = (await tx.schoolClass.create({ data: { schoolId, name: 'A', level: 1 } })).id; b = (await tx.schoolClass.create({ data: { schoolId, name: 'B', level: 2 } })).id;
    const s = await tx.student.create({ data: { schoolId, admissionNo: '1', fullName: 'Ama', classId: a } });
    await tx.guardianLink.create({ data: { schoolId, studentId: s.id, membershipId: parent.membershipId, relationship: 'Mother' } });
    const maths = (await tx.subject.create({ data: { schoolId, name: 'Maths' } })).id, art = (await tx.subject.create({ data: { schoolId, name: 'Art' } })).id;
    const course = async (classId: string, subjectId: string, teacherId: string | null) => (await tx.course.create({ data: { schoolId, classId, subjectId, teacherId } })).id;
    mathsA = await course(a, maths, teacher.membershipId); mathsB = await course(b, maths, teacher.membershipId); artA = await course(a, art, null);
  });
  expect((await head.api.put('/timetable/periods', { periods: DEFAULT_PERIODS })).status).toBe(204);
  periods = (await head.api.get(`/timetable/classes/${a}`)).body.periods;
});
afterAll(() => w.app.close());
const p = (name: string) => periods.find((x) => x.name === name)!.id;
const put = (id: string, lessons: object[], live = false) => head.api.put(`/timetable/classes/${id}`, { live, lessons });

describe('the week', () => {
  it('stays with the office until it is shown to families', async () => {
    expect((await put(a, [{ weekday: 1, periodId: p('Period 1'), courseId: mathsA, room: 'Lab', curriculum: 'GES' }, { weekday: 1, periodId: p('Period 2'), label: 'Library' }])).body).toEqual({ clashes: [], changed: 2 });
    expect((await parent.api.get(`/timetable/classes/${a}`)).status).toBe(404);
    expect((await parent.api.get('/timetable/mine')).body.children).toEqual([expect.objectContaining({ live: false, lessons: [] })]);
    await put(a, [{ weekday: 1, periodId: p('Period 1'), courseId: mathsA, room: 'Lab', curriculum: 'GES' }], true);
    expect((await parent.api.get('/timetable/mine')).body.children[0].lessons).toEqual([expect.objectContaining({ subject: 'Maths', curriculum: 'GES' })]);
    expect((await stranger.api.get(`/timetable/classes/${a}`)).status).toBe(404);
    expect((await parent.api.get('/notices')).body.items[0].title).toBe('The timetable of A is ready');
  });
  it('warns when a teacher or a room is needed twice', async () => {
    const { clashes } = (await put(b, [{ weekday: 1, periodId: p('Period 1'), courseId: mathsB, room: 'lab' }, { weekday: 2, periodId: p('Period 1'), courseId: mathsB }])).body;
    expect(clashes.map((c: { text: string }) => c.text)).toEqual([`Monday, Period 1: ${teacher.user.fullName} also teaches A`, 'Monday, Period 1: lab is also used by A']);
    expect((await teacher.api.get('/timetable/mine')).body.teaching).toHaveLength(3);
  });
  it('refuses two lessons in one place, and another class’s subject', async () => {
    const one = { weekday: 3, periodId: p('Period 1'), courseId: mathsA };
    expect((await put(a, [one, one])).status).toBe(400);
    expect((await put(a, [{ ...one, courseId: mathsB }])).status).toBe(400);
    expect((await put(a, [{ weekday: 3, periodId: p('Period 1') }])).status).toBe(400);
    expect((await teacher.api.put(`/timetable/classes/${a}`, { live: true, lessons: [] })).status).toBe(403);
  });
  it('keeps a period that lessons still use, and refuses overlaps', async () => {
    const without = periods.filter((x) => x.name !== 'Period 1');
    expect((await head.api.put('/timetable/periods', { periods: without })).body.message).toMatch(/^Period 1 is still used/);
    expect((await head.api.put('/timetable/periods', { periods: periods.filter((x) => x.name !== 'Period 6') })).status).toBe(204);
    expect((await head.api.put('/timetable/periods', { periods: [{ name: 'X', startsAt: '08:00', endsAt: '09:00' }, { name: 'Y', startsAt: '08:30', endsAt: '09:30' }] })).status).toBe(400);
  });
  it('keeps a subject that is on the timetable', async () => {
    const r = await head.api.put(`/classes/${a}/teaching`, { teacherIds: [], courses: [{ subjectId: (await head.api.get(`/classes/${a}`)).body.courses.find((c: { subject: string }) => c.subject === 'Art').subjectId, teacherId: null }] });
    expect(r.body.message).toBe('Maths is still on this class’s timetable. Take it off there first.');
  });
  it('knows its weekdays', () => { expect([weekdayOf('2026-12-21'), weekdayOf('2026-12-27')]).toEqual([1, 7]); });
});

describe('a change', () => {
  const titles = async (m: Member) => (await m.api.get('/notices')).body.items.map((n: { title: string }) => n.title) as string[];
  it('tells families and teachers exactly what is different, and nothing when nothing is', async () => {
    const start = [{ weekday: 1, periodId: p('Period 1'), courseId: mathsA, room: 'Lab', curriculum: 'GES' }];
    expect((await put(a, start, true)).body.changed).toBe(0);
    const before = (await titles(parent)).length;
    expect((await head.api.put(`/timetable/classes/${a}`, { live: true, note: 'Bring paint', lessons: [{ weekday: 1, periodId: p('Period 1'), courseId: artA }] })).body.changed).toBe(1);
    expect((await titles(parent))[0]).toMatch(/^Timetable of A: Monday \d\d:\d\d, Art instead of Maths in Lab\. Bring paint$/);
    expect((await titles(teacher))[0]).toMatch(/^Your lessons in A: Monday \d\d:\d\d, Art instead of Maths in Lab$/);
    expect(await titles(parent)).toHaveLength(before + 1);
    const child = (await parent.api.get('/timetable/mine')).body.children[0];
    expect(child.changes).toEqual([expect.objectContaining({ note: 'Bring paint', changes: [expect.objectContaining({ weekday: 1, from: 'Maths in Lab', to: 'Art' })] })]);
    expect((await parent.api.get('/dashboard')).body.children[0].changes).toHaveLength(1);
    await put(a, start, true);
  });
  it('can be made by the timetable officer everywhere, and by a class teacher in their own class only', async () => {
    const officer = await makeMember(w, schoolId, 'TIMETABLE_OFFICER'), other = await makeMember(w, schoolId, 'TEACHER');
    await w.db.forSchool(schoolId, (tx) => tx.classTeacher.create({ data: { schoolId, classId: b, membershipId: other.membershipId } }));
    const lessons = [{ weekday: 4, periodId: p('Period 1'), courseId: mathsB }];
    expect((await other.api.put(`/timetable/classes/${b}`, { live: false, lessons })).status).toBe(200);
    expect((await other.api.put(`/timetable/classes/${a}`, { live: false, lessons: [] })).status).toBe(403);
    expect((await other.api.put('/timetable/periods', { periods: DEFAULT_PERIODS })).status).toBe(403);
    expect((await officer.api.get(`/timetable/classes/${a}`)).body).toMatchObject({ canEdit: true, canEditDay: true });
    expect((await other.api.get(`/timetable/classes/${b}`)).body).toMatchObject({ canEdit: true, canEditDay: false });
    expect((await officer.api.put(`/timetable/classes/${b}`, { live: false, lessons: [] })).status).toBe(200);
    expect((await officer.api.get('/students')).status).toBe(403);
  });
});

describe('exams', () => {
  const exam = (courseId: string, startsAt: string, endsAt: string, date = at(10)) => head.api.post('/timetable/exams', { termId, courseId, date, startsAt, endsAt });
  it('cannot overlap for one class, or fall outside the term', async () => {
    const { body } = await exam(mathsA, '09:00', '10:30');
    expect((await exam(artA, '10:00', '11:00')).body.message).toBe('A already has Maths at that time');
    expect((await exam(artA, '10:30', '11:00', at(90))).status).toBe(400);
    expect((await exam(mathsA, '12:00', '13:00', at(11))).status).toBe(409);
    expect((await exam(artA, '10:30', '11:30')).status).toBe(201);
    expect((await exam(mathsB, '09:00', '10:00')).status).toBe(201);
    expect((await parent.api.get('/timetable/exams')).body.exams).toEqual([]);
    expect((await head.api.post('/timetable/exams/live', { termId, live: true })).status).toBe(204);
    const seen = (await parent.api.get('/timetable/exams')).body;
    expect(seen.exams.map((e: { subject: string }) => e.subject)).toEqual(['Maths', 'Art']);
    expect((await head.api.put(`/timetable/exams/${body.id}`, { termId, courseId: mathsA, date: at(12), startsAt: '09:00', endsAt: '10:00' })).status).toBe(204);
    expect((await parent.api.get('/notices')).body.items.map((n: { title: string }) => n.title)).toContain(`The Maths exam of A is now on ${long(at(12))}, 09:00`);
    expect((await stranger.api.get('/timetable/exams')).body.exams).toEqual([]);
    expect((await head.api.del(`/timetable/exams/${body.id}`)).status).toBe(204);
    expect((await parent.api.get('/notices')).body.items[0].title).toBe(`The Maths exam of A on ${long(at(12))} is cancelled`);
  });
});
