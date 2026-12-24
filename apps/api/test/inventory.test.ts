import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

const at = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, boss: Member, office: Member, store: Member, chalk: string, soap: string, supplierId: string, departmentId: string;
const titles = async (m: Member) => (await m.api.get('/notices')).body.items.map((n: { title: string }) => n.title) as string[];
const move = (id: string, kind: string, quantity: number, o: object = {}, by = store) => by.api.post(`/inventory/items/${id}/moves`, { kind, quantity, ...o });
const item = async (id: string) => (await store.api.get(`/inventory/items/${id}`)).body;
const order = (o: object = {}, by = store) => by.api.post('/inventory/orders', { supplierId, lines: [{ itemId: chalk, quantity: 10, price: '12.50' }, { itemId: soap, quantity: 4, price: 5 }], ...o });
const answer = (id: string, approve = true, by = boss) => by.api.put(`/inventory/orders/${id}/answer`, { approve, decision: approve ? '' : 'Not now' });
const receive = (id: string, lines: object[]) => store.api.post(`/inventory/orders/${id}/receive`, { lines });

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [boss, office, store] = await Promise.all((['PROPRIETOR', 'ADMINISTRATOR', 'STOREKEEPER'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member];
  departmentId = (await w.db.forSchool(schoolId, (tx) => tx.department.create({ data: { schoolId, name: 'Science' } }))).id;
  chalk = (await store.api.post('/inventory/items', { name: 'Chalk', kind: 'STATIONERY', unit: 'boxes', lowAt: 5 })).body.id;
  soap = (await store.api.post('/inventory/items', { name: 'Soap', kind: 'CLEANING', unit: 'bars' })).body.id;
  supplierId = (await store.api.post('/inventory/suppliers', { name: 'Melcom', phone: '0244000000' })).body.id;
});
afterAll(() => w.app.close());

describe('stock', () => {
  it('changes only by a move, and never goes below nothing', async () => {
    expect((await move(chalk, 'RECEIVED', 8)).body).toEqual({ left: 8 });
    expect((await move(chalk, 'ISSUED', 9, { departmentId })).body).toMatchObject({ message: 'There are only 8 boxes of Chalk' });
    expect((await move(chalk, 'ISSUED', 1)).body.fields).toHaveProperty('person');
    expect((await move(chalk, 'DAMAGED', 1)).body.fields).toHaveProperty('note');
    expect((await move(chalk, 'ISSUED', 0, { departmentId })).status).toBe(400);
    expect((await move(chalk, 'ISSUED', 2, { departmentId })).body.left).toBe(6);
    expect((await move(chalk, 'RECEIVED', 1, {}, office)).status).toBe(403);
    expect((await item(chalk)).moves).toMatchObject([{ kind: 'ISSUED', change: -2, left: 6, department: 'Science' }, { kind: 'RECEIVED', change: 8, left: 8 }]);
  });
  it('says once that it is running low', async () => {
    await move(chalk, 'ISSUED', 2, { person: 'Mr Mensah' }); await move(chalk, 'ISSUED', 1, { person: 'Mr Mensah' });
    expect(await titles(office)).toEqual(['Running low: Chalk, 4 boxes left']);
    expect((await office.api.get('/dashboard')).body.stock).toMatchObject({ items: 2, low: 1, lowest: [{ name: 'Chalk', quantity: 3 }] });
  });
  it('is put right by a count', async () => {
    expect((await move(chalk, 'COUNTED', 7)).body.left).toBe(7);
    expect((await move(chalk, 'COUNTED', 7)).body.left).toBe(7);
    expect((await item(chalk)).moves.slice(0, 2)).toMatchObject([{ change: 0 }, { change: 4 }]);
  });
  it('gives the last ones to only one of two people', async () => {
    const all = await Promise.all([1, 2, 3].map(() => move(chalk, 'ISSUED', 4, { departmentId })));
    expect(all.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect((await item(chalk)).quantity).toBe(3);
  });
  it('keeps names once, and does not move what is no longer used', async () => {
    expect((await store.api.post('/inventory/items', { name: 'chalk', kind: 'OTHER', unit: 'x' })).status).toBe(409);
    const { id } = (await store.api.post('/inventory/items', { name: 'Old', kind: 'OTHER', unit: 'x' })).body;
    await store.api.put(`/inventory/items/${id}`, { name: 'Old', kind: 'OTHER', unit: 'x', isActive: false });
    expect((await move(id, 'RECEIVED', 1)).status).toBe(400);
  });
  it('always equals the sum of its moves, which nobody can change', async () => {
    const all = await w.db.forSchool(schoolId, (tx) => tx.stockItem.findMany({ include: { moves: true } }));
    for (const i of all) expect(i.moves.reduce((n, m) => n + m.change, 0)).toBe(i.quantity);
    await expect(w.db.forSchool(schoolId, (tx) => tx.stockMove.deleteMany())).rejects.toThrow(/permission denied/);
  });
  it('comes on paper and in Excel', async () => {
    expect((await office.api.get('/inventory/items?format=pdf')).headers['content-type']).toBe('application/pdf');
    for (const path of ['/inventory/items?format=xlsx', `/inventory/moves?from=${at(-1)}&to=${at(0)}&format=xlsx`, `/inventory/orders/report?from=${at(-1)}&to=${at(0)}`]) expect((await office.api.get(path)).headers['content-type']).toMatch(/spreadsheetml/);
    expect((await office.api.get(`/inventory/moves?from=${at(0)}&to=${at(0)}&itemId=${chalk}`)).body.length).toBeGreaterThan(5);
  });
});

describe('an order', () => {
  it('is approved, then taken in as it comes', async () => {
    const { id, number } = (await order()).body, before = (await item(chalk)).quantity;
    expect(number).toBe(1);
    expect((await titles(boss))[0]).toBe('PO-00001 waits for your approval: GH₵ 145.00 from Melcom');
    expect((await receive(id, [{ itemId: chalk, quantity: 1 }])).status).toBe(409);
    expect((await answer(id, true, store)).status).toBe(403);
    expect((await answer(id)).status).toBe(204);
    expect((await titles(store))[0]).toBe('Approved: PO-00001 from Melcom');
    expect((await receive(id, [{ itemId: chalk, quantity: 11 }])).status).toBe(400);
    expect((await receive(id, [{ itemId: chalk, quantity: 6 }, { itemId: soap, quantity: 0 }])).body).toEqual({ all: false });
    expect(await item(chalk)).toMatchObject({ quantity: before + 6, coming: [{ number: 1, quantity: 4 }] });
    expect((await receive(id, [{ itemId: chalk, quantity: 4 }, { itemId: soap, quantity: 4 }])).body).toEqual({ all: true });
    expect((await store.api.get(`/inventory/orders/${id}`)).body).toMatchObject({ status: 'RECEIVED', total: 14_500, canReceive: false });
    expect((await item(soap)).quantity).toBe(4);
    expect((await store.api.get(`/inventory/orders/${id}/pdf`)).headers['content-type']).toBe('application/pdf');
  });
  it('is not saved with nothing, the same item twice, or an unknown supplier', async () => {
    expect((await order({ lines: [] })).status).toBe(400);
    expect((await order({ lines: [{ itemId: chalk, quantity: 1, price: 1 }, { itemId: chalk, quantity: 1, price: 1 }] })).status).toBe(400);
    expect((await order({ supplierId: chalk })).body.fields).toHaveProperty('supplierId');
  });
  it('can be declined, or cancelled with what came staying in stock', async () => {
    const no = (await order()).body.id;
    expect((await answer(no, false)).status).toBe(204);
    expect((await receive(no, [{ itemId: chalk, quantity: 1 }])).status).toBe(409);
    const { id } = (await order()).body; await answer(id); await receive(id, [{ itemId: soap, quantity: 1 }]);
    const had = (await item(soap)).quantity;
    expect((await store.api.post(`/inventory/orders/${id}/cancel`, { why: 'x' })).status).toBe(403);
    expect((await boss.api.post(`/inventory/orders/${id}/cancel`, { why: 'Too slow' })).status).toBe(204);
    expect((await item(soap)).quantity).toBe(had);
    expect((await item(chalk)).coming).toEqual([]);
  });
});
