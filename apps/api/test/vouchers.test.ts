import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

const at = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, boss: Member, office: Member, accounts: Member, teacher: Member, categoryId: string;
const titles = async (m: Member) => (await m.api.get('/notices')).body.items.map((n: { title: string }) => n.title) as string[];
const ask = async (o: object = {}, by = office) => by.api.post('/vouchers', { payee: 'ECG', purpose: 'Electricity', categoryId, amount: '450.50', ...o });
const answer = (id: string, approve = true, by = boss) => by.api.put(`/vouchers/${id}/answer`, { approve, decision: approve ? '' : 'Too much' });
const pay = (id: string, o: object = {}, by = accounts) => by.api.put(`/vouchers/${id}/paid`, { paidOn: at(0), method: 'CASH', ...o });
const upload = (m: Member, id: string) => m.api.post(`/vouchers/${id}/files?name=bill.pdf`).set('Content-Type', 'application/octet-stream').send(PDF as unknown as object);
const range = `from=${at(-1)}&to=${at(0)}`;

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [boss, office, accounts, teacher] = await Promise.all((['PROPRIETOR', 'ADMINISTRATOR', 'ACCOUNTS_OFFICER', 'TEACHER'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member];
  await accounts.api.post('/vouchers/categories/usual');
  await accounts.api.post('/vouchers/categories/usual'); // Twice adds nothing.
  categoryId = (await office.api.get('/vouchers/categories')).body.find((c: { name: string }) => c.name === 'Utilities').id;
});
afterAll(() => w.app.close());

describe('kinds of spending', () => {
  it('are kept by those who pay, once each', async () => {
    expect((await office.api.get('/vouchers/categories')).body).toHaveLength(8);
    expect((await office.api.post('/vouchers/categories', { name: 'Security' })).status).toBe(403);
    expect((await accounts.api.post('/vouchers/categories', { name: 'utilities' })).status).toBe(409);
    const { id } = (await accounts.api.post('/vouchers/categories', { name: 'Old' })).body;
    await accounts.api.put(`/vouchers/categories/${id}`, { name: 'Old', isActive: false });
    expect((await ask({ categoryId: id })).body.fields).toHaveProperty('categoryId');
  });
});

describe('a voucher', () => {
  it('is asked for, approved by someone else and then paid', async () => {
    const { id, number } = (await ask()).body;
    expect(number).toBe(1);
    expect((await titles(boss))[0]).toBe('PV-00001 waits for your approval: GH₵ 450.50 to ECG');
    expect((await answer(id, true, accounts)).status).toBe(403);
    expect((await pay(id)).status).toBe(409);
    expect((await office.api.get(`/vouchers/overview?${range}`)).body).toMatchObject({ total: 0, waiting: { count: 1, amount: 45050 } });
    expect((await answer(id)).status).toBe(204);
    expect((await answer(id)).status).toBe(409);
    expect((await titles(office))[0]).toBe('Approved: PV-00001, GH₵ 450.50 to ECG');
    expect((await titles(accounts))[0]).toBe('Ready to pay: PV-00001, GH₵ 450.50 to ECG');
    expect((await office.api.get(`/vouchers/overview?${range}`)).body).toMatchObject({ total: 0, toPay: { count: 1 } });
    expect((await pay(id, {}, office)).status).toBe(403);
    expect((await pay(id, { method: 'MOMO' })).body.fields).toHaveProperty('reference');
    expect((await pay(id, { paidOn: at(1) })).status).toBe(400);
    expect((await pay(id, { paidOn: at(-1) })).body.fields).toHaveProperty('paidOn');
    expect((await pay(id, { method: 'MOMO', reference: 'MM1' })).status).toBe(204);
    expect((await office.api.get(`/vouchers/overview?${range}`)).body).toMatchObject({ total: 45050, count: 1, received: 0, byCategory: [{ name: 'Utilities', amount: 45050 }], byDay: [{ on: at(0), amount: 45050 }] });
    expect((await boss.api.get('/dashboard')).body.spending).toMatchObject({ today: 45050, waiting: { count: 0 }, toPay: { count: 0 } });
    expect((await office.api.get(`/vouchers/${id}`)).body).toMatchObject({ status: 'PAID', requestedBy: office.user.fullName, decidedBy: boss.user.fullName, paidBy: accounts.user.fullName, canCancel: false });
  });
  it('warns when a reference was used before', async () => {
    const { id } = (await ask()).body; await answer(id);
    expect((await pay(id, { method: 'MOMO', reference: 'mm1' })).body).toMatchObject({ code: 'POSSIBLE_DUPLICATE' });
    expect((await pay(id, { method: 'MOMO', reference: 'mm1', confirmDuplicate: true })).status).toBe(204);
  });
  it('is declined only with a reason, and then cannot be paid', async () => {
    const { id } = (await ask()).body;
    expect((await boss.api.put(`/vouchers/${id}/answer`, { approve: false })).body.fields).toHaveProperty('decision');
    expect((await answer(id, false)).status).toBe(204);
    expect((await pay(id)).status).toBe(409);
    expect((await office.api.get(`/vouchers/${id}`)).body).toMatchObject({ status: 'DECLINED', decision: 'Too much' });
  });
  it('can be changed only by whoever asked, until it is answered', async () => {
    const { id } = (await ask()).body, body = { payee: 'GWCL', purpose: 'Water', categoryId, amount: '20' };
    expect((await accounts.api.put(`/vouchers/${id}`, body)).status).toBe(403);
    expect((await office.api.put(`/vouchers/${id}`, body)).status).toBe(204);
    await answer(id);
    expect((await office.api.put(`/vouchers/${id}`, body)).status).toBe(409);
  });
  it('cancelled after paying no longer counts as spent', async () => {
    const before = (await boss.api.get(`/vouchers/overview?${range}`)).body.total;
    const { id } = (await ask({ amount: 100 })).body; await answer(id); await pay(id);
    expect((await boss.api.get(`/vouchers/overview?${range}`)).body.total).toBe(before + 10_000);
    expect((await office.api.post(`/vouchers/${id}/cancel`, { why: 'x' })).status).toBe(403);
    expect((await boss.api.post(`/vouchers/${id}/cancel`, {})).status).toBe(400);
    expect((await boss.api.post(`/vouchers/${id}/cancel`, { why: 'Paid twice' })).status).toBe(204);
    expect((await boss.api.get(`/vouchers/overview?${range}`)).body.total).toBe(before);
    expect((await boss.api.post(`/vouchers/${id}/cancel`, { why: 'x' })).status).toBe(409);
  });
  it('cannot be approved by whoever asked, unless nobody else could', async () => {
    const { id } = (await ask({}, boss)).body;
    expect((await answer(id)).status).toBe(204); // The only Proprietor
    const second = await makeMember(w, schoolId, 'PROPRIETOR'), next = (await ask({}, boss)).body.id;
    expect((await boss.api.get(`/vouchers/${next}`)).body).toMatchObject({ canAnswer: false, needsOther: true });
    expect((await answer(next)).status).toBe(403);
    expect((await answer(next, true, second)).status).toBe(204);
  });
  it('carries the bill, which stays once it is answered', async () => {
    const { id } = (await ask()).body;
    expect((await upload(accounts, id)).status).toBe(400);
    const f = (await upload(office, id)).body;
    for (const [m, status] of [[office, 200], [boss, 200], [accounts, 200], [teacher, 404]] as const) expect((await m.api.get(`/learning/files/${f.id}`)).status).toBe(status);
    expect((await accounts.api.del(`/learning/files/${f.id}`)).status).toBe(400);
    await answer(id);
    expect((await office.api.del(`/learning/files/${f.id}`)).status).toBe(400);
    expect((await upload(accounts, id)).status).toBe(201); // The receipt
  });
  it('numbers ten asked for at once without a gap or a double', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => ask())), n = all.map((r) => r.body.number as number).sort((a, b) => a - b);
    expect(new Set(n).size).toBe(10); expect(n[9]! - n[0]!).toBe(9);
  });
  it('comes on paper and in Excel, and the log says who took the list', async () => {
    const [v] = (await office.api.get('/vouchers')).body;
    const pdf = await office.api.get(`/vouchers/${v.id}/pdf`);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    for (const [format, type] of [['pdf', 'application/pdf'], ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']]) expect((await office.api.get(`/vouchers/report?${range}&format=${format}`)).headers['content-type']).toBe(type);
    expect((await boss.api.get('/school/audit?action=spending.downloaded')).body).toHaveLength(2);
  });
});
