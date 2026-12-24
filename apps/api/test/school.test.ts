import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, makeMember, makeSchool, makeUser, openSession, type World } from './helpers.js';

let w: World;
let boss: Awaited<ReturnType<typeof makeMember>>;
beforeAll(async () => { w = await boot(); boss = await makeMember(w, (await makeSchool(w.db)).id, 'PROPRIETOR'); });
afterAll(() => w.app.close());

describe('school set-up', () => {
  it('saves the profile and records exactly what changed', async () => {
    const { name } = (await boss.api.get('/school')).body;
    expect((await boss.api.put('/school', { name, motto: 'Nurture', email: '' })).body).toMatchObject({ motto: 'Nurture', email: null });
    const [entry] = (await boss.api.get('/school/audit')).body;
    expect(entry).toMatchObject({ action: 'school.updated', actorName: boss.user.fullName, detail: { motto: [null, 'Nurture'] } });
    expect(Object.keys(entry.detail)).toEqual(['motto']);
  });

  it('checks year and term dates', async () => {
    const year = (await boss.api.post('/school/years', { name: '2026/27', startsOn: '2026-09-01', endsOn: '2027-07-31' })).body;
    expect(year.startsOn).toBe('2026-09-01');
    const bad = await boss.api.post('/school/years', { name: 'Backwards', startsOn: '2028-09-01', endsOn: '2028-01-01' });
    expect(bad.body.fields.endsOn).toMatch(/after/);
    expect((await boss.api.post('/school/years', { name: 'Overlap', startsOn: '2027-07-01', endsOn: '2028-07-31' })).status).toBe(400);
    const add = (name: string, startsOn: string, endsOn: string) => boss.api.post(`/school/years/${year.id}/terms`, { name, startsOn, endsOn });
    const t1 = await add('Term 1', '2026-09-07', '2026-12-17');
    expect(t1.status).toBe(201);
    expect((await add('Outside', '2027-07-01', '2027-08-15')).status).toBe(400);
    expect((await add('Overlap', '2026-12-17', '2027-03-01')).status).toBe(400);
    const t2 = await add('Term 2', '2027-01-11', '2027-04-08');
    expect((await boss.api.put(`/school/years/${year.id}`, { name: '2026/27', startsOn: '2026-10-01', endsOn: '2027-07-31' })).status).toBe(400);

    // Concurrent switches still leave exactly one current term.
    const moves = await Promise.all([t1, t2, t1, t2].map((t) => boss.api.post(`/school/terms/${t.body.id}/current`)));
    expect(moves.map((m) => m.status)).toEqual([204, 204, 204, 204]);
    const [saved] = (await boss.api.get('/school/years')).body;
    expect(saved.isCurrent).toBe(true);
    expect(saved.terms.filter((t: { isCurrent: boolean }) => t.isCurrent)).toHaveLength(1);
  });

  it('refuses duplicates and bad input with a clear message', async () => {
    expect((await boss.api.post('/school/classes', { name: 'Robins', level: 0 })).status).toBe(201);
    expect((await boss.api.post('/school/classes', { name: 'Robins', level: 0 })).status).toBe(409);
    expect((await boss.api.post('/school/classes', { name: ' ', level: 0 })).body.fields).toEqual({ name: 'Required' });
    expect((await boss.api.get('/students/not-an-id')).status).toBe(400);
  });
});

describe('opening a school', () => {
  it('creates it and invites its Proprietor', async () => {
    const admin = await makeUser(w.db, { mfa: true, platform: true });
    const { api } = await openSession(w, admin.id);
    const slug = `new-${Date.now()}`;
    const dto = { name: 'New School', slug, proprietorName: 'Pat Owner', proprietorEmail: `${slug}@test.dev` };
    expect((await api.post('/platform/schools', dto)).status).toBe(201);
    expect(w.sent.invite.mock.calls.at(-1)).toEqual([dto.proprietorEmail, 'Pat Owner', expect.objectContaining({ schoolName: 'New School' }), expect.any(String)]);
    expect((await api.post('/platform/schools', dto)).status).toBe(409);
  });
});
