import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_GRADING, GES_EXAMPLE, type IssuedCard } from '@hankra/shared';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

const at = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, head: Member, teacher: Member, other: Member, parent: Member, classId: string, empty: string, termId: string, ama: string, kofi: string, english: string, twi: string;
const report = (m: Member, format: string, id = classId) => m.api.get(`/results/classes/${id}/report?termId=${termId}&format=${format}`).buffer(true).parse((res, done) => { const all: Buffer[] = []; res.on('data', (c: Buffer) => all.push(c)); res.on('end', () => done(null, Buffer.concat(all))); });

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [head, teacher, other, parent] = await Promise.all((['HEADTEACHER', 'TEACHER', 'TEACHER', 'PARENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    const { id: yearId } = await tx.academicYear.create({ data: { schoolId, name: '2026/27', startsOn: new Date(at(-100)), endsOn: new Date(at(200)), isCurrent: true } });
    termId = (await tx.term.create({ data: { schoolId, yearId, name: 'Term 1', startsOn: new Date(at(-60)), endsOn: new Date(at(30)), isCurrent: true } })).id;
    classId = (await tx.schoolClass.create({ data: { schoolId, name: 'Grade 5', level: 1 } })).id; empty = (await tx.schoolClass.create({ data: { schoolId, name: 'Empty', level: 2 } })).id;
    await tx.classTeacher.create({ data: { schoolId, classId, membershipId: teacher.membershipId } });
    ama = (await tx.student.create({ data: { schoolId, admissionNo: '0012', fullName: 'Ama', classId } })).id; kofi = (await tx.student.create({ data: { schoolId, admissionNo: '2', fullName: '=Kofi', classId } })).id;
    await tx.guardianLink.create({ data: { schoolId, studentId: ama, membershipId: parent.membershipId, relationship: 'Mother' } });
    const course = async (name: string) => (await tx.course.create({ data: { schoolId, classId, subjectId: (await tx.subject.create({ data: { schoolId, name } })).id } })).id;
    english = await course('English'); twi = await course('Twi');
  });
  const { curricula: _, ...rest } = DEFAULT_GRADING;
  await head.api.put('/results/grading', { ...rest, curricula: { GES: { ...GES_EXAMPLE, classWeight: 50 } } }).expect(204);
  await head.api.put('/results/curricula', { courses: [{ id: twi, curriculum: 'GES' }] }).expect(204);
  const rows = [{ studentId: ama, classScore: 60, examScore: 80 }, { studentId: kofi, classScore: 30, examScore: 40 }];
  for (const id of [english, twi]) await teacher.api.put(`/results/courses/${id}`, { termId, rows }).expect(204);
});
afterAll(() => w.app.close());

describe('rules for each curriculum', () => {
  it('are set by whoever approves results', async () => {
    expect((await teacher.api.get('/results/curricula')).status).toBe(403);
    expect((await head.api.get('/results/curricula')).body).toEqual([{ id: classId, name: 'Grade 5', courses: [{ id: english, subject: 'English', curriculum: null }, { id: twi, subject: 'Twi', curriculum: 'GES' }] }]);
    expect((await head.api.put('/results/curricula', { courses: [{ id: twi, curriculum: 'IGCSE' }] })).status).toBe(400);
    expect((await head.api.get('/results/grading')).body.curricula).toEqual({ GES: { ...GES_EXAMPLE, classWeight: 50 } });
  });
  it('decide the total and the grade of a subject', async () => {
    const card = (await head.api.get(`/results/classes/${classId}/cards?termId=${termId}`)).body.cards.find((c: IssuedCard) => c.student.fullName === 'Ama') as IssuedCard;
    const w0 = DEFAULT_GRADING.classWeight;
    expect(card.subjects.map((s) => [s.subject, s.total, s.grade, s.curriculum ?? null])).toEqual([['English', Math.round((60 * w0 + 80 * (100 - w0)) / 100), expect.any(String), null], ['Twi', 70, 'P', 'GES']]);
    const sheet = (await teacher.api.get(`/results/courses/${twi}?termId=${termId}`)).body;
    expect(sheet).toMatchObject({ curriculum: 'GES', grading: { classWeight: 50, bands: GES_EXAMPLE.bands } });
  });
  it('need both scores only where both count', async () => {
    await head.api.put('/results/grading', { ...DEFAULT_GRADING, curricula: { GES: { ...GES_EXAMPLE, classWeight: 0 } } }).expect(204);
    await teacher.api.put(`/results/courses/${twi}`, { termId, rows: [{ studentId: ama, classScore: null, examScore: 80 }, { studentId: kofi, classScore: null, examScore: 40 }] }).expect(204);
    expect((await teacher.api.post(`/results/courses/${twi}/hand-in`, { termId })).status).toBe(204);
  });
  it('fall back to the school’s own when a curriculum has none', async () => {
    await head.api.put('/results/grading', { ...DEFAULT_GRADING, curricula: {} }).expect(204);
    expect((await teacher.api.get(`/results/courses/${twi}?termId=${termId}`)).body).toMatchObject({ curriculum: null, grading: { classWeight: DEFAULT_GRADING.classWeight } });
  });
});

describe('the class report', () => {
  it('is for the class teacher and whoever approves, never for families', async () => {
    for (const format of ['pdf', 'xlsx']) {
      const r = await report(teacher, format);
      expect(r.status).toBe(200);
      expect((r.body as Buffer).toString('latin1', 0, 4)).toBe(format === 'pdf' ? '%PDF' : 'PK\x03\x04');
    }
    expect((await report(head, 'pdf')).status).toBe(200);
    expect((await report(other, 'pdf')).status).toBe(404);
    expect((await report(parent, 'pdf')).status).toBe(403);
    expect((await report(head, 'pdf', empty)).status).toBe(400);
    expect((await head.api.get('/school/audit?action=results.class_report_made')).status).toBe(403);
  });
});
