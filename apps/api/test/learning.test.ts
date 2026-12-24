import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, boss: Member, head: Member, admin: Member, main: Member, maths: Member, outsider: Member, parent: Member, second: Member;
const id: Record<string, string> = {};
const PDF = Buffer.from('%PDF-1.4 test');
const zip = (files: Record<string, string>) => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));
const DOCX = zip({ '[Content_Types].xml': 'x', 'word/document.xml': 'x' });
const upload = (p: Member, path: string, body: Buffer, name = 'work.pdf') => (p.api.post(`${path}?name=${encodeURIComponent(name)}`) as request.Test).set('Content-Type', 'application/octet-stream').send(body);
const homework = { kind: 'HOMEWORK', title: 'Sums', body: 'Page 4', dueOn: '2099-01-10', maxMark: 10, published: true };
const add = async (o: object = {}, course = 'maths', by = maths) => { const r = await by.api.post(`/learning/courses/${id[course]}/items`, { ...homework, ...o }); expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body.id as string; };
const row = async (item: string, child = 'ama', by = maths) => (await by.api.get(`/learning/items/${item}`)).body.students.find((s: { id: string }) => s.id === id[child]);
const mark = (item: string, rows: object[], by = maths) => by.api.put(`/learning/items/${item}/marks`, { rows: rows.map((r) => ({ mark: null, ...r })) });

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [boss, head, admin, main, maths, outsider, parent, second] = await Promise.all((['PROPRIETOR', 'HEADTEACHER', 'ADMINISTRATOR', 'TEACHER', 'TEACHER', 'TEACHER', 'PARENT', 'PARENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member, Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    for (const [i, n] of ['one', 'two'].entries()) id[n] = (await tx.schoolClass.create({ data: { schoolId, name: n, level: i } })).id;
    for (const n of ['Maths', 'English', 'Art']) id[`s${n}`] = (await tx.subject.create({ data: { schoolId, name: n } })).id;
    for (const [n, c] of [['ama', 'one'], ['kofi', 'one'], ['esi', 'two']] as const) id[n] = (await tx.student.create({ data: { schoolId, admissionNo: n, fullName: n, classId: id[c] } })).id;
    for (const [i, y] of ['2026', '2027'].entries()) {
      id[`y${y}`] = (await tx.academicYear.create({ data: { schoolId, name: y, isCurrent: i === 0, startsOn: new Date(`${y}-09-01`), endsOn: new Date(`${+y + 1}-07-31`) } })).id;
      id[`t${y}`] = (await tx.term.create({ data: { schoolId, yearId: id[`y${y}`]!, name: 'T1', startsOn: new Date(`${y}-09-01`), endsOn: new Date(`${y}-12-01`) } })).id;
    }
    await tx.guardianLink.createMany({ data: [{ schoolId, studentId: id.ama!, membershipId: parent.membershipId, relationship: 'Mother' }, { schoolId, studentId: id.kofi!, membershipId: second.membershipId, relationship: 'Father' }] });
  });
});
afterAll(() => w.app.close());

describe('who teaches what', () => {
  it('is set on the class page, by those who manage classes', async () => {
    const body = { teacherIds: [main.membershipId], courses: [{ subjectId: id.sMaths, teacherId: maths.membershipId }, { subjectId: id.sEnglish }, { subjectId: id.sArt }] };
    expect((await main.api.put(`/classes/${id.one}/teaching`, body)).status).toBe(403);
    expect((await admin.api.put(`/classes/${id.one}/teaching`, { ...body, teacherIds: [parent.membershipId] })).status).toBe(400);
    expect((await admin.api.put(`/classes/${id.one}/teaching`, { ...body, courses: [body.courses[1], body.courses[1]] })).status).toBe(400);
    expect((await head.api.put(`/classes/${id.one}/teaching`, body)).status).toBe(204);
    const c = (await main.api.get(`/classes/${id.one}`)).body;
    expect(c.courses.map((k: { subject: string }) => k.subject)).toEqual(['Art', 'English', 'Maths']);
    for (const k of c.courses) id[k.subject.toLowerCase()] = k.id;
    expect((await boss.api.get('/school/audit?action=class.teaching_changed')).body[0].detail.subjects[0]).toBe(`Maths (${maths.user.fullName})`);
  });
  it('gives a subject teacher the students of that class, and only their own subject', async () => {
    expect((await maths.api.get('/students')).body.map((s: { fullName: string }) => s.fullName)).toEqual(['ama', 'kofi']);
    expect((await maths.api.get('/learning/courses')).body.map((c: { subject: string }) => c.subject)).toEqual(['Maths']);
    expect((await main.api.get('/learning/courses')).body).toHaveLength(3);
    expect((await head.api.get('/learning/courses')).body).toHaveLength(3);
    expect((await outsider.api.get('/learning/courses')).body).toEqual([]);
    for (const path of [`/learning/courses/${id.english}`, `/learning/courses/${id.english}/marks`]) expect((await maths.api.get(path)).status).toBe(404);
    expect((await maths.api.post(`/learning/courses/${id.english}/items`, homework)).status).toBe(404);
  });
  it('shows a class to parents without the other children', async () => {
    const c = (await parent.api.get(`/classes/${id.one}`)).body;
    expect(c).toMatchObject({ wholeClass: false, students: [{ fullName: 'ama' }], teachers: [{ fullName: main.user.fullName }] });
    expect(c.courses.every((k: { canOpen: boolean }) => !k.canOpen)).toBe(true);
    expect((await parent.api.get(`/classes/${id.two}`)).status).toBe(404);
    const list = (await parent.api.get('/classes')).body;
    expect(list.map((x: { name: string; students: null }) => [x.name, x.students])).toEqual([['one', null]]);
    expect((await outsider.api.get(`/classes/${id.one}`)).body).toMatchObject({ wholeClass: false, students: [] });
  });
});

describe('lessons and homework', () => {
  it('need a current term', async () => {
    expect((await maths.api.post(`/learning/courses/${id.maths}/items`, homework)).body.message).toMatch(/no current term/);
    await admin.api.post(`/school/terms/${id.t2026}/current`);
    await add({ kind: 'LESSON', title: 'Counting', dueOn: '' });
    expect((await maths.api.post(`/learning/courses/${id.maths}/items`, { ...homework, dueOn: '' })).body.fields.dueOn).toMatch(/due/);
  });
  it('are hidden from families until published, and from other classes always', async () => {
    const draft = await add({ published: false });
    const file = (await upload(maths, `/learning/items/${draft}/files`, PDF)).body.id;
    expect((await parent.api.get(`/learning/items/${draft}`)).status).toBe(404);
    expect((await parent.api.get(`/learning/files/${file}`)).status).toBe(404);
    expect((await maths.api.put(`/learning/items/${draft}`, homework)).status).toBe(204);
    expect((await parent.api.get(`/learning/items/${draft}`)).status).toBe(200);
    expect((await parent.api.get(`/learning/files/${file}`)).status).toBe(200);
    for (const p of [outsider]) for (const path of [`/learning/items/${draft}`, `/learning/files/${file}`]) expect((await p.api.get(path)).status).toBe(404);
    for (const p of [head, boss]) for (const path of [`/learning/items/${draft}`, `/learning/files/${file}`]) expect((await p.api.get(path)).status).toBe(200);
    expect((await head.api.get(`/learning/items/${draft}`)).body).toMatchObject({ canEdit: false, students: [{ fullName: 'ama' }, { fullName: 'kofi' }] });
    expect((await head.api.put(`/learning/items/${draft}`, homework)).status).toBe(403);
    expect((await main.api.put(`/learning/items/${draft}`, homework)).status).toBe(204); // The class teacher helps out in every subject.
  });
  it('note when a family has opened them', async () => {
    const item = await add();
    expect((await row(item)).seen).toBe(false);
    const mine = (await parent.api.get(`/learning/items/${item}`)).body;
    expect(mine.students).toBeNull();
    expect(mine.children.map((c: { fullName: string }) => c.fullName)).toEqual(['ama']);
    expect((await row(item)).seen).toBe(true);
    expect((await row(item, 'kofi')).seen).toBe(false);
    expect((await maths.api.get(`/learning/courses/${id.maths}`)).body.items.find((i: { id: string }) => i.id === item).seen).toBe(1);
  });
});

describe('handing in and marking', () => {
  it('goes from the family to the teacher and back', async () => {
    const item = await add();
    const mine = `/learning/items/${item}/work/${id.ama}`;
    expect((await parent.api.put(mine, { text: '' })).body.fields.text).toMatch(/Nothing/);
    const file = (await upload(parent, `${mine}/files`, PDF, '../../Ama’s "sums".exe')).body;
    expect(file).toMatchObject({ name: 'Ama’s sums.pdf', size: PDF.length });
    // Prepared, but not handed in: the teacher sees nothing yet.
    expect(await row(item)).toMatchObject({ files: [], submittedAt: null });
    expect((await maths.api.get(`/learning/files/${file.id}`)).status).toBe(404);
    expect((await parent.api.put(mine, { text: 'All done' })).status).toBe(204);
    expect(await row(item)).toMatchObject({ text: 'All done', submittedBy: parent.user.fullName, files: [{ id: file.id }] });
    const got = await maths.api.get(`/learning/files/${file.id}`);
    expect([got.headers['content-type'], got.headers['x-content-type-options'], got.headers['content-disposition']]).toEqual(['application/pdf', 'nosniff', expect.stringMatching(/^attachment; filename="Amas sums.pdf"; filename\*=UTF-8''/)]);
    for (const p of [second, outsider]) expect((await p.api.get(`/learning/files/${file.id}`)).status).toBe(404);
    expect((await maths.api.get('/dashboard')).body.toMark).toBe(1);

    expect((await mark(item, [{ studentId: id.ama, mark: 11 }])).body.message).toMatch(/highest mark is 10/);
    expect((await mark(item, [{ studentId: id.ama, mark: 8.5, feedback: 'Well done' }, { studentId: id.kofi, mark: 6 }])).status).toBe(204);
    expect((await parent.api.get(`/learning/students/${id.ama}`)).body.items.find((i: { id: string }) => i.id === item)).toMatchObject({ mark: 8.5, feedback: 'Well done' });
    expect((await parent.api.get(`/learning/items/${item}`)).body.children).toHaveLength(1);
    expect((await maths.api.get('/dashboard')).body.toMark).toBe(0);
    // Marked work is closed for the family.
    for (const r of [await parent.api.put(mine, { text: 'Changed' }), await parent.api.del(`/learning/files/${file.id}`), await upload(parent, `${mine}/files`, PDF)]) expect(r.status).toBe(400);
  });
  it('lets nobody hand in for someone else’s child', async () => {
    const item = await add();
    expect((await parent.api.put(`/learning/items/${item}/work/${id.kofi}`, { text: 'x' })).status).toBe(404);
    expect((await parent.api.put(`/learning/items/${item}/work/${id.esi}`, { text: 'x' })).status).toBe(404);
    expect((await parent.api.get(`/learning/students/${id.kofi}`)).status).toBe(404);
    expect((await mark(item, [{ studentId: id.esi, mark: 1 }])).status).toBe(400);
    expect((await mark(item, [{ studentId: id.ama, mark: 1 }], outsider)).status).toBe(404);
  });
  it('records changed marks, and lets a mistake be taken back', async () => {
    const item = await add();
    await mark(item, [{ studentId: id.ama, mark: 4 }]);
    await mark(item, [{ studentId: id.ama, mark: 7 }]);
    expect((await boss.api.get('/school/audit?action=learning.marked')).body[0].detail.changed).toEqual(['ama: 4 → 7']);
    expect((await maths.api.put(`/learning/items/${item}`, { ...homework, maxMark: 5 })).body.fields.maxMark).toMatch(/already has 7/);
    expect((await maths.api.put(`/learning/items/${item}`, { ...homework, published: false })).status).toBe(400);
    expect((await maths.api.del(`/learning/items/${item}`)).status).toBe(400);
    await mark(item, [{ studentId: id.ama }]);
    expect(await w.db.forSchool(schoolId, (tx) => tx.submission.count({ where: { itemId: item } }))).toBe(0);
    await upload(maths, `/learning/items/${item}/files`, PDF);
    await parent.api.get(`/learning/items/${item}`);
    expect((await maths.api.del(`/learning/items/${item}`)).status).toBe(204);
    expect((await maths.api.get(`/learning/items/${item}`)).status).toBe(404);
  });
  it('takes work back when its only file is removed', async () => {
    const item = await add();
    const mine = `/learning/items/${item}/work/${id.ama}`;
    const file = (await upload(parent, `${mine}/files`, PDF)).body.id;
    await parent.api.put(mine, {});
    expect((await row(item)).submittedAt).not.toBeNull();
    expect((await maths.api.del(`/learning/files/${file}`)).status).toBe(404); // Not the teacher's to remove.
    expect((await parent.api.del(`/learning/files/${file}`)).status).toBe(204);
    expect((await row(item)).submittedAt).toBeNull();
  });
  it('fills the mark book', async () => {
    const book = (await head.api.get(`/learning/courses/${id.maths}/marks`)).body;
    expect(book.students.map((s: { fullName: string }) => s.fullName)).toEqual(['ama', 'kofi']);
    expect(book.students[0].marks).toHaveLength(book.items.length);
    expect(book.students[0].marks).toContain(8.5);
  });
});

describe('files', () => {
  it('are what they say they are', async () => {
    const item = await add();
    const path = `/learning/items/${item}/files`;
    const macros = zip({ '[Content_Types].xml': 'x', 'word/document.xml': 'x', 'word/vbaProject.bin': 'x' });
    for (const bad of [Buffer.from('<html><script>'), Buffer.from('MZ program'), zip({ 'a.txt': 'x' }), macros, Buffer.alloc(0)]) expect((await upload(maths, path, bad, 'fine.pdf')).status).toBe(400);
    expect((await upload(maths, path, Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]))).status).toBe(413);
    expect((await upload(maths, path, DOCX, 'Worksheet.docx')).body).toMatchObject({ name: 'Worksheet.docx', contentType: expect.stringContaining('wordprocessingml') });
    for (let i = 0; i < 5; i++) expect((await upload(maths, path, PDF)).status).toBe(201);
    expect((await upload(maths, path, PDF)).body.message).toMatch(/Up to 6/);
  });
});

describe('over time', () => {
  it('protects a subject that has work, and frees one that has none', async () => {
    const teaching = (subjects: string[]) => admin.api.put(`/classes/${id.one}/teaching`, { teacherIds: [main.membershipId], courses: subjects.map((s) => ({ subjectId: id[s], teacherId: s === 'sMaths' ? maths.membershipId : null })) });
    expect((await teaching(['sEnglish'])).body.message).toMatch(/Maths already has lessons/);
    expect((await teaching(['sMaths', 'sEnglish'])).status).toBe(204);
  });
  it('lets a teacher finish work of a child who changed class, whose family still sees it', async () => {
    const item = await add();
    await second.api.put(`/learning/items/${item}/work/${id.kofi}`, { text: 'Before moving' });
    await admin.api.post(`/students/${id.kofi}/class`, { classId: id.two, on: '2026-09-02' });
    expect(await row(item, 'kofi')).toMatchObject({ moved: true, text: 'Before moving' });
    expect((await mark(item, [{ studentId: id.kofi, mark: 9 }])).status).toBe(204);
    expect((await second.api.get(`/learning/students/${id.kofi}`)).body.items.some((i: { id: string; mark: number }) => i.id === item && i.mark === 9)).toBe(true);
    expect((await second.api.get(`/learning/items/${await add()}`)).status).toBe(404);
  });
  it('starts each year with an empty page', async () => {
    await admin.api.post(`/school/terms/${id.t2027}/current`);
    expect((await maths.api.get(`/learning/courses/${id.maths}`)).body.items).toEqual([]);
    expect((await parent.api.get(`/learning/students/${id.ama}`)).body.items).toEqual([]);
  });
  it('ends when the Teacher role does', async () => {
    await boss.api.put(`/users/${maths.membershipId}/roles`, { roles: ['STOREKEEPER'] });
    await boss.api.put(`/users/${maths.membershipId}/roles`, { roles: ['TEACHER'] });
    expect((await maths.api.get('/learning/courses')).body).toEqual([]);
    expect((await maths.api.get('/students')).body).toEqual([]);
  });
});
