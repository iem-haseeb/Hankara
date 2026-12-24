import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { IssuedCard } from '@hankra/shared';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

const at = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, head: Member, boss: Member, teacher: Member, maths: Member, outsider: Member, parent: Member, admin: Member;
let classId: string, classB: string, ama: string, kofi: string, far: string, english: string, sums: string, art: string, termId: string, itemId: string;

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [head, boss, teacher, maths, outsider, parent, admin] = await Promise.all((['HEADTEACHER', 'PROPRIETOR', 'TEACHER', 'TEACHER', 'TEACHER', 'PARENT', 'ADMINISTRATOR'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    const { id: yearId } = await tx.academicYear.create({ data: { schoolId, name: '2026/27', startsOn: new Date(at(-100)), endsOn: new Date(at(200)), isCurrent: true } });
    termId = (await tx.term.create({ data: { schoolId, yearId, name: 'Term 1', startsOn: new Date(at(-60)), endsOn: new Date(at(30)), isCurrent: true } })).id;
    await tx.term.create({ data: { schoolId, yearId, name: 'Term 2', startsOn: new Date(at(40)), endsOn: new Date(at(100)) } });
    classId = (await tx.schoolClass.create({ data: { schoolId, name: 'Grade 5', level: 1 } })).id;
    classB = (await tx.schoolClass.create({ data: { schoolId, name: 'Grade 6', level: 2 } })).id;
    await tx.classTeacher.create({ data: { schoolId, classId, membershipId: teacher.membershipId } });
    await tx.classTeacher.create({ data: { schoolId, classId: classB, membershipId: outsider.membershipId } });
    const add = async (admissionNo: string, fullName: string, c: string) => (await tx.student.create({ data: { schoolId, admissionNo, fullName, classId: c } })).id;
    ama = await add('1', 'Ama', classId); kofi = await add('2', 'Kofi', classId); far = await add('3', 'Far', classB);
    await tx.guardianLink.create({ data: { schoolId, studentId: ama, membershipId: parent.membershipId, relationship: 'Mother' } });
    const course = async (name: string, teacherId: string | null, gradeType: 'SCORE' | 'RATING' = 'SCORE') => (await tx.course.create({ data: { schoolId, classId, teacherId, subjectId: (await tx.subject.create({ data: { schoolId, name, gradeType } })).id } })).id;
    english = await course('English', null); sums = await course('Mathematics', maths.membershipId); art = await course('Art', null, 'RATING'); await course('French', null);
    itemId = (await tx.learningItem.create({ data: { schoolId, courseId: sums, termId, kind: 'HOMEWORK', title: 'H', maxMark: 20, publishedAt: new Date() } })).id;
    await tx.submission.create({ data: { schoolId, itemId, studentId: ama, mark: 15, markedAt: new Date() } });
  });
});
afterAll(() => w.app.close());
const row = (studentId: string, classScore: number | null, examScore: number | null, more = {}) => ({ studentId, classScore, examScore, ...more });
const save = (m: Member, id: string, rows: object[]) => m.api.put(`/results/courses/${id}`, { termId, rows });
const handIn = (m: Member, id: string) => m.api.post(`/results/courses/${id}/hand-in`, { termId });
const cls = (step: string, m: Member, body: object = {}) => m.api.post(`/results/classes/${classId}/${step}`, { termId, ...body });
const notices = async (m: Member) => (await m.api.get('/notices')).body.items.map((n: { title: string }) => n.title) as string[];

describe('marks', () => {
  it('are entered by the subject teacher, the class teacher or the Headteacher', async () => {
    expect((await save(maths, sums, [row(ama, 80, 70), row(kofi, 60, 50)])).status).toBe(204);
    expect((await save(maths, english, [row(ama, 1, 1)])).status).toBe(404);
    expect((await save(outsider, sums, [row(ama, 1, 1)])).status).toBe(404);
    expect((await save(teacher, english, [row(ama, 90, 91), row(kofi, 40, null)])).status).toBe(204);
    expect((await save(head, english, [row(kofi, 40, 45)])).status).toBe(204);
    expect((await save(boss, english, [row(kofi, 99, 99)])).status).toBe(403); // Approves, does not enter.
    expect((await admin.api.get(`/results/courses/${english}`)).status).toBe(403);
  });
  it('refuses impossible marks, and children of another class', async () => {
    expect((await save(teacher, english, [row(ama, 101, 1)])).status).toBe(400);
    expect((await save(teacher, english, [row(ama, -1, 1)])).status).toBe(400);
    expect((await save(teacher, english, [row(far, 50, 50)])).status).toBe(400);
    expect((await save(teacher, art, [{ studentId: ama, rating: 'Amazing' }])).status).toBe(400);
    expect((await save(teacher, art, [{ studentId: ama, rating: 'On track', comment: 'Loves clay.' }])).status).toBe(204);
  });
  it('offers the average of homework marks, and writes changed marks in the log', async () => {
    const s = (await maths.api.get(`/results/courses/${sums}`)).body.students;
    expect(s.map((x: { fromWork: number | null }) => x.fromWork)).toEqual([75, null]);
    await save(maths, sums, [row(ama, 80, 72)]);
    const log = (await boss.api.get('/school/audit?action=results.marks')).body;
    expect(log[0].detail).toMatchObject({ subject: 'Mathematics', changes: ['Ama: 80/70 to 80/72'] });
  });
  it('are locked once handed in, until the subject is opened again', async () => {
    expect((await handIn(maths, sums)).status).toBe(204);
    expect((await save(maths, sums, [row(ama, 1, 1)])).status).toBe(409);
    expect((await maths.api.post(`/results/courses/${sums}/send-back`, { termId, note: 'Typing mistake' })).status).toBe(204);
    expect((await save(maths, sums, [row(ama, 80, 70)])).status).toBe(204);
    expect((await handIn(maths, sums)).status).toBe(204);
    expect((await teacher.api.post(`/results/courses/${sums}/send-back`, { termId, note: 'Check Kofi' })).status).toBe(204);
    expect(await notices(maths)).toEqual(['Mathematics marks for Grade 5 need another look: Check Kofi']);
    expect((await handIn(maths, sums)).status).toBe(204);
  });
});

describe('a class report', () => {
  it('goes to the Headteacher only when every marked subject is handed in', async () => {
    expect((await cls('publish', head)).status).toBe(409);
    expect((await cls('submit', teacher)).body.message).toBe('Still open: Art, English. Each subject must be handed in first.');
    await handIn(teacher, art); await handIn(teacher, english);
    const comment = (m: Member, body: object, s = ama) => m.api.put(`/results/classes/${classId}/students/${s}`, { termId, ...body });
    expect((await comment(teacher, { conduct: 'Kind', teacherRemark: 'A joy to teach.' })).status).toBe(204);
    expect((await comment(teacher, { headRemark: 'x' })).status).toBe(403);
    expect((await comment(boss, { conduct: 'x' })).status).toBe(403);
    expect((await comment(maths, { conduct: 'x' })).status).toBe(404);
    expect((await comment(teacher, { conduct: 'x' }, far)).status).toBe(404);
    expect((await cls('submit', maths)).status).toBe(404);
    expect((await cls('submit', teacher)).status).toBe(204);
    expect((await comment(teacher, { conduct: 'Late change' })).status).toBe(400);
    expect((await comment(head, { headRemark: 'Well done.' })).status).toBe(204);
    expect(await notices(head)).toEqual(['Grade 5 reports are ready for your approval']);
  });
  it('shows families nothing before it is published', async () => {
    expect((await parent.api.get('/results/cards')).body).toEqual([]);
    expect((await parent.api.get(`/results/classes/${classId}`)).status).toBe(403);
    const draft = (await head.api.get(`/results/classes/${classId}/cards`)).body;
    expect(draft).toMatchObject({ draft: true });
    expect(draft.cards).toHaveLength(2);
    expect((await cls('publish', teacher)).status).toBe(403);
  });
  let cardId = '';
  it('is worked out correctly and published to the right families', async () => {
    expect((await cls('publish', head)).body).toEqual({ cards: 2 });
    const list = (await parent.api.get('/results/cards')).body;
    expect(list).toEqual([expect.objectContaining({ fullName: 'Ama', term: 'Term 1', average: 83 })]);
    cardId = list[0].id;
    const card = (await parent.api.get(`/results/cards/${cardId}`)).body as IssuedCard;
    expect(card.subjects.map((s) => [s.subject, s.total, s.grade, s.remark])).toEqual([['Art', null, null, 'On track'], ['English', 91, 'A', 'Excellent'], ['Mathematics', 75, 'B', 'Very good']]);
    expect(card).toMatchObject({ place: null, classSize: 2, comments: { teacherRemark: 'A joy to teach.', headRemark: 'Well done.' }, nextTerm: at(40), approvedBy: head.user.fullName });
    expect(await notices(parent)).toEqual(['Ama’s report card for Term 1 is ready']);
    const other = (await head.api.get(`/results/students/${kofi}/cards`)).body[0].id;
    expect((await parent.api.get(`/results/cards/${other}`)).status).toBe(404);
    expect((await parent.api.get(`/results/students/${kofi}/cards`)).status).toBe(404);
    expect((await maths.api.get(`/results/cards/${other}`)).status).toBe(404);
  });
  it('does not change afterwards, whatever else changes', async () => {
    expect((await save(teacher, english, [row(ama, 1, 1)])).status).toBe(409);
    expect((await teacher.api.post(`/results/courses/${english}/send-back`, { termId, note: 'x' })).status).toBe(400);
    const g = (await head.api.get('/results/grading')).body;
    expect((await head.api.put('/results/grading', { ...g, classWeight: 0, showPosition: true })).status).toBe(204);
    const card = (await parent.api.get(`/results/cards/${cardId}`)).body as IssuedCard;
    expect([card.average, card.place, card.grading.classWeight]).toEqual([83, null, 50]);
  });
  it('can be taken back, corrected and published again', async () => {
    expect((await cls('withdraw', teacher, { note: 'x' })).status).toBe(403);
    expect((await cls('withdraw', head, { note: 'English is wrong' })).status).toBe(204);
    expect((await parent.api.get(`/results/cards/${cardId}`)).status).toBe(404);
    expect(await notices(parent)).toEqual([]);
    await teacher.api.post(`/results/courses/${english}/send-back`, { termId, note: 'Fix' });
    await save(teacher, english, [row(ama, 90, 71)]);
    await handIn(teacher, english);
    await cls('submit', teacher);
    expect((await cls('send-back', head, { note: 'Add a remark for Kofi' })).status).toBe(204);
    expect((await teacher.api.get(`/results/classes/${classId}`)).body).toMatchObject({ stage: 'OPEN', returned: 'Add a remark for Kofi' });
    await cls('submit', teacher);
    expect((await cls('publish', head)).status).toBe(201);
    const card = (await parent.api.get(`/results/cards/${cardId}`)).body as IssuedCard;
    // Exams now count for everything, and places are shown.
    expect(card.subjects.find((s) => s.subject === 'English')).toMatchObject({ total: 71, place: 1 });
    expect(card.place).toBe(1);
  });
  it('keeps a subject with marks in the class', async () => {
    const r = await head.api.put(`/classes/${classId}/teaching`, { teacherIds: [teacher.membershipId], courses: [] });
    expect(r.status).toBe(400);
  });
});

describe('grading and the comments bank', () => {
  it('checks the grade scale', async () => {
    const put = (bands: object[], ratings = ['Good', 'Fair']) => head.api.put('/results/grading', { classWeight: 40, showPosition: false, bands, ratings });
    expect((await put([{ grade: 'A', from: 80, remark: 'x' }, { grade: 'B', from: 10, remark: 'x' }])).status).toBe(400);
    expect((await put([{ grade: 'A', from: 80, remark: 'x' }, { grade: 'a', from: 0, remark: 'x' }])).status).toBe(400);
    expect((await put([{ grade: 'F', from: 0, remark: 'x' }, { grade: 'P', from: 50, remark: 'x' }])).status).toBe(204);
    expect((await head.api.get('/results/grading')).body).toMatchObject({ confirmed: true, bands: [{ grade: 'P' }, { grade: 'F' }] });
    expect((await teacher.api.put('/results/grading', {})).status).toBe(403);
  });
  it('is kept by those who approve results', async () => {
    const { body } = await head.api.post('/results/comments', { kind: 'conduct', text: 'Always polite.' });
    expect((await teacher.api.get('/results/comments')).body).toEqual([expect.objectContaining({ text: 'Always polite.' })]);
    expect((await head.api.post('/results/comments', { kind: 'conduct', text: 'Always polite.' })).status).toBe(409);
    expect((await teacher.api.post('/results/comments', { kind: 'conduct', text: 'x' })).status).toBe(403);
    expect((await head.api.del(`/results/comments/${body.id}`)).status).toBe(204);
  });
});
