import { brandTheme, contrast } from '@hankra/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { boot, client, makeMember, makeSchool, makeUser, openSession, type World } from './helpers.js';

let w: World;
let schoolId: string, slug: string;
let boss: Awaited<ReturnType<typeof makeMember>>;
beforeAll(async () => { w = await boot(); });
beforeEach(async () => { ({ id: schoolId, slug } = await makeSchool(w.db)); boss = await makeMember(w, schoolId, 'PROPRIETOR'); });
afterAll(() => w.app.close());

const look = { appName: 'Sunrise', primaryColor: '#1f3a8a', accentColor: '#f59e0b' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

describe('white labelling', () => {
  it('shows a school’s look on its sign-in page, and nothing private', async () => {
    expect((await boss.api.put('/school/branding', { ...look, loginMessage: 'Hi' })).status).toBe(204);
    const { body } = await client(w.app).get(`/branding?school=${slug}`);
    expect(body).toMatchObject({ appName: 'Sunrise', loginMessage: 'Hi', primaryColor: '#1f3a8a' });
    expect(Object.keys(body).sort()).toEqual(['accentColor', 'appName', 'iconUrl', 'loginMessage', 'logoUrl', 'primaryColor', 'schoolName', 'showPoweredBy', 'slug', 'supportEmail', 'supportPhone', 'tagline']);
    expect((await client(w.app).get('/branding?school=nobody')).body.appName).toBe('Hankra');
    expect((await client(w.app).get(`/branding/manifest?school=${slug}`)).body.name).toBe('Sunrise');
    expect((await boss.api.put('/school/branding', { ...look, primaryColor: 'red;}' })).status).toBe(400);
  });
  const upload = (body: Buffer, type = 'image/png') => boss.api.put('/school/branding/assets/LOGO').set('Content-Type', type).send(body);
  it('takes real images only, whatever the browser calls them', async () => {
    expect((await upload(Buffer.from('<svg onload="alert(1)"/>'))).status).toBe(400);
    expect((await upload(Buffer.from('<svg/>'), 'image/svg+xml')).status).toBe(400);
    expect((await upload(Buffer.concat([PNG, Buffer.alloc(600_000)]))).status).toBe(413);
    expect((await upload(PNG)).status).toBe(204);
    const { logoUrl } = (await client(w.app).get(`/branding?school=${slug}`)).body;
    const image = await request(w.app.getHttpServer()).get(logoUrl);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(image.body, PNG)).toBe(0);
    await boss.api.del('/school/branding/assets/LOGO');
    expect((await request(w.app.getHttpServer()).get(logoUrl)).status).toBe(404);
  });
  it('lets only the platform set a domain, then trusts that domain and uses it in emails', async () => {
    const domain = `portal-${slug}.edu.gh`;
    const send = () => request(w.app.getHttpServer()).post('/api/auth/login').set('Origin', `https://${domain}`).send({ email: 'x@test.dev', password: 'x' });
    expect((await send()).status).toBe(403);
    await boss.api.put('/school/branding', { ...look, customDomain: domain });
    expect((await send()).status).toBe(403);
    const admin = await openSession(w, (await makeUser(w.db, { mfa: true, platform: true })).id);
    expect((await admin.api.put(`/platform/schools/${schoolId}`, { customDomain: 'not a domain', showPoweredBy: true })).status).toBe(400);
    expect((await admin.api.put(`/platform/schools/${schoolId}`, { customDomain: domain, showPoweredBy: false })).status).toBe(204);
    expect((await send()).status).toBe(401);
    expect((await client(w.app).get(`/branding?host=${domain}`)).body).toMatchObject({ slug, showPoweredBy: false });
    await boss.api.post('/users', { email: `d-${slug}@test.dev`, fullName: 'D', roles: ['TEACHER'] });
    expect(w.sent.invite.mock.calls.at(-1)![2]).toMatchObject({ appName: 'Sunrise', baseUrl: `https://${domain}` });
  });
  it('keeps text readable for any pair of colours', () => {
    const colours = ['#000000', '#ffffff', '#ffff00', '#808080', '#1e4a38', '#ff0000', '#0000ff', '#e2a93b', '#777777', '#00ffcc'];
    for (const primaryColor of colours) for (const accentColor of colours) for (const dark of [false, true]) {
      const t = brandTheme({ primaryColor, accentColor }, dark);
      const pairs: [string, string][] = [[t.ink, t.page], [t.soft, t.page], [t.soft, t.surface], [t['on-brand'], t.brand], [t['on-brand'], t['brand-strong']], [t['brand-ink'], t.page], [t['brand-ink'], t.surface], [t['accent-on-brand'], t.brand], [t.danger, t.page], [t.danger, t.surface]];
      for (const [a, b] of pairs) expect(contrast(a, b), `${primaryColor} ${accentColor} dark=${dark}: ${a} on ${b}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.mark, t.surface)).toBeGreaterThanOrEqual(3);
    }
  });
});

