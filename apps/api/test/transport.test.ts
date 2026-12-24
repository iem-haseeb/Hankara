import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/notices/outbox.service.js';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

const today = new Date().toISOString().slice(0, 10);
let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, officer: Member, driver: Member, otherDriver: Member, mum: Member, dad: Member, teacher: Member;
let ama: string, kofi: string, esi: string, busId: string, routeId: string, stops: string[];
const titles = async (m: Member) => (await m.api.get('/notices')).body.items.map((n: { title: string }) => n.title) as string[];
const tap = (trip: string, child: string, status: string, handedTo?: string, by = driver) => by.api.put(`/transport/trips/${trip}/riders/${child}`, { status, handedTo });
const seat = (studentId: string, stopId: string, more = {}) => officer.api.put('/transport/riders', { studentId, stopId, morning: true, afternoon: true, ...more });
const mine = async (m = mum) => (await m.api.get('/transport/mine')).body[0].bus;

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [officer, driver, otherDriver, mum, dad, teacher] = await Promise.all((['TRANSPORT_OFFICER', 'DRIVER', 'DRIVER', 'PARENT', 'PARENT', 'TEACHER'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    const c = await tx.schoolClass.create({ data: { schoolId, name: 'A', level: 1 } });
    [ama, kofi, esi] = await Promise.all(['Ama', 'Kofi', 'Esi'].map(async (fullName) => (await tx.student.create({ data: { schoolId, admissionNo: fullName, fullName, classId: c.id } })).id)) as [string, string, string];
    await tx.guardianLink.create({ data: { schoolId, studentId: ama, membershipId: mum.membershipId, relationship: 'Mother' } });
    await tx.guardianLink.create({ data: { schoolId, studentId: kofi, membershipId: dad.membershipId, relationship: 'Father' } });
    const g = await tx.contact.create({ data: { schoolId, fullName: 'Grandma Akua', phone: '0244000001' } }), u = await tx.contact.create({ data: { schoolId, fullName: 'Uncle', phone: '0244000002' } });
    await tx.studentContact.createMany({ data: [{ schoolId, studentId: ama, contactId: g.id, relationship: 'Grandmother', mayCollect: true }, { schoolId, studentId: ama, contactId: u.id, relationship: 'Uncle' }] });
  });
});
afterAll(() => w.app.close());

describe('setting up', () => {
  it('needs a bus, a route with stops, and someone with the driver role', async () => {
    busId = (await officer.api.post('/transport/vehicles', { name: 'Bus 1', registration: 'gr 1234-20', seats: 2 })).body.id;
    const stopList = [{ name: 'Madina', gps: 'GM-014-1234', morningAt: '06:30', afternoonAt: '15:40' }, { name: 'Adenta', morningAt: '06:50', afternoonAt: '15:20' }];
    expect((await officer.api.post('/transport/routes', { name: 'North', vehicleId: busId, driverId: teacher.membershipId, stops: stopList })).body.fields).toHaveProperty('driverId');
    routeId = (await officer.api.post('/transport/routes', { name: 'North', vehicleId: busId, driverId: driver.membershipId, stops: stopList })).body.id;
    const setup = (await officer.api.get('/transport/setup')).body;
    expect(setup.vehicles[0].registration).toBe('GR 1234-20');
    stops = setup.routes[0].stops.map((s: { id: string }) => s.id);
  });
  it('gives no more seats than the bus has', async () => {
    expect((await seat(ama, stops[0]!)).status).toBe(204);
    expect((await seat(kofi, stops[1]!)).status).toBe(204);
    expect((await seat(esi, stops[1]!)).body.message).toBe('North has 3 children in the morning and only 2 seats');
    expect((await officer.api.put(`/transport/vehicles/${busId}`, { name: 'Bus 1', registration: 'X', seats: 1 })).status).toBe(400);
    expect((await officer.api.get('/transport/setup')).body.routes[0].riders).toHaveLength(2);
    expect(await titles(mum)).toContain('Ama now goes by bus: North, stop Madina');
  });
  it('keeps a stop that children use', async () => {
    const r = await officer.api.put(`/transport/routes/${routeId}`, { name: 'North', vehicleId: busId, driverId: driver.membershipId, stops: [{ id: stops[0], name: 'Madina', morningAt: '06:30', afternoonAt: '15:40' }] });
    expect(r.body.message).toBe('1 child uses the stop Adenta. Move them to another stop first.');
  });
  it('shows an officer names and classes, not the student record', async () => {
    expect(Object.keys((await officer.api.get('/transport/students')).body[0]).sort()).toEqual(['className', 'fullName', 'id', 'route']);
    expect((await officer.api.get(`/students/${ama}`)).status).toBe(403);
  });
});

describe('the morning', () => {
  let trip: string;
  it('shows a driver the faces on their own route, and no more of the record', async () => {
    await w.db.forSchool(schoolId, (tx) => tx.studentPhoto.createMany({ data: [ama, esi].map((studentId) => ({ schoolId, studentId, contentType: 'image/png', bytes: new Uint8Array([1]) })) }));
    expect((await driver.api.get(`/students/${ama}/photo`)).status).toBe(200);
    expect((await driver.api.get(`/students/${esi}/photo`)).status).toBe(404);
    expect((await otherDriver.api.get(`/students/${ama}/photo`)).status).toBe(404);
    expect((await driver.api.get(`/students/${ama}`)).status).toBe(403);
  });
  it('belongs to its own driver', async () => {
    expect((await otherDriver.api.get('/transport/drive')).body.routes).toEqual([]);
    expect((await otherDriver.api.post(`/transport/routes/${routeId}/trips`, { run: 'MORNING' })).status).toBe(404);
    trip = (await driver.api.post(`/transport/routes/${routeId}/trips`, { run: 'MORNING' })).body.id;
    expect((await driver.api.post(`/transport/routes/${routeId}/trips`, { run: 'MORNING' })).body.id).toBe(trip); // A second tap starts nothing new.
    expect((await otherDriver.api.get(`/transport/trips/${trip}`)).status).toBe(404);
    expect((await tap(trip, ama, 'ABOARD', undefined, otherDriver)).status).toBe(404);
  });
  it('tells each family about their own child only', async () => {
    expect((await tap(trip, ama, 'ABOARD')).status).toBe(204);
    expect((await tap(trip, ama, 'ABOARD')).status).toBe(204);
    expect((await titles(mum)).filter((t) => /^Ama got on the bus at \d\d:\d\d$/.test(t))).toHaveLength(1);
    expect((await titles(dad)).some((t) => t.includes('Ama'))).toBe(false);
    expect((await mine()).today[0]).toMatchObject({ status: 'ABOARD', text: 'On the bus', running: true });
    expect((await mum.api.get('/dashboard')).body.children[0].bus.today[0].status).toBe('ABOARD');
    expect((await mum.api.get(`/transport/students/${kofi}`)).status).toBe(404);
  });
  it('puts a wrong tap right', async () => {
    await tap(trip, kofi, 'MISSED');
    await dad.api.get('/notices'); await dad.api.post('/notices/read', {});
    expect((await tap(trip, kofi, 'WAITING')).status).toBe(204);
    expect((await titles(dad))[0]).toMatch(/^Correction: the last bus notice about Kofi was a mistake/);
    expect((await tap(trip, kofi, 'DELIVERED')).status).toBe(409);
  });
  it('says how late the bus is to those it still concerns', async () => {
    expect((await driver.api.post(`/transport/trips/${trip}/delay`, { minutes: 20, why: 'Traffic at Atomic' })).status).toBe(204);
    expect((await titles(dad))[0]).toBe('The bus North is about 20 minutes late: Traffic at Atomic');
    expect((await mine()).today[0].delay).toEqual({ minutes: 20, why: 'Traffic at Atomic' });
  });
  it('cannot close before every child is accounted for', async () => {
    expect((await driver.api.post(`/transport/trips/${trip}/close`)).body.message).toBe('Not finished yet: Ama, Kofi');
    await tap(trip, kofi, 'MISSED');
    expect((await driver.api.post(`/transport/trips/${trip}/arrived`)).status).toBe(204);
    expect((await titles(mum))[0]).toMatch(/^Ama arrived at school on the bus at/);
    expect((await driver.api.post(`/transport/trips/${trip}/close`)).status).toBe(204);
    expect((await tap(trip, kofi, 'ABOARD')).status).toBe(409);
    expect((await driver.api.post(`/transport/routes/${routeId}/trips`, { run: 'MORNING' })).status).toBe(409);
    expect((await officer.api.get('/transport/day')).body.routes[0].trips[0].counts).toMatchObject({ DELIVERED: 1, MISSED: 1 });
  });
});

describe('the afternoon', () => {
  let trip: string;
  it('leaves out a child whose parent said so', async () => {
    expect((await mum.api.put(`/transport/students/${kofi}/day-off`, { date: today, run: 'AFTERNOON', off: true })).status).toBe(404);
    expect((await dad.api.put(`/transport/students/${kofi}/day-off`, { date: today, run: 'AFTERNOON', off: true })).status).toBe(204);
    expect((await titles(driver))[0]).toBe('Kofi will not take the bus today (going home)');
    trip = (await driver.api.post(`/transport/routes/${routeId}/trips`, { run: 'AFTERNOON' })).body.id;
    const t = (await driver.api.get(`/transport/trips/${trip}`)).body;
    expect(t.rides.map((r: { fullName: string; status: string }) => [r.fullName, r.status])).toEqual([['Kofi', 'MISSED'], ['Ama', 'WAITING']]); // In the order of the way home.
    expect((await dad.api.put(`/transport/students/${kofi}/day-off`, { date: today, run: 'AFTERNOON', off: false })).status).toBe(400);
  });
  it('shows the driver who may collect, while the trip runs', async () => {
    const people = (await driver.api.get(`/transport/trips/${trip}`)).body.people[ama];
    expect(people).toEqual([expect.objectContaining({ fullName: 'Grandma Akua', phone: '0244000001', mayCollect: true })]);
  });
  it('hands a child to someone with a name', async () => {
    await tap(trip, ama, 'ABOARD');
    expect((await driver.api.post(`/transport/trips/${trip}/arrived`)).status).toBe(400);
    expect((await tap(trip, ama, 'DELIVERED')).status).toBe(400);
    expect((await tap(trip, ama, 'DELIVERED', 'Grandma Akua, grandmother')).status).toBe(204);
    expect((await titles(mum))[0]).toMatch(/^Ama was dropped off at Madina at \d\d:\d\d: Grandma Akua, grandmother$/);
  });
  it('warns the office once when nobody closes the trip, also at night, and sends only what is urgent', async () => {
    await w.db.forSchool(schoolId, (tx) => tx.busTrip.update({ where: { id: trip }, data: { startedAt: new Date(Date.now() - 4 * 3_600_000) } }));
    const outbox = w.app.get(OutboxService), night = new Date(`${today}T23:30:00Z`);
    await w.db.forSchool(schoolId, async (tx) => {
      await tx.busTrip.update({ where: { id: trip }, data: { startedAt: new Date(night.getTime() - 4 * 3_600_000) } });
      await tx.notification.createMany({ data: [true, false].map((urgent) => ({ schoolId, membershipId: mum.membershipId, title: urgent ? 'now' : 'later', link: '/', urgent, sendAfter: new Date(Date.now() - 1000) })) });
    });
    await outbox.tick(night); await outbox.tick(night);
    expect((await titles(officer)).filter((t) => t.includes('Nobody has confirmed that the bus is empty'))).toHaveLength(1);
    const left = await w.db.forSchool(schoolId, (tx) => tx.notification.findMany({ where: { membershipId: mum.membershipId, title: { in: ['now', 'later'] } } }));
    expect(left.find((n) => n.title === 'now')!.sendAfter).toBeNull();
    expect(left.find((n) => n.title === 'later')!.sendAfter).not.toBeNull();
    vi.restoreAllMocks();
  });
  it('reports a problem to the office, not to families', async () => {
    expect((await driver.api.post(`/transport/trips/${trip}/problem`, { problem: 'Flat tyre' })).status).toBe(204);
    expect((await titles(officer))[0]).toBe('Problem on North, 0 children on board: Flat tyre');
    expect((await titles(mum)).some((t) => t.includes('Flat tyre'))).toBe(false);
    expect((await driver.api.post(`/transport/trips/${trip}/close`)).status).toBe(204);
    expect((await driver.api.get(`/transport/trips/${trip}`)).body.people[ama]).toEqual([]);
    const log = (await w.db.forSchool(schoolId, (tx) => tx.auditLog.findMany({ where: { action: { startsWith: 'transport.' } } })));
    expect(JSON.stringify(log.map((l) => l.detail))).not.toMatch(/Akua|0244/);
  });
});
