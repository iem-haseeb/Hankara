import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, makeMember, makeSchool, openSession, type World } from './helpers.js';

let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, boss: Member, teacher: Member, outsider: Member, parent: Member, ama: { api: Member['api'] };
const id: Record<string, string> = {};
const questions = [
  { type: 'CHOICE', text: 'Capital of Ghana?', options: ['Kumasi', 'Accra', 'Tamale'], answers: ['Accra'], points: 2 },
  { type: 'TRUE_FALSE', text: 'Water boils at 100 °C', answers: ['True'], points: 1 },
  { type: 'SHORT', text: '7 x 6', answers: ['42', 'forty-two'], points: 3 },
];
const quiz = { kind: 'QUIZ', title: 'Mixed quiz', dueOn: '2099-01-10', published: true, questions };
const add = async (o: object = {}) => { const r = await teacher.api.post(`/learning/courses/${id.course}/items`, { ...quiz, ...o }); expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body.id as string; };
type Q = { id: string; type: string; answers: string[] | null; right: number | null };
const load = async (item: string, by: { api: Member['api'] } = parent) => (await by.api.get(`/learning/items/${item}`)).body as { questions: Q[]; maxMark: number; children: { id: string; canAnswer: boolean; mark: number; answers: object }[]; students: { id: string; mark: number; answers: object | null }[] };
const send = (item: string, child: string, answers: Record<string, string>, by: { api: Member['api'] } = parent) => by.api.put(`/learning/items/${item}/work/${id[child]}/answers`, { answers });
const notices = async (p: { api: Member['api'] }) => (await p.api.get('/notices')).body.items.map((n: { title: string }) => n.title) as string[];

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [boss, teacher, outsider, parent] = await Promise.all((['PROPRIETOR', 'TEACHER', 'TEACHER', 'PARENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member];
  const login = await makeMember(w, schoolId, 'STUDENT');
  ama = await openSession(w, login.user.id, schoolId);
  await w.db.forSchool(schoolId, async (tx) => {
    id.class = (await tx.schoolClass.create({ data: { schoolId, name: 'one', level: 1 } })).id;
    id.subject = (await tx.subject.create({ data: { schoolId, name: 'Science' } })).id;
    id.course = (await tx.course.create({ data: { schoolId, classId: id.class, subjectId: id.subject, teacherId: teacher.membershipId } })).id;
    for (const n of ['ama', 'kofi', 'yaw']) id[n] = (await tx.student.create({ data: { schoolId, admissionNo: n, fullName: n, classId: id.class, accountId: n === 'ama' ? login.membershipId : null } })).id;
    const y = await tx.academicYear.create({ data: { schoolId, name: 'Y', isCurrent: true, startsOn: new Date('2026-09-01'), endsOn: new Date('2027-07-31') } });
    await tx.term.create({ data: { schoolId, yearId: y.id, name: 'T1', isCurrent: true, startsOn: new Date('2026-09-01'), endsOn: new Date('2026-12-01') } });
    await tx.guardianLink.createMany({ data: ['ama', 'kofi'].map((n) => ({ schoolId, studentId: id[n]!, membershipId: parent.membershipId, relationship: 'Mother' })) });
  });
});
afterAll(() => w.app.close());

describe('quizzes', () => {
  it('need proper questions', async () => {
    const say = async (q: object[]) => JSON.stringify((await teacher.api.post(`/learning/courses/${id.course}/items`, { ...quiz, questions: q })).body.fields);
    expect(await say([])).toMatch(/at least one question/);
    expect(await say([{ ...questions[0], options: ['Accra'] }])).toMatch(/at least two/);
    expect(await say([{ ...questions[0], options: ['Accra', 'accra '] }])).toMatch(/the same/);
    expect(await say([{ ...questions[0], answers: ['Lomé'] }])).toMatch(/Choose one right/);
    expect(await say([{ ...questions[2], answers: [' '] }])).toMatch(/Write the right answer/);
  });
  it('never show families the right answers while they are open', async () => {
    const item = await add();
    for (const p of [parent, ama]) {
      const seen = await load(item, p);
      expect(seen.questions).toHaveLength(3);
      expect(seen.questions.every((q) => q.answers === null && q.right === null)).toBe(true);
      expect(JSON.stringify(seen)).not.toMatch(/forty-two/);
    }
    expect((await load(item, teacher)).questions[2]!.answers).toEqual(['42', 'forty-two']);
    expect((await outsider.api.get(`/learning/items/${item}`)).status).toBe(404);
    expect((await notices(ama))[0]).toBe('Quiz in Science: Mixed quiz, due 10 January');
    expect((await notices(parent)).filter((t) => t.includes('Mixed quiz'))).toHaveLength(1); // One notice, though two children are in the class.
  });
  it('are marked at once, one try each', async () => {
    const item = await add();
    const [a, b, c] = (await load(item, ama)).questions.map((q) => q.id) as [string, string, string];
    const res = await send(item, 'ama', { [a]: 'Accra', [b]: 'False', [c]: ' Forty-Two. ' }, ama);
    expect(res.body).toEqual({ mark: 5, maxMark: 6 });
    expect((await send(item, 'ama', { [a]: 'Accra', [b]: 'True', [c]: '42' }, ama)).body.message).toMatch(/already been answered/);
    expect((await notices(parent))[0]).toBe('ama finished the quiz “Mixed quiz”: 5 out of 6');
    expect((await send(item, 'kofi', {}, ama)).status).toBe(404); // Students answer only for themselves.
    expect((await send(item, 'yaw', {})).status).toBe(404);
    expect((await send(item, 'kofi', { [boss.membershipId]: 'x' })).status).toBe(400);
    // Two devices at the same moment: one counts.
    const both = await Promise.all([send(item, 'kofi', { [a]: 'Accra' }), send(item, 'kofi', { [b]: 'True' })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    const staff = await load(item, teacher);
    expect(staff.questions.map((q) => q.right)[2]).toBe(1);
    expect(staff.students.find((s) => s.id === id.ama)).toMatchObject({ mark: 5, answers: { [b]: 'False' } });
    expect((await teacher.api.get('/dashboard')).body.toMark).toBe(0);
    expect((await teacher.api.get(`/learning/courses/${id.course}/marks`)).body.items.some((i: { id: string }) => i.id === item)).toBe(true);
    // Once answered, the questions are fixed, but the teacher may correct a mark or allow another try.
    expect((await teacher.api.put(`/learning/items/${item}`, { ...quiz, questions: questions.slice(1) })).status).toBe(400);
    expect((await teacher.api.put(`/learning/items/${item}`, { ...quiz, title: 'Renamed' })).status).toBe(204);
    expect((await teacher.api.put(`/learning/items/${item}/marks`, { rows: [{ studentId: id.ama, mark: 6, feedback: 'Fair point' }] })).status).toBe(204);
    expect((await load(item, ama)).children[0]).toMatchObject({ mark: 6, canAnswer: false });
    expect((await outsider.api.del(`/learning/items/${item}/work/${id.ama}`)).status).toBe(404);
    expect((await teacher.api.del(`/learning/items/${item}/work/${id.ama}`)).status).toBe(204);
    expect((await load(item, ama)).children[0]!.canAnswer).toBe(true);
  });
  it('close after the last day, and then show the answers', async () => {
    const item = await add({ dueOn: '2026-10-01' });
    const seen = await load(item);
    expect(seen.questions[0]!.answers).toEqual(['Accra']);
    expect(seen.children.every((c) => !c.canAnswer)).toBe(true);
    expect((await send(item, 'ama', {})).body.message).toMatch(/closed/);
  });
  it('can be changed or removed until someone answers', async () => {
    const item = await add({ published: false });
    expect((await ama.api.get(`/learning/items/${item}`)).status).toBe(404);
    expect((await teacher.api.put(`/learning/items/${item}`, { ...quiz, questions: questions.slice(0, 1) })).status).toBe(204);
    expect(await load(item, teacher)).toMatchObject({ maxMark: 2, questions: [{ type: 'CHOICE' }] });
    expect((await teacher.api.del(`/learning/items/${item}`)).status).toBe(204);
    expect((await parent.api.get('/notices')).body.items.some((n: { link: string }) => n.link.endsWith(item))).toBe(false);
  });
});

describe('homework by the student', () => {
  it('is handed in from their own account, and marks reach both student and parent', async () => {
    const item = await add({ kind: 'HOMEWORK', title: 'Essay', maxMark: 10, questions: [] });
    expect((await ama.api.get('/dashboard')).body.children[0].due).toBeGreaterThan(0);
    expect((await ama.api.put(`/learning/items/${item}/work/${id.kofi}`, { text: 'x' })).status).toBe(404);
    expect((await ama.api.put(`/learning/items/${item}/work/${id.ama}`, { text: 'My essay' })).status).toBe(204);
    expect((await ama.api.get(`/learning/students/${id.ama}`)).body).toMatchObject({ family: true });
    expect((await ama.api.get(`/learning/students/${id.kofi}`)).status).toBe(404);
    expect((await parent.api.get(`/learning/items/${item}`)).body.children.find((c: { id: string }) => c.id === id.ama).text).toBe('My essay');
    await teacher.api.put(`/learning/items/${item}/marks`, { rows: [{ studentId: id.ama, mark: 9 }] });
    expect((await notices(ama))[0]).toBe('“Essay” has been marked');
    expect((await notices(parent))[0]).toBe('ama: “Essay” has been marked');
  });
  it('keeps notices personal, and clears them when read', async () => {
    const mine = (await ama.api.get('/notices')).body;
    await parent.api.post('/notices/read', { id: mine.items[0].id });
    expect((await ama.api.get('/notices')).body.unread).toBe(mine.unread);
    await ama.api.post('/notices/read', { id: mine.items[0].id });
    expect((await ama.api.get('/notices')).body.unread).toBe(mine.unread - 1);
    await ama.api.post('/notices/read', {});
    expect((await ama.api.get('/notices')).body.unread).toBe(0);
  });
});
