import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, boss: Member, teacher: Member, coach: Member, driver: Member, mum: Member, dad: Member, kid: Member;
const id: Record<string, string> = {};
const add = async (o: object, by = boss) => { const r = await by.api.post('/activities', { kind: 'CLUB', name: 'Chess', ...o }); expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body.id as string; };
const answer = (a: string, child: string, yes: boolean, by = mum) => by.api.put(`/activities/${a}/replies/${id[child]}`, { answer: yes ? 'YES' : 'NO' });
const one = async (a: string, by = mum) => (await by.api.get(`/activities/${a}`)).body;
const notices = async (p: Member) => (await p.api.get('/notices')).body.items.map((n: { title: string }) => n.title) as string[];

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [boss, teacher, coach, driver, mum, dad, kid] = await Promise.all((['PROPRIETOR', 'TEACHER', 'TEACHER', 'DRIVER', 'PARENT', 'PARENT', 'STUDENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    for (const [i, n] of ['one', 'two'].entries()) id[n] = (await tx.schoolClass.create({ data: { schoolId, name: n, level: i } })).id;
    for (const [n, c] of [['ama', 'one'], ['kofi', 'one'], ['esi', 'two']] as const) id[n] = (await tx.student.create({ data: { schoolId, admissionNo: n, fullName: n, classId: id[c], accountId: n === 'ama' ? kid.membershipId : null } })).id;
    await tx.classTeacher.create({ data: { schoolId, classId: id.one!, membershipId: teacher.membershipId } });
    await tx.guardianLink.createMany({ data: [{ schoolId, studentId: id.ama!, membershipId: mum.membershipId, relationship: 'Mother' }, { schoolId, studentId: id.ama!, membershipId: dad.membershipId, relationship: 'Father' }, { schoolId, studentId: id.esi!, membershipId: dad.membershipId, relationship: 'Father' }] });
  });
});
afterAll(() => w.app.close());

describe('joining an activity', () => {
  it('takes a parent’s yes: a student can only ask', async () => {
    const a = await add({ classIds: [id.one], leaderId: coach.membershipId });
    expect(await notices(kid)).toContain('New club: Chess');
    expect((await kid.api.put(`/activities/${a}/replies/${id.ama}`, { answer: 'YES' })).status).toBe(403);
    expect((await kid.api.post(`/activities/${a}/ask`)).status).toBe(204);
    expect((await kid.api.post(`/activities/${a}/ask`)).status).toBe(400);
    expect((await notices(mum))[0]).toBe('ama would like to join Chess. Please answer');
    expect((await mum.api.get('/dashboard')).body.children[0].toAnswer).toBe(1);
    expect((await answer(a, 'ama', true)).status).toBe(204);
    expect((await notices(kid))[0]).toBe('You have a place: Chess');
    expect((await kid.api.get('/dashboard')).body.children[0].joined).toMatchObject([{ name: 'Chess' }]);
    expect((await mum.api.get('/dashboard')).body.children[0].toAnswer).toBe(0);
    expect(await one(a)).toMatchObject({ staff: null, answers: null, canEdit: false, children: [{ fullName: 'ama', status: 'YES', by: mum.user.fullName }] });
    const log = (await boss.api.get('/school/audit?action=activity.answered')).body[0];
    expect(log).toMatchObject({ actorName: mum.user.fullName, detail: { activity: 'Chess', student: 'ama', answer: 'yes' } });
  });
  it('is only for the classes invited, and for your own child', async () => {
    const a = await add({ classIds: [id.one] });
    expect((await answer(a, 'esi', true, dad)).status).toBe(404);
    expect((await answer(a, 'kofi', true)).status).toBe(404);
    expect((await dad.api.get('/activities')).body.find((x: { id: string }) => x.id === a).children.map((c: { fullName: string }) => c.fullName)).toEqual(['ama']);
    const b = await add({ classIds: [id.two] });
    for (const p of [mum, kid]) expect((await p.api.get(`/activities/${b}`)).status).toBe(404);
    expect((await kid.api.post(`/activities/${b}/ask`)).status).toBe(404);
  });
  it('never gives the last place to two children', async () => {
    const a = await add({ capacity: 1 });
    const both = await Promise.all([answer(a, 'ama', true, mum), answer(a, 'esi', true, dad)]);
    expect(both.map((r) => r.status).sort()).toEqual([204, 409]);
    expect((await one(a, boss)).staff).toMatchObject({ yes: 1, invited: 3 });
    const winner = both[0].status === 204 ? ['ama', mum] as const : ['esi', dad] as const;
    expect((await answer(a, winner[0], true, winner[1])).status).toBe(204); // Saying yes again keeps the place.
    expect((await answer(a, winner[0], false, winner[1])).status).toBe(204);
    expect((await answer(a, 'esi', true, dad)).status).toBe(204);
  });
});

describe('asking for permission', () => {
  const trip = { kind: 'TRIP', name: 'Aburi Gardens', askAll: true, startsOn: '2099-02-01', replyBy: '2099-01-20', place: 'Aburi' };
  it('waits for every family, on paper too', async () => {
    const a = await add({ ...trip, classIds: [id.one] });
    expect((await notices(mum))[0]).toBe('Please answer by 20 January: Aburi Gardens');
    expect((await one(a)).children[0]).toMatchObject({ status: null, waiting: true });
    expect((await answer(a, 'kofi', true, boss)).status).toBe(204);
    expect((await one(a, boss)).answers.map((x: { fullName: string; status: string; onPaper: boolean }) => [x.fullName, x.status, x.onPaper])).toEqual([['ama', null, false], ['kofi', 'YES', true]]);
    // If the school answers for a parent who has an account, the parent hears about it.
    await answer(a, 'ama', true, boss);
    expect((await notices(mum))[0]).toMatch(/entered your answer for ama: yes to Aburi Gardens/);
  });
  it('asks again when the details change', async () => {
    const a = await add({ ...trip, classIds: [id.one] });
    await answer(a, 'ama', true);
    await boss.api.put(`/activities/${a}`, { ...trip, classIds: [id.one] });
    expect((await one(a)).children[0]).toMatchObject({ stale: false });
    expect((await boss.api.put(`/activities/${a}`, { ...trip, place: 'Kakum', classIds: [id.one] })).status).toBe(204);
    expect((await one(a)).children[0]).toMatchObject({ status: 'YES', stale: true, waiting: true });
    expect((await notices(mum))[0]).toMatch(/details of Aburi Gardens have changed/);
    await answer(a, 'ama', true);
    expect((await one(a)).children[0]).toMatchObject({ stale: false, waiting: false });
  });
  it('is not shown to students, and stops at the last day', async () => {
    const a = await add({ kind: 'PERMISSION', name: 'Photos on the website', replyBy: '2099-01-01' });
    expect((await kid.api.get(`/activities/${a}`)).status).toBe(404);
    expect((await one(a)).children[0].waiting).toBe(true);
    const late = await add({ ...trip, startsOn: '2026-10-05', replyBy: '2026-10-01' });
    expect((await answer(late, 'ama', true)).status).toBe(400);
    expect((await answer(late, 'ama', true, boss)).status).toBe(204); // A late paper form can still be entered.
    expect((await boss.api.post('/activities', { ...trip, replyBy: '2099-03-01' })).status).toBe(400);
  });
  it('stays on record once answered', async () => {
    const a = await add(trip);
    await answer(a, 'ama', false);
    expect((await boss.api.del(`/activities/${a}`)).status).toBe(400);
    expect((await boss.api.post(`/activities/${a}/closed`, { closed: true })).status).toBe(204);
    expect((await answer(a, 'ama', true)).status).toBe(400);
    expect((await one(a)).children[0].status).toBe('NO');
    const b = await add(trip);
    expect((await boss.api.del(`/activities/${b}`)).status).toBe(204);
  });
});

describe('teachers', () => {
  it('run activities for their own classes', async () => {
    expect((await teacher.api.post('/activities', { kind: 'CLUB', name: 'X', classIds: [id.two] })).status).toBe(403);
    expect((await teacher.api.post('/activities', { kind: 'CLUB', name: 'X' })).body.fields.classIds).toMatch(/at least one/);
    const a = await add({ name: 'Reading', classIds: [id.one] }, teacher);
    expect(await one(a, teacher)).toMatchObject({ canEdit: true, leader: { id: teacher.membershipId } });
    expect((await coach.api.get(`/activities/${a}`)).status).toBe(404);
    expect((await driver.api.get('/activities')).status).toBe(403);
  });
  it('see their own students’ answers, and everyone who answered in what they lead', async () => {
    const a = await add({ name: 'Football', leaderId: coach.membershipId });
    await answer(a, 'esi', true, dad);
    const names = async (p: Member) => (await one(a, p)).answers.map((x: { fullName: string }) => x.fullName);
    expect(await names(teacher)).toEqual(['ama', 'kofi']);
    expect(await names(coach)).toEqual(['esi']);
    expect(await names(boss)).toEqual(['ama', 'kofi', 'esi']);
    expect((await answer(a, 'ama', true, teacher)).status).toBe(404); // Not theirs to run.
    expect((await teacher.api.put(`/activities/${a}`, { kind: 'SPORT', name: 'X', classIds: [id.one] })).status).toBe(404);
  });
});
