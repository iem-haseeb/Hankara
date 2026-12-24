import type { IssuedCard } from '@hankra/shared';
import { DEFAULT_GRADING } from '@hankra/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

const at = (n: number) => new Date(Date.now() + n * 86_400_000);
let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, head: Member, teacher: Member, other: Member, mum: Member, ama: string, cards: string[], pupils: string[];

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [head, teacher, other, mum] = await Promise.all((['HEADTEACHER', 'TEACHER', 'TEACHER', 'PARENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    const c = await tx.schoolClass.create({ data: { schoolId, name: 'Grade 5', level: 1 } });
    await tx.classTeacher.create({ data: { schoolId, classId: c.id, membershipId: teacher.membershipId } });
    const old = await tx.academicYear.create({ data: { schoolId, name: '2025/26', startsOn: at(-500), endsOn: at(-200) } }), now = await tx.academicYear.create({ data: { schoolId, name: '2026/27', startsOn: at(-100), endsOn: at(200), isCurrent: true } });
    const terms = [await tx.term.create({ data: { schoolId, yearId: old.id, name: 'Term 3', startsOn: at(-300), endsOn: at(-210) } }), await tx.term.create({ data: { schoolId, yearId: now.id, name: 'Term 1', startsOn: at(-90), endsOn: at(10), isCurrent: true } }), await tx.term.create({ data: { schoolId, yearId: now.id, name: 'Term 2', startsOn: at(20), endsOn: at(90) } })];
    const maths = await tx.subject.create({ data: { schoolId, name: 'Maths' } }), course = await tx.course.create({ data: { schoolId, classId: c.id, subjectId: maths.id } });
    pupils = []; cards = [];
    for (let i = 0; i < 5; i++) pupils.push((await tx.student.create({ data: { schoolId, admissionNo: `HC-${i}`, fullName: `Pupil ${i}`, classId: c.id } })).id);
    ama = pupils[0]!;
    await tx.guardianLink.create({ data: { schoolId, studentId: ama, membershipId: mum.membershipId, relationship: 'Mother' } });
    for (const [t, term] of terms.entries()) for (const [i, studentId] of pupils.entries()) {
      const total = 60 + i * 5 + t * 10; // Pupil 0: 60, then 70. The average of the class: 70, then 80.
      const issued: IssuedCard = { school: 'S', term: term.name, year: t ? '2026/27' : '2025/26', className: t ? 'Grade 5' : 'Grade 4', teachers: [], student: { id: studentId, fullName: `Pupil ${i}`, admissionNo: `HC-${i}` }, subjects: [{ subject: 'Maths', gradeType: 'SCORE', teacher: null, classScore: total, examScore: total, total, grade: 'B', remark: 'Good', place: null, comment: null }],
        average: total, place: null, classSize: 5, grading: { classWeight: 50, bands: DEFAULT_GRADING.bands }, attendance: { here: 50, marked: 55 }, comments: {}, nextTerm: null, approvedBy: 'Head', approvedOn: '2026-12-01' } as unknown as IssuedCard;
      // The marks of term 2 are there, but nobody has approved them.
      const card = await tx.reportCard.create({ data: { schoolId, termId: term.id, classId: c.id, studentId, issued: issued as object, issuedAt: t < 2 ? new Date() : null } });
      if (!i) cards.push(card.id);
    }
    const item = await tx.learningItem.create({ data: { schoolId, courseId: course.id, termId: terms[1]!.id, kind: 'HOMEWORK', title: 'Fractions', maxMark: 20, publishedAt: new Date() } });
    await tx.submission.create({ data: { schoolId, itemId: item.id, studentId: ama, mark: 15, markedAt: new Date(), feedback: 'Neat' } });
  });
});
afterAll(() => w.app.close());

describe('progress in each subject', () => {
  it('compares approved results with the class, and adds homework', async () => {
    const [me] = (await mum.api.get('/results/progress')).body;
    expect(me.terms.map((t: object) => t)).toMatchObject([{ name: 'Term 3', average: 60, classAverage: 70 }, { name: 'Term 1', average: 70, classAverage: 80 }]);
    expect(me.subjects).toHaveLength(1);
    expect(me.subjects[0]).toMatchObject({ name: 'Maths', now: true, reports: [{ total: 60, classAverage: 70 }, { total: 70, classAverage: 80 }], work: { average: 75, pieces: 1, latest: [{ title: 'Fractions', mark: 15, maxMark: 20, feedback: 'Neat' }] } });
    expect(JSON.stringify(me)).not.toContain('Pupil 1');
  });
  it('is for the family, the class teacher and the Headteacher', async () => {
    for (const [m, status] of [[head, 200], [teacher, 200], [other, 404]] as const) expect((await m.api.get(`/results/students/${ama}/progress`)).status).toBe(status);
    expect((await mum.api.get(`/results/students/${pupils[1]}/progress`)).status).toBe(404);
  });
  it('leaves the class average out when the school says so, or when the class is very small', async () => {
    const avg = async () => (await mum.api.get('/results/progress')).body[0].terms.map((t: { classAverage: number | null }) => t.classAverage);
    const g = (await head.api.get('/results/grading')).body;
    const { confirmed: _, ...rules } = g;
    expect((await head.api.put('/results/grading', { ...rules, showAverage: false })).status).toBe(204);
    expect(await avg()).toEqual([null, null]);
    await head.api.put('/results/grading', { ...rules, showAverage: true });
    await w.db.forSchool(schoolId, (tx) => tx.reportCard.updateMany({ where: { studentId: pupils[4], term: { name: 'Term 1' } }, data: { issuedAt: null } }));
    expect(await avg()).toEqual([70, null]);
  });
});

describe('the transcript', () => {
  it('holds every approved term and nothing else', async () => {
    const t = (await mum.api.get(`/results/students/${ama}/transcript`)).body;
    expect(t.years.map((y: { name: string; className: string; terms: object[] }) => [y.name, y.className, y.terms.length])).toEqual([['2025/26', 'Grade 4', 1], ['2026/27', 'Grade 5', 1]]);
    expect(t.average).toBe(65);
  });
  it('comes as a PDF, which is logged', async () => {
    const r = await head.api.get(`/results/students/${ama}/transcript/pdf`);
    expect(r.status).toBe(200);
    expect(r.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(await w.db.forSchool(schoolId, (tx) => tx.auditLog.count({ where: { action: 'results.transcript_made' } }))).toBe(1);
  });
  it('is refused while there is nothing to put on it', async () => {
    const id = await w.db.forSchool(schoolId, async (tx) => (await tx.student.create({ data: { schoolId, admissionNo: 'n', fullName: 'New' } })).id);
    expect((await head.api.get(`/results/students/${id}/transcript/pdf`)).status).toBe(400);
  });
});

describe('a report card', () => {
  it('shows the school that a parent opened it, not that staff did', async () => {
    const seen = () => w.db.forSchool(schoolId, async (tx) => (await tx.reportCard.findUniqueOrThrow({ where: { id: cards[1] } })).seenAt);
    await head.api.get(`/results/cards/${cards[1]}`);
    expect(await seen()).toBeNull();
    await mum.api.get(`/results/cards/${cards[1]}`);
    expect(await seen()).not.toBeNull();
  });
});
