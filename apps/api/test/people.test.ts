import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { boot, makeMember, makeSchool, type World } from './helpers.js';

let w: World;
type Member = Awaited<ReturnType<typeof makeMember>>;
let schoolId: string, boss: Member, hr: Member, head: Member, admin: Member, accounts: Member, teacher: Member, other: Member, driver: Member, parent: Member, stranger: Member;
let classId: string, childId: string;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const personal = { altPhone: '0244123456', address: 'Secret Street 1', ghanaPostGps: 'GD-1', dateOfBirth: '1990-04-05', sex: 'FEMALE', emergencyName: 'Kin Person', emergencyRelationship: 'Sister', emergencyPhone: '0201112222', about: 'I love reading.' };
const get = async (as: Member, of: Member | 'me') => as.api.get(`/people/${of === 'me' ? 'me' : of.membershipId}`);
const log = async (action: string) => (await boss.api.get(`/school/audit?action=${action}`)).body[0];

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  [boss, hr, head, admin, accounts, teacher, other, driver, parent, stranger] = await Promise.all((['PROPRIETOR', 'HR_OFFICER', 'HEADTEACHER', 'ADMINISTRATOR', 'ACCOUNTS_OFFICER', 'TEACHER', 'TEACHER', 'DRIVER', 'PARENT', 'PARENT'] as const).map((r) => makeMember(w, schoolId, r))) as [Member, Member, Member, Member, Member, Member, Member, Member, Member, Member];
  await w.db.forSchool(schoolId, async (tx) => {
    classId = (await tx.schoolClass.create({ data: { schoolId, name: 'One', level: 1 } })).id;
    childId = (await tx.student.create({ data: { schoolId, admissionNo: '1', fullName: 'Child', classId } })).id;
    await tx.classTeacher.create({ data: { schoolId, classId, membershipId: teacher.membershipId } });
    await tx.guardianLink.create({ data: { schoolId, studentId: childId, membershipId: parent.membershipId, relationship: 'Mother' } });
  });
});
afterAll(() => w.app.close());

describe('a personal profile', () => {
  it('is filled in by its owner, whatever their role', async () => {
    for (const p of [teacher, driver, parent, boss]) {
      expect((await p.api.put('/people/me/profile', personal)).status).toBe(204);
      expect((await get(p, 'me')).body).toMatchObject({ isSelf: true, about: 'I love reading.', personal: { ...personal, altPhone: '+233244123456', emergencyPhone: '+233201112222' }, canEdit: { personal: true } });
    }
    expect((await log('person.details_changed')).detail.parts).toContain('address');
    expect(JSON.stringify((await boss.api.get('/school/audit?action=person.details_changed')).body)).not.toContain('Secret Street');
  });
  it('refuses impossible details', async () => {
    const r = await driver.api.put('/people/me/profile', { dateOfBirth: '2099-01-01', emergencyName: 'X' });
    expect(r.status).toBe(400);
    expect(Object.keys(r.body.fields)).toContain('dateOfBirth');
    expect((await driver.api.put('/people/me/profile', { emergencyName: 'X' })).body.fields.emergencyPhone).toMatch(/phone/);
    expect((await driver.api.get('/people/nonsense')).status).toBe(400);
  });
  it('shows home details only to those who look after staff', async () => {
    for (const p of [boss, hr, head]) expect((await get(p, teacher)).body.personal.address).toBe('Secret Street 1');
    for (const p of [admin, accounts, other, driver]) {
      const r = await get(p, teacher);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ personal: null, staff: null, about: 'I love reading.' });
      expect(JSON.stringify(r.body)).not.toMatch(/Secret|1990|Kin Person/);
    }
    // The office works with accounts, so it sees how to reach people. Colleagues do not.
    expect((await get(admin, teacher)).body.contact.email).toBe(teacher.user.email);
    expect((await get(other, teacher)).body.contact).toBeNull();
  });
  it('shows parents only the people who teach their children', async () => {
    const r = await get(parent, teacher);
    expect(r.body).toMatchObject({ fullName: teacher.user.fullName, classes: [{ name: 'One' }], contact: null, personal: null, staff: null });
    for (const p of [other, driver, boss, stranger]) expect((await get(parent, p)).status).toBe(404);
    expect((await get(stranger, teacher)).status).toBe(404);
  });
  it('keeps parents’ details with the office, and lists their children there', async () => {
    expect((await get(admin, parent)).body).toMatchObject({ personal: { address: 'Secret Street 1' }, children: { list: [{ fullName: 'Child', relationship: 'Mother' }] }, canEdit: { personal: true, staff: false }, staff: null });
    expect((await get(teacher, parent)).status).toBe(404);
    const seenByHr = (await get(hr, parent)).body;
    expect(seenByHr).toMatchObject({ personal: null, children: null });
  });
  it('points out a phone number that differs from the one the school would call', async () => {
    await admin.api.post(`/students/${childId}/contacts`, { fullName: parent.user.fullName, relationship: 'Mother', phone: '0209999999', email: parent.user.email });
    expect((await get(admin, parent)).body.children.otherPhone).toBe('+233209999999');
    await parent.api.put('/people/me/profile', { ...personal, altPhone: '0209999999' });
    expect((await get(admin, parent)).body.children.otherPhone).toBeNull();
  });
  it('can be changed for someone else only by those who may', async () => {
    expect((await hr.api.put(`/people/${driver.membershipId}/profile`, personal)).status).toBe(204);
    for (const p of [head, admin, other]) expect((await p.api.put(`/people/${driver.membershipId}/profile`, personal)).status).toBe(403);
    expect((await admin.api.put(`/people/${parent.membershipId}/profile`, personal)).status).toBe(204);
    expect((await parent.api.put(`/people/${teacher.membershipId}/profile`, personal)).status).toBe(403);
  });
});

describe('a staff record', () => {
  it('is kept by HR, readable but not changeable by its owner', async () => {
    const departmentId = (await boss.api.post('/school/departments', { name: 'Teaching' })).body.id;
    expect((await hr.api.put(`/people/${teacher.membershipId}/staff`, { jobTitle: 'Class teacher', staffNo: 'S-1', departmentId, startedOn: '2024-09-01', ntcNumber: 'PT/1' })).status).toBe(204);
    expect((await get(teacher, 'me')).body).toMatchObject({ jobTitle: 'Class teacher', staff: { staffNo: 'S-1', department: 'Teaching', startedOn: '2024-09-01', ntcNumber: 'PT/1' }, canEdit: { staff: false } });
    for (const p of [teacher, head, admin]) expect((await p.api.put(`/people/${teacher.membershipId}/staff`, { jobTitle: 'Boss' })).status).toBe(403);
    expect((await log('staff.updated')).detail).toMatchObject({ jobTitle: [null, 'Class teacher'], department: [null, 'Teaching'] });
    expect((await get(parent, teacher)).body.jobTitle).toBe('Class teacher');
  });
  it('refuses a staff number in use, and a record for a parent', async () => {
    const r = await hr.api.put(`/people/${driver.membershipId}/staff`, { staffNo: 's-1' });
    expect(r.status).toBe(409);
    expect(r.body.fields.staffNo).toBe(`Used by ${teacher.user.fullName}`);
    expect((await boss.api.put(`/people/${parent.membershipId}/staff`, { jobTitle: 'X' })).status).toBe(403);
  });
  it('leaves fields of other roles alone', async () => {
    await hr.api.put(`/people/${driver.membershipId}/staff`, { licenceNumber: 'L-1', licenceExpiresOn: '2020-01-01', ntcNumber: 'NOT-FOR-DRIVERS' });
    expect((await get(hr, driver)).body.staff).toMatchObject({ licenceNumber: 'L-1', ntcNumber: null });
  });
  it('warns those who can act before a licence runs out', async () => {
    const soon = async (p: Member) => (await p.api.get('/dashboard')).body.expiring;
    expect(await soon(hr)).toEqual([{ id: driver.membershipId, fullName: driver.user.fullName, what: 'Driver’s licence', on: '2020-01-01' }]);
    expect(await soon(admin)).toBeUndefined();
  });
});

describe('a photo', () => {
  const send = (p: Member, who: string, body: Buffer) => (p.api.put(`/people/${who}/photo`) as request.Test).set('Content-Type', 'image/png').send(body);
  it('is set by its owner or HR, checked, and seen only by those who may see the person', async () => {
    expect((await send(teacher, 'me', Buffer.from('<svg onload=alert(1)>'))).status).toBe(400);
    expect((await send(teacher, 'me', PNG)).status).toBe(204);
    expect((await send(other, teacher.membershipId, PNG)).status).toBe(403);
    expect((await send(hr, driver.membershipId, PNG)).status).toBe(204);
    const shown = await parent.api.get(`/people/${teacher.membershipId}/photo`);
    expect([shown.status, shown.headers['content-type'], shown.headers['cache-control']]).toEqual([200, 'image/png', 'private, no-cache']);
    expect((await stranger.api.get(`/people/${teacher.membershipId}/photo`)).status).toBe(404);
    expect((await boss.api.get('/users')).body.find((u: { id: string }) => u.id === teacher.membershipId)).toMatchObject({ jobTitle: 'Class teacher', photoId: expect.any(String) });
    expect((await teacher.api.del('/people/me/photo')).status).toBe(204);
    expect((await teacher.api.get('/people/me/photo')).status).toBe(404);
  });
});

it('checks the main phone number like every other one', async () => {
  expect((await driver.api.put('/auth/profile', { fullName: 'Driver', phone: '12' })).body.fields.phone).toMatch(/phone number/);
  expect((await driver.api.put('/auth/profile', { fullName: 'Driver', phone: '024 412 3456' })).status).toBe(204);
  expect((await get(driver, 'me')).body.contact.phone).toBe('+233244123456');
});
