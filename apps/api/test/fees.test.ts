import { ageing, DEFAULT_REMINDERS, discountOn, isPushService, isQuiet, reminderDue, type Debt } from '@hankra/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/notices/outbox.service.js';
import { PushService } from '../src/notices/push.service.js';
import { boot, makeMember, makeSchool, openSession, type World } from './helpers.js';

type Member = Awaited<ReturnType<typeof makeMember>>;
type Row = Record<string, any>;
const DAY = 86_400_000, real = new Date().toISOString().slice(0, 10), at = (h: number, m = 0) => new Date(Date.parse(real) + h * 3_600_000 + m * 60_000);
const plus = (n: number) => new Date(Date.parse(real) + n * DAY).toISOString().slice(0, 10);
let w: World, schoolId: string, boss: Member, admin: Member, accounts: Member, mum: Member, staffDad: Member, other: Member;
let termA: string, termB: string, one: string, two: string;
const kid = {} as Record<'ama' | 'kofi' | 'esi' | 'yaw' | 'abena', string>;
const mail = { notice: null as unknown as ReturnType<typeof vi.spyOn> };

beforeAll(async () => {
  // Ten in the morning, whatever the time is where the tests run: at night the school sends nothing.
  vi.useFakeTimers({ toFake: ['Date'], now: at(10) });
  w = await boot();
  const { MailService } = await import('../src/mail/mail.service.js');
  mail.notice = vi.spyOn(w.app.get(MailService), 'notice').mockResolvedValue(true);
  schoolId = (await makeSchool(w.db)).id;
  [boss, admin, accounts, mum, staffDad, other] = [await makeMember(w, schoolId, 'PROPRIETOR'), await makeMember(w, schoolId, 'ADMINISTRATOR'), await makeMember(w, schoolId, 'ACCOUNTS_OFFICER'), await makeMember(w, schoolId, 'PARENT'), await makeMember(w, schoolId, 'TEACHER', 'PARENT'), await makeMember(w, schoolId, 'PARENT')];
  await w.db.forSchool(schoolId, async (tx) => {
    const y = await tx.academicYear.create({ data: { schoolId, name: 'Y', isCurrent: true, startsOn: new Date(plus(-120)), endsOn: new Date(plus(200)) } });
    termA = (await tx.term.create({ data: { schoolId, yearId: y.id, name: 'Term A', startsOn: new Date(plus(-100)), endsOn: new Date(plus(-10)) } })).id;
    termB = (await tx.term.create({ data: { schoolId, yearId: y.id, name: 'Term B', isCurrent: true, startsOn: new Date(plus(-5)), endsOn: new Date(plus(90)) } })).id;
    one = (await tx.schoolClass.create({ data: { schoolId, name: 'One', level: 1 } })).id;
    two = (await tx.schoolClass.create({ data: { schoolId, name: 'Two', level: 2 } })).id;
    const add = async (name: string, no: string, classId: string, born: string) => (await tx.student.create({ data: { schoolId, admissionNo: no, fullName: name, classId, dateOfBirth: new Date(born) } })).id;
    kid.kofi = await add('Kofi', '1', two, '2015-01-01'); kid.ama = await add('Ama', '2', one, '2018-01-01'); kid.esi = await add('Esi', '3', one, '2017-01-01'); kid.yaw = await add('Yaw', '4', one, '2017-01-01'); kid.abena = await add('Abena', '5', one, '2020-01-01');
    const link = (studentId: string, m: Member, relationship = 'Mother') => tx.guardianLink.create({ data: { schoolId, studentId, membershipId: m.membershipId, relationship } });
    await link(kid.kofi, mum); await link(kid.ama, mum); await link(kid.esi, staffDad, 'Father'); await link(kid.yaw, other, 'Uncle');
    // Abena is Ama's sister through a shared contact, not an account. A shared driver makes nobody a relative.
    const parent = await tx.contact.create({ data: { schoolId, fullName: 'Efua', phone: '+233244000001', email: 'efua@test.dev' } }), driver = await tx.contact.create({ data: { schoolId, fullName: 'Kwame', phone: '+233244000002' } });
    await tx.studentContact.createMany({ data: [{ schoolId, studentId: kid.ama, contactId: parent.id, relationship: 'Mother' }, { schoolId, studentId: kid.abena, contactId: parent.id, relationship: 'Mother' }, { schoolId, studentId: kid.yaw, contactId: driver.id, relationship: 'Driver' }, { schoolId, studentId: kid.abena, contactId: driver.id, relationship: 'Driver', position: 1 }] });
  });
});
afterAll(async () => { await w.app.close(); vi.useRealTimers(); });

const setClass = (id: string, fees: Row[], as = admin, termId = termB) => as.api.put(`/fees/classes/${id}`, { termId, fees });
const classOf = async (id: string) => (await admin.api.get(`/fees/classes?termId=${termB}`)).body.classes.find((c: Row) => c.id === id);
const plan = async (...ids: string[]): Promise<Row[]> => (await accounts.api.get(`/fees/bill?termId=${termB}&classIds=${ids.join(',')}`)).body;
const bill = (rows: Row[], as = accounts, total = rows.reduce((n, r) => n + r.total, 0)) => as.api.post('/fees/bill', { termId: termB, studentIds: rows.map((r) => r.id), total });
const account = async (id: string, as = accounts) => (await as.api.get(`/fees/students/${id}`)).body;
const pdf = (r: { body: unknown; headers: Row }) => { expect(r.headers['content-type']).toBe('application/pdf'); expect((r.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-'); return r.body as Buffer; };

describe('the rules', () => {
  const debt = (o: Partial<Debt>): Debt => ({ termId: 'a', kind: 'FEES', amount: 1000, on: '2026-09-01', dueOn: '2026-09-10', ...o });
  it('puts payments against the oldest debt, and a discount against its own term', () => {
    const rows = [debt({}), debt({ termId: 'b', amount: 2000, on: '2026-12-20', dueOn: '2027-01-20' }), debt({ termId: 'b', kind: 'DISCOUNT', amount: 500, on: '2026-12-20', dueOn: '2027-01-20' }), debt({ kind: 'PAYMENT', amount: 400, on: '2026-10-01' })];
    expect(ageing(rows, '2026-12-24')).toMatchObject({ owed: 2100, late: 600, older: 600, notDue: 1500, since: '2026-09-10', next: { on: '2027-01-20', amount: 1500 } });
    expect(ageing(rows, '2026-09-10')).toMatchObject({ late: 0 }); // The due day itself is not late.
    expect(ageing(rows, '2026-10-10')).toMatchObject({ d30: 600 });
    expect(ageing([debt({}), debt({ kind: 'PAYMENT', amount: 1500 })], '2026-12-24')).toMatchObject({ owed: -500, late: 0, since: null });
    expect(ageing([debt({ kind: 'PREVIOUS', on: '2026-09-01', dueOn: '2027-01-20' })], '2026-09-05')).toMatchObject({ late: 1000 });
  });
  it('knows when to remind, and when to stop', () => {
    const r = { ...DEFAULT_REMINDERS, beforeDays: 7, afterDays: 3, everyDays: 14, atMost: 2 }, late = ageing([debt({})], '2026-09-20');
    expect(reminderDue(late, r, '2026-09-12')).toBeNull();
    expect(reminderDue(late, r, '2026-09-13')?.key).toBe('after:2026-09-10:0');
    expect(reminderDue(late, r, '2026-09-27')?.key).toBe('after:2026-09-10:1');
    expect(reminderDue(late, r, '2026-10-11')).toBeNull();
    const soon = ageing([debt({})], '2026-09-03');
    expect(reminderDue(soon, r, '2026-09-02')).toBeNull();
    expect(reminderDue(soon, r, '2026-09-03')?.kind).toBe('BEFORE');
    expect(reminderDue(soon, { ...r, leastOwed: 5000 }, '2026-09-03')).toBeNull();
  });
  it('keeps quiet from nine at night to six in the morning, and takes no more off than the fees', () => {
    expect([20, 21, 23, 0, 5, 6].map((h) => isQuiet(at(h)))).toEqual([false, true, true, true, true, false]);
    expect(discountOn({ percent: 15, amount: null }, 1001)).toBe(150);
    expect(discountOn({ percent: null, amount: 5000 }, 1001)).toBe(1001);
  });
});

describe('class fees and discounts', () => {
  it('lets the Administrator set them, and the Accounts Officer only use them', async () => {
    const lines = [{ kind: 'FEES', label: 'Tuition', amount: '2,000' }, { kind: 'EXTRA', label: 'Books', amount: '100' }];
    expect((await setClass(one, lines, accounts)).status).toBe(403);
    expect((await setClass(one, lines)).status).toBe(204);
    expect((await setClass(one, [...lines, { kind: 'EXTRA', label: 'tuition', amount: '5' }])).status).toBe(400);
    expect((await admin.api.put(`/fees/terms/${termB}/due`, { dueOn: plus(5) })).status).toBe(204);
    expect((await accounts.api.post('/fees/discounts', { name: 'X', kind: 'CHOSEN', how: 'PERCENT', percent: 10, isActive: true })).status).toBe(403);
    for (const [name, o] of Object.entries({ 'Second child': { kind: 'SIBLING', fromChild: 2, how: 'PERCENT', percent: 5 }, 'Third child': { kind: 'SIBLING', fromChild: 3, how: 'PERCENT', percent: 10 }, 'Staff child': { kind: 'STAFF', how: 'PERCENT', percent: 50 }, Scholarship: { kind: 'CHOSEN', how: 'AMOUNT', amount: '5000' } }))
      expect((await admin.api.post('/fees/discounts', { name, isActive: true, ...o })).status, name).toBe(201);
    expect((await admin.api.post('/fees/discounts', { name: 'Nothing', kind: 'STAFF', how: 'PERCENT', isActive: true })).status).toBe(400);
    expect((await admin.api.post('/fees/discounts', { name: 'Too much', kind: 'STAFF', how: 'PERCENT', percent: 101, isActive: true })).status).toBe(400);
  });
  it('copies fees to other classes, but never over what is there', async () => {
    const r = await admin.api.post('/fees/classes/copy', { fromTermId: termB, fromClassId: one, termId: termB, classIds: [one, two] });
    expect(r.body).toEqual({ done: ['Two'], kept: [] });
    expect((await admin.api.post('/fees/classes/copy', { fromTermId: termB, fromClassId: one, termId: termB, classIds: [two] })).body).toEqual({ done: [], kept: ['Two'] });
    expect((await classOf(two)).fees).toMatchObject([{ label: 'Tuition', amount: 200_000, billed: 0 }, { label: 'Books', amount: 10_000 }]);
  });
  it('works out who gets which discount', async () => {
    const rules = (await admin.api.get('/fees/discounts')).body, chosen = rules.find((r: Row) => r.name === 'Scholarship'), staff = rules.find((r: Row) => r.name === 'Staff child');
    expect((await admin.api.post(`/fees/discounts/${chosen.id}/students`, { studentId: kid.yaw })).status).toBe(204);
    expect((await admin.api.post(`/fees/discounts/${chosen.id}/students`, { studentId: kid.yaw })).status).toBe(409);
    expect((await admin.api.post(`/fees/discounts/${staff.id}/students`, { studentId: kid.yaw })).status).toBe(400);
    const rows = await plan(one, two), off = (id: string) => rows.find((r) => r.id === id)!.discounts.map((d: Row) => [d.label, d.amount]);
    expect(off(kid.kofi)).toEqual([]); // The eldest pays in full.
    expect(off(kid.ama)).toEqual([['Second child', 10_000]]);
    expect(off(kid.abena)).toEqual([['Third child', 20_000]]);
    expect(off(kid.esi)).toEqual([['Staff child', 100_000]]);
    expect(off(kid.yaw)).toEqual([['Scholarship', 200_000]]); // Capped at the school fees: books are still paid.
    expect(rows.find((r) => r.id === kid.yaw)!.total).toBe(10_000);
  });
  it('gives only the largest discount, unless the school adds them up', async () => {
    const chosen = (await admin.api.get('/fees/discounts')).body.find((r: Row) => r.name === 'Scholarship');
    await admin.api.post(`/fees/discounts/${chosen.id}/students`, { studentId: kid.esi });
    const esi = async () => (await plan(one)).find((r) => r.id === kid.esi)!.discounts.map((d: Row) => d.amount);
    expect(await esi()).toEqual([200_000]);
    await admin.api.put(`/fees/discounts/${chosen.id}`, { name: 'Scholarship', kind: 'CHOSEN', how: 'AMOUNT', amount: '300', isActive: true });
    await admin.api.put('/fees/settings', { payHow: 'MoMo 024 000 0000', combineDiscounts: true });
    expect((await esi()).sort()).toEqual([100_000, 30_000]);
    await admin.api.put('/fees/settings', { payHow: 'MoMo 024 000 0000', combineDiscounts: false });
    expect(await esi()).toEqual([100_000]);
    expect((await admin.api.del(`/fees/discounts/${chosen.id}/students/${kid.esi}`)).status).toBe(204);
  });
});

describe('billing', () => {
  it('sends nothing if the amounts are not the ones that were shown', async () => {
    const rows = await plan(one);
    expect((await bill(rows, accounts, 5)).body.code).toBe('CHANGED');
    expect((await account(kid.ama)).balance).toBe(0);
  });
  it('bills everyone once, however often the button is pressed', async () => {
    const rows = await plan(one);
    const all = await Promise.all([1, 2, 3].map(() => bill(rows)));
    expect(all.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    const ama = await account(kid.ama);
    expect(ama).toMatchObject({ balance: 200_000, ages: { owed: 200_000, late: 0, next: { on: plus(5) } } });
    expect(ama.terms.at(-1).entries.map((e: Row) => [e.kind, e.amount])).toEqual([['FEES', 200_000], ['EXTRA', 10_000], ['DISCOUNT', 10_000]]);
    expect(await plan(one)).toEqual([]);
    expect((await mum.api.get('/notices')).body.items[0].title).toMatch(/^Term B bill for Ama: GH₵ 2,000.00, due on /);
  });
  it('refuses to change a billed line, and lets a new one be billed on its own', async () => {
    const { fees } = await classOf(one), [tuition, books] = fees;
    expect((await setClass(one, [{ ...tuition, amount: '1' }, books].map(({ id, kind, label, amount }) => ({ id, kind, label, amount: String(typeof amount === 'number' ? amount / 100 : amount) })))).status).toBe(409);
    const same = fees.map((f: Row) => ({ id: f.id, kind: f.kind, label: f.label, amount: String(f.amount / 100) }));
    expect((await setClass(one, [same[0]])).status).toBe(409);
    expect((await setClass(one, [...same, { kind: 'EXTRA', label: 'Trip', amount: '50' }])).status).toBe(204);
    const rows = await plan(one);
    expect(rows.map((r) => [r.lines.length, r.total, r.discounts.length])).toEqual(Array(4).fill([1, 5_000, 0]));
    expect((await bill(rows)).body).toEqual({ students: 4, total: 20_000 });
  });
  it('warns about a student who changed class or was charged by hand', async () => {
    await w.db.forSchool(schoolId, (tx) => tx.student.update({ where: { id: kid.yaw }, data: { classId: two } }));
    await accounts.api.post(`/fees/students/${kid.kofi}/charges`, { termId: termB, kind: 'FEES', label: 'Typed', amount: '10', on: real });
    const rows = await plan(two);
    expect(rows.find((r) => r.id === kid.yaw)!.check).toMatch(/billed in One/);
    expect(rows.find((r) => r.id === kid.kofi)!.check).toMatch(/GH₵ 10.00 .* by hand/);
    await w.db.forSchool(schoolId, (tx) => tx.student.update({ where: { id: kid.yaw }, data: { classId: one } }));
  });
  it('takes a bill back, keeps the payments, and can bill again', async () => {
    const paid = await accounts.api.post(`/fees/students/${kid.ama}/payments`, { termId: termB, amount: '500', on: real, method: 'CASH' });
    expect(paid.status).toBe(201);
    expect((await accounts.api.post(`/fees/classes/${one}/take-back`, { termId: termB, why: 'Wrong price' })).status).toBe(403);
    expect((await admin.api.post(`/fees/classes/${one}/take-back`, { termId: termB, why: 'Wrong price' })).body).toEqual({ students: 4 });
    expect((await account(kid.ama)).balance).toBe(-50_000);
    const { fees } = await classOf(one);
    expect(fees.map((f: Row) => [f.label, f.billed])).toEqual([['Tuition', 0], ['Books', 0], ['Trip', 0]]);
    await setClass(one, [{ id: fees[0].id, kind: 'FEES', label: 'Tuition', amount: '1000' }]);
    const rows = await plan(one);
    expect(rows.every((r) => !r.check)).toBe(true);
    expect((await bill(rows, admin)).status).toBe(200);
    expect((await account(kid.ama)).balance).toBe(100_000 - 5_000 - 50_000);
  });
  it('adds one charge to many, leaving out those who have it', async () => {
    const send = (ids: string[]) => accounts.api.post('/fees/charges', { studentIds: ids, termId: termB, kind: 'PENALTY', label: 'Late payment', amount: '20' });
    expect((await send([kid.ama])).body).toEqual({ added: 1, already: 0 });
    expect((await Promise.all([send([kid.ama, kid.esi]), send([kid.ama, kid.esi])])).reduce((n, r) => n + r.body.added, 0)).toBe(1);
  });
  it('leaves cancelling a payment to the Proprietor, and charges to the Administrator', async () => {
    const lines = (await account(kid.ama)).terms.at(-1).entries, find = (k: string) => lines.find((e: Row) => e.kind === k && !e.cancelled).id;
    expect((await admin.api.post(`/fees/entries/${find('PAYMENT')}/cancel`, { why: 'x' })).status).toBe(403);
    expect((await accounts.api.post(`/fees/entries/${find('PENALTY')}/cancel`, { why: 'x' })).status).toBe(403);
    expect((await admin.api.post(`/fees/entries/${find('PENALTY')}/cancel`, { why: 'Paid in time' })).status).toBe(204);
  });
});

describe('what is owed, and paper', () => {
  beforeAll(async () => { await accounts.api.post(`/fees/students/${kid.kofi}/charges`, { termId: termA, kind: 'FEES', label: 'Old fees', amount: '300', on: real }); await w.db.forSchool(schoolId, (tx) => tx.feeEntry.create({ data: { schoolId, studentId: kid.kofi, termId: termA, kind: 'EXTRA', label: 'Old books', amount: 7_000, on: new Date(plus(-90)), recordedBy: 'T' } })); });
  it('lists the oldest debts first and adds up', async () => {
    const rows = (await accounts.api.get('/fees/arrears')).body;
    expect(rows[0]).toMatchObject({ fullName: 'Kofi', ages: { late: 7_000, d90: 7_000, since: plus(-90) } });
    expect(rows.find((r: Row) => r.fullName === 'Ama')).toMatchObject({ lastPaid: real, contact: { fullName: 'Efua' } });
    expect((await accounts.api.get('/fees/arrears?late=true')).body).toHaveLength(1);
    expect((await accounts.api.get(`/fees/arrears?classId=${one}`)).body).toHaveLength(4);
    const o = (await accounts.api.get(`/fees/overview?from=${real}&to=${real}`)).body;
    expect(o).toMatchObject({ collected: 50_000, payments: 1, late: 7_000, owed: rows.reduce((n: number, r: Row) => n + r.ages.owed, 0), students: rows.length });
    expect(o.byClass.map((c: Row) => c.name)).toEqual(['One', 'Two']);
  });
  it('makes PDFs on every kind of paper, and Excel files', async () => {
    const id = (await accounts.api.get(`/fees/payments?from=${real}&to=${real}`)).body[0].id;
    for (const size of ['A4', 'A5', 'ROLL']) pdf(await accounts.api.get(`/fees/receipts/${id}/pdf?size=${size}`));
    const roll = pdf(await accounts.api.get(`/fees/receipts/${id}/pdf?size=ROLL&show=true`));
    expect(roll.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
    const shown = await accounts.api.get(`/fees/receipts/${id}/pdf?show=true`);
    expect(shown.headers['content-disposition']).toMatch(/^inline/);
    expect((await accounts.api.get(`/fees/receipts/${id}/pdf`)).headers['content-disposition']).toMatch(/^attachment/);
    pdf(await mum.api.get(`/fees/students/${kid.ama}/pdf`)); pdf(await accounts.api.get(`/fees/classes/${one}/pdf`));
    for (const what of ['arrears?paper=landscape&', `payments?from=${real}&to=${real}&`]) { pdf(await accounts.api.get(`/fees/${what}format=pdf`)); expect((await accounts.api.get(`/fees/${what}format=xlsx`)).headers['content-type']).toMatch(/spreadsheet/); }
  });
  it('shows parents their own children only', async () => {
    expect((await mum.api.get('/fees/mine')).body).toMatchObject({ payHow: 'MoMo 024 000 0000', children: [{ fullName: 'Ama' }, { fullName: 'Kofi' }] });
    expect((await other.api.get(`/fees/students/${kid.ama}/pdf`)).status).toBe(404);
    const id = (await accounts.api.get(`/fees/payments?from=${real}&to=${real}`)).body[0].id;
    expect((await other.api.get(`/fees/receipts/${id}/pdf`)).status).toBe(404);
  });
  it('emails a statement only to people on the record, and never at night', async () => {
    const people = (await accounts.api.get(`/fees/students/${kid.ama}/people`)).body, efua = people.find((p: Row) => p.fullName === 'Efua');
    expect(people).toHaveLength(2);
    // A driver on the record is nobody to send money matters to.
    expect((await accounts.api.get(`/fees/students/${kid.yaw}/people`)).body.map((p: Row) => p.relationship)).not.toContain('Driver');
    expect((await accounts.api.get('/fees/arrears')).body.find((r: Row) => r.id === kid.yaw)?.contact ?? null).toBeNull();
    mail.notice.mockClear();
    expect((await accounts.api.post(`/fees/students/${kid.ama}/send`, { to: [efua.id] })).body).toEqual({ done: ['Efua'], failed: [] });
    expect(mail.notice.mock.calls[0]).toMatchObject(['efua@test.dev', {}, { file: { name: 'fee-statement-2.pdf' } }]);
    expect((await accounts.api.post(`/fees/students/${kid.kofi}/send`, { to: [efua.id] })).status).toBe(400);
    vi.setSystemTime(at(22));
    const night = await openSession(w, accounts.user.id, schoolId);
    expect((await night.api.post(`/fees/students/${kid.ama}/send`, { to: [efua.id] })).body.message).toMatch(/21:00/);
    vi.setSystemTime(at(10));
  });
});

describe('reminders and notices on a phone', () => {
  const endpoint = (n: string) => `https://fcm.googleapis.com/fcm/send/${n}`, keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
  const tick = (now = at(10, 1)) => w.app.get(OutboxService).tick(now);
  const on = (m: { api: Member['api'] }, n: string, o = {}) => m.api.post('/push', { endpoint: endpoint(n), keys, hideDetails: false, ...o });
  const devices = () => w.db.identity.pushDevice.findMany({ orderBy: { endpoint: 'asc' } }).then((d) => d.filter((x) => x.p256dh === keys.p256dh).map((x) => x.endpoint.split('/').at(-1)));
  let push: ReturnType<typeof vi.spyOn>;
  beforeAll(async () => { await tick(); push = vi.spyOn(w.app.get(PushService), 'send').mockResolvedValue('sent'); mail.notice.mockClear(); });

  it('talks only to the push services of browser makers', async () => {
    for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://evil.test/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.test/x', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x']) expect(isPushService(bad), bad).toBe(false);
    expect((await mum.api.post('/push', { endpoint: 'https://10.0.0.1/x', keys, hideDetails: false })).status).toBe(400);
    expect((await on(mum, 'mum')).status).toBe(204);
  });
  it('sends one message about all children, to the phone and by email, once', async () => {
    const send = () => accounts.api.post('/fees/remind', { studentIds: [kid.ama, kid.kofi, kid.abena] });
    expect((await send()).body).toEqual({ sent: 2, already: 0, nobody: 1 });
    expect((await send()).body).toEqual({ sent: 0, already: 2, nobody: 1 });
    await tick(at(23)); expect(push).not.toHaveBeenCalled(); // Quiet hours.
    await tick(); await tick();
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0]).toMatchObject([{ endpoint: endpoint('mum') }, { body: expect.stringMatching(/^School fees for your 2 children: GH₵/), link: '/fees' }]);
    expect(mail.notice).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mail.notice.mock.calls[0])).toMatch(/How to pay: MoMo/);
  });
  it('tries again after a failure, and forgets a browser that is gone', async () => {
    push.mockClear().mockResolvedValueOnce('failed').mockResolvedValue('gone');
    await accounts.api.post(`/fees/students/${kid.ama}/payments`, { termId: termB, amount: '1', on: real, method: 'CASH' });
    await tick(); await tick(at(10, 2)); expect(push).toHaveBeenCalledTimes(1);
    await tick(at(10, 30)); expect(push).toHaveBeenCalledTimes(2);
    await tick(at(11)); expect(push).toHaveBeenCalledTimes(2);
    expect(await devices()).toEqual([]);
    push.mockResolvedValue('sent');
  });
  it('reminds by itself once a day at the chosen hour, and respects those who want no email', async () => {
    const rules = { isOn: true, beforeDays: 7, afterDays: 3, everyDays: 14, atMost: 4, email: true, leastOwed: '', sendAt: '10:00' };
    expect((await accounts.api.put('/fees/reminder-rules', rules)).status).toBe(403);
    expect((await admin.api.put('/fees/reminder-rules', { ...rules, sendAt: '22:00' })).status).toBe(400);
    expect((await admin.api.put('/fees/reminder-rules', rules)).status).toBe(204);
    await staffDad.api.put('/notices/settings', { feeEmails: false });
    await on(other, 'other', { hideDetails: true });
    push.mockClear(); mail.notice.mockClear();
    await tick(at(9, 59)); expect((await accounts.api.get('/fees/reminders')).body).toHaveLength(2);
    await Promise.all([tick(), tick()]); await tick(at(10, 20));
    const log = (await accounts.api.get('/fees/reminders')).body;
    // Esi and Yaw. Ama and Kofi were reminded by hand today, and nobody can be reached for Abena.
    expect(log.filter((r: Row) => !r.sentBy).map((r: Row) => r.student.fullName).sort()).toEqual(['Esi', 'Yaw']);
    expect(push).toHaveBeenCalledTimes(1);
    expect(mail.notice.mock.calls.map((c: unknown[]) => c[0])).toEqual([other.user.email]);
  });
  it('stops at sign-out, at a new password and at deactivation, but not when a session just runs out', async () => {
    const again = await openSession(w, mum.user.id, schoolId);
    await on(again, 'second'); await on(mum, 'first');
    expect(await devices()).toEqual(['first', 'other', 'second']);
    await again.api.post('/auth/logout');
    expect(await devices()).toEqual(['first', 'other']);
    // The same browser, now used by somebody else, no longer gets the first person's notices.
    await on(other, 'first');
    expect((await w.db.identity.pushDevice.findUniqueOrThrow({ where: { endpoint: endpoint('first') } })).userId).toBe(other.user.id);
    const idle = await openSession(w, accounts.user.id, schoolId);
    await on(idle, 'staff');
    await w.db.identity.session.updateMany({ where: { userId: accounts.user.id }, data: { lastSeenAt: new Date(Date.now() - DAY) } });
    expect((await idle.api.get('/notices')).body.code).toBe('SESSION_IDLE');
    expect(await devices()).toContain('staff');
    push.mockClear();
    await w.db.forSchool(schoolId, (tx) => tx.membership.update({ where: { id: other.membershipId }, data: { status: 'DEACTIVATED' } }));
    await w.db.forSchool(schoolId, (tx) => tx.notification.create({ data: { schoolId, membershipId: other.membershipId, title: 'Secret', link: '/', sendAfter: at(10) } }));
    await tick(at(10, 40)); expect(push).not.toHaveBeenCalled();
  });
  it('hides the words on request', async () => {
    push.mockRestore();
    expect((await boss.api.get('/push')).body).toEqual({ key: null }); // No keys in the test settings.
    expect((await boss.api.post('/push/off', { endpoint: endpoint('other') })).status).toBe(204);
    expect(await devices()).toContain('other'); // Only your own.
  });
});

describe('another school', () => {
  it('cannot reach any of it', async () => {
    const far = await makeMember(w, (await makeSchool(w.db)).id, 'PROPRIETOR'), rule = (await admin.api.get('/fees/discounts')).body[0].id;
    const id = (await admin.api.get(`/fees/payments?from=${real}&to=${real}`)).body[0].id;
    const calls = [far.api.put(`/fees/classes/${one}`, { termId: termB, fees: [] }), far.api.put(`/fees/terms/${termB}/due`, { dueOn: null }), far.api.post(`/fees/classes/${one}/take-back`, { termId: termB, why: 'x' }), far.api.put(`/fees/discounts/${rule}`, { name: 'X', kind: 'STAFF', how: 'PERCENT', percent: 5, isActive: true }),
      far.api.del(`/fees/discounts/${rule}/students/${kid.yaw}`), far.api.get(`/fees/receipts/${id}/pdf`), far.api.get(`/fees/students/${kid.ama}/pdf`), far.api.get(`/fees/classes/${one}/pdf`), far.api.get(`/fees/students/${kid.ama}/people`), far.api.post(`/fees/students/${kid.ama}/send`, { to: [kid.ama] }), far.api.post(`/fees/receipts/${id}/send`, { to: [kid.ama] })];
    for (const [i, r] of (await Promise.all(calls)).entries()) expect(r.status, String(i)).toBe(404);
    expect((await far.api.get(`/fees/bill?termId=${termB}&classIds=${one}`)).body).toEqual([]);
    expect((await far.api.get('/fees/arrears')).body).toEqual([]);
    expect((await far.api.post('/fees/remind', { studentIds: [kid.ama] })).body).toEqual({ sent: 0, already: 0, nobody: 0 });
    expect((await far.api.post('/fees/charges', { studentIds: [kid.ama], termId: termB, kind: 'EXTRA', label: 'x', amount: '1' })).status).toBe(400);
  });
});
