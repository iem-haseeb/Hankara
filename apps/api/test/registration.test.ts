import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, boss: Member, admin: Member, accounts: Member, teacher: Member, parent: Member, stranger: Member;
let one: string, two: string, kofi: string, sister: string, t1: string, t2: string, nextYear: string, thisYear: string;
const today = new Date().toISOString().slice(0, 10);
const mum = { fullName: 'Efua Mum', relationship: 'Mother', phone: '0244123123', isEmergency: true };
const statement = async (id = kofi, as = accounts) => (await as.api.get(`/fees/students/${id}`)).body;
const pay = (o: object = {}, as = accounts, id = kofi) => as.api.post(`/fees/students/${id}/payments`, { termId: t2, amount: '1,500', on: today, method: 'MOMO', reference: 'MM1', ...o });

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [boss, admin, accounts, teacher, parent, stranger] = await Promise.all((['PROPRIETOR', 'ADMINISTRATOR', 'ACCOUNTS_OFFICER', 'TEACHER', 'PARENT', 'PARENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    one = (await tx.schoolClass.create({ data: { schoolId, name: 'One', level: 1 } })).id;
    two = (await tx.schoolClass.create({ data: { schoolId, name: 'Two', level: 2 } })).id;
    const year = (y: number) => tx.academicYear.create({ data: { schoolId, name: `${y}`, isCurrent: y === 2026, startsOn: new Date(`${y}-09-01`), endsOn: new Date(`${y + 1}-07-31`) } });
    const [old, now, next] = [await year(2025), await year(2026), await year(2027)];
    thisYear = now.id; nextYear = next.id;
    t1 = (await tx.term.create({ data: { schoolId, yearId: old.id, name: 'Term 3', startsOn: new Date('2026-04-20'), endsOn: new Date('2026-07-20') } })).id;
    t2 = (await tx.term.create({ data: { schoolId, yearId: now.id, name: 'Term 1', startsOn: new Date('2026-09-07'), endsOn: new Date('2026-12-17'), isCurrent: true } })).id;
    await tx.classTeacher.create({ data: { schoolId, classId: one, membershipId: teacher.membershipId } });
  });
});
afterAll(() => w.app.close());

describe('registering a student', () => {
  it('takes the child, the school details and the parents in one go', async () => {
    const r = await admin.api.post('/students', { fullName: 'Kofi New', dateOfBirth: '2019-03-04', sex: 'MALE', classId: one, address: 'House 1', previousSchool: 'Little Stars', admittedOn: '2026-09-07',
      contacts: [mum, { fullName: 'Yaw Dad', relationship: 'Father', phone: '0200000009', email: 'dad@example.com' }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    kofi = r.body.id;
    const s = (await admin.api.get(`/students/${kofi}`)).body;
    expect(s.office).toMatchObject({ address: 'House 1', previousSchool: 'Little Stars' });
    expect(s.office.contacts.map((c: { fullName: string }) => c.fullName)).toEqual(['Efua Mum', 'Yaw Dad']);
    expect(s.office.history[0]).toMatchObject({ type: 'ADMITTED', year: '2026', to: 'One' });
  });
  it('knows a parent who already has a child here', async () => {
    sister = (await admin.api.post('/students', { fullName: 'Ama New', classId: two, contacts: [mum] })).body.id;
    const s = (await admin.api.get(`/students/${sister}`)).body;
    expect(s.office.siblings.map((x: { fullName: string }) => x.fullName)).toEqual(['Kofi New']);
    expect(await w.db.forSchool(schoolId, (tx) => tx.contact.count())).toBe(2);
  });
  it('saves nothing when a contact is wrong, and points at the field', async () => {
    const r = await admin.api.post('/students', { fullName: 'Half Saved', contacts: [{ ...mum, phone: '12' }] });
    expect(r.status).toBe(400);
    expect(r.body.fields['contacts.0.phone']).toMatch(/024/);
    expect((await admin.api.post('/students', { fullName: 'Half Saved', contacts: [mum, mum] })).status).toBe(409);
    expect(await w.db.forSchool(schoolId, (tx) => tx.student.count({ where: { fullName: 'Half Saved' } }))).toBe(0);
    expect((await admin.api.post('/students', { fullName: 'Half Saved', yearId: one })).body.fields.yearId).toMatch(/school year/);
  });
  it('keeps someone registered for next year out of this year’s classes until the school moves up', async () => {
    const id = (await admin.api.post('/students', { fullName: 'Next Year', classId: one, yearId: nextYear })).body.id;
    const see = async () => (await admin.api.get(`/students/${id}`)).body.class?.name ?? null;
    expect(await see()).toBeNull();
    expect((await admin.api.get(`/students/${id}/years`)).body).toMatchObject([{ name: '2027', upcoming: true, className: 'One' }]);
    const up = () => admin.api.post('/students/promote', { yearId: nextYear, on: today, moves: [{ classId: two, toClassId: null }], stay: [] });
    expect((await up()).body).toMatchObject({ graduated: 1, joined: 1 });
    expect(await see()).toBe('One');
    expect((await up()).body).toMatchObject({ joined: 0 });
  });
});

describe('the year-by-year record', () => {
  beforeAll(() => w.db.forSchool(schoolId, async (tx) => {
    await tx.guardianLink.create({ data: { schoolId, studentId: kofi, membershipId: parent.membershipId, relationship: 'Father' } });
    const card = { className: 'Two', average: 71.5, term: 'Term 3', year: '2025' };
    await tx.reportCard.create({ data: { schoolId, termId: t1, classId: two, studentId: kofi, issued: card, issuedAt: new Date() } });
    for (const [date, code] of [['2026-09-07', 'P'], ['2026-09-08', 'P'], ['2026-09-09', 'A'], ['2026-09-10', 'L']] as const) await tx.register.create({ data: { schoolId, classId: one, termId: t2, date: new Date(date), sentBy: 'T', marks: { create: { studentId: kofi, code } } } });
  }));
  it('shows class, attendance and results of every term', async () => {
    const [now, old] = (await admin.api.get(`/students/${kofi}/years`)).body;
    expect(now).toMatchObject({ name: '2026', current: true, className: 'One', terms: [{ name: 'Term 1', className: 'One', attendance: { here: 3, marked: 4, rate: 75 }, card: null }] });
    expect(old).toMatchObject({ name: '2025', className: 'Two', terms: [{ name: 'Term 3', card: { average: 71.5 } }] });
  });
  it('gives each person only what their role covers', async () => {
    const years = async (who: Member) => (await who.api.get(`/students/${kofi}/years`)).body;
    expect((await years(accounts))[0].terms[0].attendance).toBeNull();
    expect((await years(accounts))[1].terms[0].card).toBeNull();
    expect((await years(parent))[1].terms[0].card.average).toBe(71.5);
    expect((await stranger.api.get(`/students/${kofi}/years`)).status).toBe(404);
    const [card] = (await admin.api.get(`/results/students/${kofi}/cards`)).body; // The office may open approved cards, and no marks.
    expect((await admin.api.get(`/results/cards/${card.id}`)).status).toBe(200);
    expect((await admin.api.get('/results')).status).toBe(403);
    expect((await accounts.api.get(`/results/cards/${card.id}`)).status).toBe(403);
  });
});

describe('the fee account', () => {
  const charge = (o: object, as = accounts) => as.api.post(`/fees/students/${kofi}/charges`, { termId: t2, kind: 'FEES', label: 'Term fees', amount: '2000', on: today, ...o });
  it('works out the example in the school’s requirements', async () => {
    expect((await charge({ kind: 'FEES', label: 'Term 3 fees', amount: '500.00', termId: t1 })).status).toBe(201);
    expect((await charge({})).status).toBe(201);
    expect((await charge({ kind: 'EXTRA', label: 'Books', amount: '100' })).status).toBe(201);
    const r = await pay();
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.receiptNo).toBe(1);
    const s = await statement();
    expect(s.balance).toBe(110_000);
    expect(s.terms).toMatchObject([{ name: 'Term 3', balance: 50_000 }, { name: 'Term 1', before: 50_000, charged: 210_000, paid: 150_000, balance: 110_000 }]);
  });
  it('asks before taking the same payment twice, even when both arrive together', async () => {
    expect((await pay()).body.code).toBe('POSSIBLE_DUPLICATE');
    expect((await pay({ reference: 'mm1', amount: '5' }, accounts, sister)).body.code).toBe('POSSIBLE_DUPLICATE');
    const both = await Promise.all([1, 2, 3].map(() => pay({ amount: '10', reference: 'MM2' })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect((await pay({ amount: '10', reference: 'MM2', confirmDuplicate: true })).body.receiptNo).toBe(3);
  });
  it('checks what is typed', async () => {
    for (const amount of ['0', '-5', '1.234', 'abc', '']) expect((await pay({ amount, reference: 'X' })).body.fields.amount, amount).toBeTruthy();
    expect((await pay({ reference: '' })).body.fields.reference).toMatch(/number/);
    expect((await pay({ on: '2099-01-01' })).body.fields.on).toMatch(/future/);
    expect((await charge({ kind: 'PAYMENT' })).status).toBe(400);
    expect((await pay({ termId: thisYear, reference: 'Y' })).body.fields.termId).toBeTruthy();
  });
  it('leaves discounts and cancelling to those who may, and keeps the cancelled line', async () => {
    expect((await charge({ kind: 'DISCOUNT', label: 'Sibling', amount: '100' })).status).toBe(400);
    expect((await charge({ kind: 'DISCOUNT', label: 'Sibling', amount: '100' }, boss)).status).toBe(201);
    const before = await statement(), line = before.terms[1].entries.find((e: { payment: { receiptNo: number } | null }) => e.payment?.receiptNo === 2);
    expect((await accounts.api.post(`/fees/entries/${line.id}/cancel`, { why: 'Typed twice' })).status).toBe(403);
    expect((await boss.api.post(`/fees/entries/${line.id}/cancel`, { why: 'Typed twice' })).status).toBe(204);
    expect((await boss.api.post(`/fees/entries/${line.id}/cancel`, { why: 'Again' })).status).toBe(409);
    const after = await statement();
    expect(after.balance).toBe(before.balance + 1_000);
    expect(after.terms[1].entries.find((e: { id: string }) => e.id === line.id)).toMatchObject({ cancelled: true, cancelledWhy: 'Typed twice' });
    await expect(w.db.forSchool(schoolId, (tx) => tx.feeEntry.update({ where: { id: line.id }, data: { amount: 1 } }))).rejects.toThrow();
    await expect(w.db.forSchool(schoolId, (tx) => tx.feeEntry.delete({ where: { id: line.id } }))).rejects.toThrow();
  });
  it('shows parents their own child’s account and receipts, and nobody else’s', async () => {
    const s = await statement(kofi, parent), paid = s.terms[1].entries.find((e: { payment: unknown }) => e.payment);
    expect(s.can).toEqual({ record: false, setup: false, approve: false });
    expect(paid.by).toBe('');
    expect((await parent.api.get(`/fees/receipts/${paid.id}`)).body).toMatchObject({ receiptNo: 1, amount: 150_000, student: { fullName: 'Kofi New' } });
    expect((await stranger.api.get(`/fees/students/${kofi}`)).status).toBe(404);
    expect((await stranger.api.get(`/fees/receipts/${paid.id}`)).status).toBe(404);
    expect((await admin.api.get(`/fees/students/${kofi}`)).status).toBe(200);
    expect((await pay({}, parent)).status).toBe(403);
    expect((await parent.api.get('/notices')).body.items.map((n: { title: string }) => n.title)).toContain('GH₵ 1,500.00 received for Kofi New. Receipt R-000001');
  });
});
