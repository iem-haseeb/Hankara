import { RequestMethod } from '@nestjs/common';
import { grantableRoles, ROLE_PERMISSIONS, ROLES, type Permission, type Role } from '@hankra/shared';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ACCESS } from '../src/common/access.js';
import { boot, client, makeMember, makeSchool, makeUser, openSession, type World } from './helpers.js';

let w: World;
let schoolId: string;
type Member = Awaited<ReturnType<typeof makeMember>>;
const as = {} as Record<Role, Member>;
const ids = { mine: '', other: '', classA: '', classB: '' };

beforeAll(async () => {
  w = await boot();
  schoolId = (await makeSchool(w.db)).id;
  for (const r of ROLES) as[r] = await makeMember(w, schoolId, r);
  await w.db.forSchool(schoolId, async (tx) => {
    ids.classA = (await tx.schoolClass.create({ data: { schoolId, name: 'A', level: 1 } })).id;
    ids.classB = (await tx.schoolClass.create({ data: { schoolId, name: 'B', level: 2 } })).id;
    ids.mine = (await tx.student.create({ data: { schoolId, admissionNo: '1', fullName: 'Mine', classId: ids.classA } })).id;
    ids.other = (await tx.student.create({ data: { schoolId, admissionNo: '2', fullName: 'Other', classId: ids.classB } })).id;
    await tx.classTeacher.create({ data: { schoolId, classId: ids.classA, membershipId: as.TEACHER.membershipId } });
    await tx.guardianLink.create({ data: { schoolId, studentId: ids.mine, membershipId: as.PARENT.membershipId, relationship: 'Mother' } });
  });
});
afterAll(() => w.app.close());

describe('the role matrix', () => {
  const holders = (p: Permission) => ROLES.filter((r) => ROLE_PERMISSIONS[r].includes(p));
  it('keeps payroll with the Proprietor and safeguarding with the Safeguarding Lead', () => {
    expect(holders('payroll.manage')).toEqual(['PROPRIETOR']);
    expect(holders('safeguarding.view')).toEqual(['SAFEGUARDING_LEAD']);
    expect(holders('staff.view')).toEqual(['PROPRIETOR', 'HEADTEACHER', 'HR_OFFICER']);
    expect(holders('staff.manage')).toEqual(['PROPRIETOR', 'HR_OFFICER']);
    expect(holders('learning.teach')).toEqual(['TEACHER']);
    expect(holders('students.documents.view')).toEqual(['PROPRIETOR', 'HEADTEACHER', 'ADMINISTRATOR']);
    expect(holders('students.documents.manage')).toEqual(['PROPRIETOR', 'ADMINISTRATOR']);
    expect(holders('attendance.record')).toEqual(['HEADTEACHER', 'TEACHER']);
    expect(holders('fees.view')).toEqual(['PROPRIETOR', 'ADMINISTRATOR', 'ACCOUNTS_OFFICER']);
    expect(holders('fees.manage')).toEqual(['PROPRIETOR', 'ADMINISTRATOR', 'ACCOUNTS_OFFICER']);
    expect(holders('fees.setup')).toEqual(['PROPRIETOR', 'ADMINISTRATOR']);
    expect(holders('fees.approve')).toEqual(['PROPRIETOR']);
    expect(holders('results.record')).toEqual(['HEADTEACHER', 'TEACHER']);
    expect(holders('results.approve')).toEqual(['PROPRIETOR', 'HEADTEACHER']);
    expect(holders('timetable.manage')).toEqual(['PROPRIETOR', 'HEADTEACHER', 'ADMINISTRATOR', 'TIMETABLE_OFFICER']);
    expect(holders('timetable.own')).toEqual(['TEACHER']);
    expect(holders('requests.answer')).toEqual(['PROPRIETOR', 'HEADTEACHER', 'ADMINISTRATOR', 'TEACHER']);
    expect(holders('transport.manage')).toEqual(['PROPRIETOR', 'TRANSPORT_OFFICER']);
    expect(holders('announcements.send')).toEqual(['PROPRIETOR', 'HEADTEACHER', 'ADMINISTRATOR']);
    expect(holders('vouchers.create')).toEqual(['PROPRIETOR', 'ADMINISTRATOR', 'ACCOUNTS_OFFICER']);
    expect(holders('vouchers.approve')).toEqual(['PROPRIETOR']);
    expect(holders('vouchers.pay')).toEqual(['PROPRIETOR', 'ACCOUNTS_OFFICER']);
    expect(holders('inventory.view')).toEqual(['PROPRIETOR', 'ADMINISTRATOR', 'STOREKEEPER']);
    expect(holders('inventory.manage')).toEqual(['PROPRIETOR', 'STOREKEEPER']);
    expect(holders('inventory.approve')).toEqual(['PROPRIETOR']);
    expect(holders('transport.drive')).toEqual(['DRIVER']);
    expect(holders('activities.manage')).toEqual(['PROPRIETOR', 'HEADTEACHER', 'ADMINISTRATOR']);
  });
  it('gives parents nothing but their own children', () => {
    expect(ROLE_PERMISSIONS.PARENT).toEqual(['students.view.children']);
  });
  it('gives students nothing but themselves, and lets nobody hand out that role', () => {
    expect(ROLE_PERMISSIONS.STUDENT).toEqual(['students.view.self']);
    for (const r of ROLES) expect(grantableRoles([r])).not.toContain('STUDENT');
  });
});

describe('every route', () => {
  it('declares who may use it', () => {
    const missing: string[] = [];
    let count = 0;
    for (const controller of Reflect.getMetadata('controllers', AppModule)) {
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = controller.prototype[name];
        if (typeof handler !== 'function' || Reflect.getMetadata('path', handler) === undefined || name === 'constructor') continue;
        count++;
        if (!Reflect.getMetadata(ACCESS, handler) && !Reflect.getMetadata(ACCESS, controller)) missing.push(`${RequestMethod[Reflect.getMetadata('method', handler)]} ${controller.name}.${name}`);
      }
    }
    expect(count).toBeGreaterThan(50);
    expect(missing).toEqual([]);
  });

  // Each guarded route, with a harmless body: allowed roles must get past the guard, all others must get 403.
  const missing = randomUUID();
  const REGISTER = ['attendance.view.all', 'attendance.record'] as const, MARKS = ['results.record', 'results.approve'] as const, FAMILY = ['students.view.children', 'students.view.self'] as const, VOUCHERS = ['vouchers.create', 'vouchers.approve', 'vouchers.pay'] as const;
  const routes: [method: 'get' | 'post' | 'put' | 'del', path: string, anyOf: readonly Permission[]][] = [
    ['get', '/school', ['school.view']], ['put', '/school', ['school.manage']],
    ['get', '/school/years', ['school.view']], ['post', '/school/years', ['academics.manage']], ['put', `/school/years/${missing}`, ['academics.manage']],
    ['post', `/school/years/${missing}/terms`, ['academics.manage']], ['put', `/school/terms/${missing}`, ['academics.manage']], ['post', `/school/terms/${missing}/current`, ['academics.manage']],
    ['get', '/school/classes', ['school.view']], ['post', '/school/classes', ['academics.manage']], ['put', `/school/classes/${missing}`, ['academics.manage']],
    ['get', '/school/subjects', ['school.view']], ['post', '/school/subjects', ['academics.manage']], ['put', `/school/subjects/${missing}`, ['academics.manage']],
    ['get', '/school/departments', ['school.view']], ['post', '/school/departments', ['academics.manage']], ['put', `/school/departments/${missing}`, ['academics.manage']],
    ['get', '/school/audit', ['audit.view']],
    ['get', '/school/branding', ['branding.manage']], ['put', '/school/branding', ['branding.manage']],
    ['put', '/school/branding/assets/LOGO', ['branding.manage']], ['del', '/school/branding/assets/LOGO', ['branding.manage']],
    ['get', '/school/security', ['security.manage']], ['put', '/school/security', ['security.manage']],
    ['get', '/school/sessions', ['users.manage']], ['del', `/school/sessions/${missing}`, ['users.manage']],
    ['get', '/users', ['users.view']], ['post', '/users', ['users.manage']], ['post', `/users/${missing}/resend-invite`, ['users.manage']],
    ['put', `/users/${missing}/roles`, ['users.manage']], ['put', `/users/${missing}/status`, ['users.manage']],
    ['put', `/users/${missing}/classes`, ['users.manage']], ['post', `/users/${missing}/reset-mfa`, ['users.manage']],
    ['get', '/students', ['students.view.all', 'students.view.assigned', 'students.view.children', 'students.view.self']],
    ['get', `/students/${missing}`, ['students.view.all', 'students.view.assigned', 'students.view.children', 'students.view.self']],
    ['put', '/school/admission-numbers', ['school.manage']], ['put', `/students/${missing}`, ['students.manage']],
    ['post', `/students/${missing}/class`, ['students.manage']], ['post', `/students/${missing}/leave`, ['students.manage']], ['post', '/students/promote', ['students.manage']],
    ['post', `/students/${missing}/contacts`, ['students.manage']], ['put', `/students/${missing}/contacts/${missing}`, ['students.manage']], ['del', `/students/${missing}/contacts/${missing}`, ['students.manage']], ['post', `/students/${missing}/contacts/${missing}/invite`, ['students.manage']],
    ['get', `/students/${missing}/medical`, ['students.medical.view', 'students.view.children']], ['put', `/students/${missing}/medical`, ['students.medical.manage']],
    ['get', `/students/${missing}/photo`, ['students.view.all', 'students.view.assigned', 'students.view.children', 'students.view.self', 'transport.drive']], ['put', `/students/${missing}/photo`, ['students.manage']], ['del', `/students/${missing}/photo`, ['students.manage']],
    ['get', '/students/import/template', ['students.manage']], ['post', '/students/import/file', ['students.manage']], ['post', '/students/import', ['students.manage']], ['get', '/students/export', ['students.export']],
    ['get', `/students/${missing}/years`, ['students.view.all', 'students.view.assigned', 'students.view.children', 'students.view.self']],
    ['get', `/fees/students/${missing}`, ['fees.view', 'students.view.children']], ['get', `/fees/receipts/${missing}`, ['fees.view', 'students.view.children']],
    ['post', `/fees/students/${missing}/charges`, ['fees.manage']], ['post', `/fees/students/${missing}/payments`, ['fees.manage']], ['post', `/fees/entries/${missing}/cancel`, ['fees.setup', 'fees.approve']],
    ['get', '/fees/mine', ['students.view.children']], ['get', '/fees/classes', ['fees.view']], ['put', `/fees/classes/${missing}`, ['fees.setup']], ['post', '/fees/classes/copy', ['fees.setup']], ['put', `/fees/terms/${missing}/due`, ['fees.setup']],
    ['get', `/fees/bill?termId=${missing}`, ['fees.view']], ['post', '/fees/bill', ['fees.manage']], ['post', `/fees/classes/${missing}/take-back`, ['fees.setup']],
    ['get', '/fees/discounts', ['fees.view']], ['post', '/fees/discounts', ['fees.setup']], ['put', `/fees/discounts/${missing}`, ['fees.setup']], ['post', `/fees/discounts/${missing}/students`, ['fees.setup']], ['del', `/fees/discounts/${missing}/students/${missing}`, ['fees.setup']],
    ['get', '/fees/settings', ['fees.view']], ['put', '/fees/settings', ['fees.setup']], ['put', '/fees/reminder-rules', ['fees.setup']], ['get', '/fees/reminders', ['fees.view']], ['post', '/fees/remind', ['fees.manage']], ['post', '/fees/charges', ['fees.manage']],
    ['get', '/fees/overview?from=2026-09-01&to=2026-09-30', ['fees.view']], ['get', '/fees/arrears', ['fees.view']], ['get', '/fees/payments?from=2026-09-01&to=2026-09-30', ['fees.view']],
    ['get', `/fees/receipts/${missing}/pdf`, ['fees.view', 'students.view.children']], ['get', `/fees/students/${missing}/pdf`, ['fees.view', 'students.view.children']], ['get', `/fees/classes/${missing}/pdf`, ['fees.view']],
    ['get', `/fees/students/${missing}/people`, ['fees.manage']], ['post', `/fees/receipts/${missing}/send`, ['fees.manage']], ['post', `/fees/students/${missing}/send`, ['fees.manage']],
    ['get', `/results/cards/${missing}/pdf`, [...MARKS, ...FAMILY, 'students.manage']], ['get', `/results/classes/${missing}/cards/pdf`, MARKS],
    ['get', '/classes', ['school.view', 'students.view.children', 'students.view.self']], ['get', `/classes/${missing}`, ['school.view', 'students.view.children', 'students.view.self']], ['get', '/classes/teachers', ['academics.manage']], ['put', `/classes/${missing}/teaching`, ['academics.manage']],
    ['get', '/learning/courses', ['learning.teach', 'learning.view.all']], ['get', `/learning/courses/${missing}`, ['learning.teach', 'learning.view.all']], ['get', `/learning/courses/${missing}/marks`, ['learning.teach', 'learning.view.all']], ['post', `/learning/courses/${missing}/items`, ['learning.teach']],
    ['get', `/learning/items/${missing}`, ['learning.teach', 'learning.view.all', 'students.view.children', 'students.view.self']], ['put', `/learning/items/${missing}`, ['learning.teach']], ['del', `/learning/items/${missing}`, ['learning.teach']],
    ['put', `/learning/items/${missing}/marks`, ['learning.teach']], ['post', `/learning/items/${missing}/files`, ['learning.teach']],
    ['get', `/learning/students/${missing}`, ['learning.teach', 'learning.view.all', 'students.view.children', 'students.view.self']], ['put', `/learning/items/${missing}/work/${missing}`, ['students.view.children', 'students.view.self']], ['post', `/learning/items/${missing}/work/${missing}/files`, ['students.view.children', 'students.view.self']],
    ['del', `/learning/files/${missing}`, ['learning.teach', 'activities.manage', 'activities.run', 'announcements.send', 'vouchers.create', 'students.view.children', 'students.view.self']],
    ['put', `/learning/items/${missing}/work/${missing}/answers`, ['students.view.children', 'students.view.self']], ['del', `/learning/items/${missing}/work/${missing}`, ['learning.teach']],
    ['get', `/students/${missing}/account`, ['students.view.all', 'students.view.assigned', 'students.view.children']], ['post', `/students/${missing}/account`, ['students.manage']], ['post', '/students/accounts', ['students.manage']],
    ['post', `/students/${missing}/account/password`, ['students.manage', 'students.view.assigned', 'students.view.children']], ['put', `/students/${missing}/account/status`, ['students.manage', 'students.view.children']],
    ['get', '/activities', ['activities.manage', 'activities.run', 'students.view.children', 'students.view.self']], ['get', `/activities/${missing}`, ['activities.manage', 'activities.run', 'students.view.children', 'students.view.self']], ['get', '/activities/leaders', ['activities.manage']],
    ['post', '/activities', ['activities.manage', 'activities.run']], ['put', `/activities/${missing}`, ['activities.manage', 'activities.run']], ['del', `/activities/${missing}`, ['activities.manage', 'activities.run']], ['post', `/activities/${missing}/closed`, ['activities.manage', 'activities.run']],
    ['put', `/activities/${missing}/replies/${missing}`, ['activities.manage', 'activities.run', 'students.view.children']], ['post', `/activities/${missing}/ask`, ['students.view.self']],
    ['get', `/documents/students/${missing}`, ['students.documents.view', 'students.view.children']], ['post', `/documents/students/${missing}`, ['students.documents.manage', 'students.view.children']],
    ['put', `/documents/${missing}`, ['students.documents.manage', 'staff.manage']], ['del', `/documents/${missing}`, ['students.documents.manage', 'staff.manage']],
    ['get', '/attendance/rules', ['attendance.view.all', 'attendance.record', 'academics.manage', 'staff.view']], ['put', '/attendance/rules', ['academics.manage']], ['post', '/attendance/closures', ['academics.manage']], ['del', `/attendance/closures/${missing}`, ['academics.manage']],
    ['get', '/attendance/day', REGISTER], ['get', `/attendance/registers/${missing}/2026-10-01`, REGISTER], ['put', `/attendance/registers/${missing}/2026-10-01`, ['attendance.record']], ['get', '/attendance/month?month=2026-10', REGISTER], ['get', '/attendance/below', REGISTER],
    ['get', '/attendance/mine', FAMILY], ['get', `/attendance/students/${missing}`, [...REGISTER, ...FAMILY]], ['post', `/attendance/students/${missing}/absences`, ['students.view.children', 'attendance.record', 'students.manage']], ['del', `/attendance/absences/${missing}`, ['students.view.children', 'attendance.record', 'students.manage']],
    ['get', '/staff-attendance/day', ['staff.view']], ['get', '/staff-attendance/month?month=2026-10', ['staff.view']], ['put', `/staff-attendance/${missing}/2026-10-01`, ['staff.manage']], ['post', '/staff-attendance/screen', ['staff.manage', 'users.manage']], ['del', '/staff-attendance/screen', ['staff.manage', 'users.manage']],
    ['get', '/results', MARKS], ['get', '/results/grading', MARKS], ['put', '/results/grading', ['results.approve']], ['get', '/results/comments', MARKS], ['post', '/results/comments', ['results.approve']], ['del', `/results/comments/${missing}`, ['results.approve']],
    ['get', `/results/courses/${missing}`, MARKS], ['put', `/results/courses/${missing}`, ['results.record']], ['post', `/results/courses/${missing}/hand-in`, ['results.record']], ['post', `/results/courses/${missing}/send-back`, MARKS],
    ['get', `/results/classes/${missing}`, MARKS], ['get', `/results/classes/${missing}/cards`, MARKS], ['put', `/results/classes/${missing}/students/${missing}`, MARKS], ['post', `/results/classes/${missing}/submit`, ['results.record']],
    ['post', `/results/classes/${missing}/send-back`, ['results.approve']], ['post', `/results/classes/${missing}/publish`, ['results.approve']], ['post', `/results/classes/${missing}/withdraw`, ['results.approve']],
    ['get', '/results/cards', [...MARKS, ...FAMILY]], ['get', `/results/students/${missing}/cards`, [...MARKS, ...FAMILY, 'students.manage']], ['get', `/results/cards/${missing}`, [...MARKS, ...FAMILY, 'students.manage']],
    ['get', '/timetable/mine', ['school.view', ...FAMILY]], ['get', `/timetable/classes/${missing}`, ['school.view', ...FAMILY]], ['put', '/timetable/periods', ['timetable.manage']], ['put', `/timetable/classes/${missing}`, ['timetable.manage', 'timetable.own']],
    ['get', '/timetable/exams', ['school.view', ...FAMILY]], ['post', '/timetable/exams', ['timetable.manage']], ['put', `/timetable/exams/${missing}`, ['timetable.manage']], ['del', `/timetable/exams/${missing}`, ['timetable.manage']], ['post', '/timetable/exams/live', ['timetable.manage']],
    ['get', '/results/progress', FAMILY], ['get', `/results/students/${missing}/progress`, [...MARKS, ...FAMILY, 'students.manage']], ['get', `/results/students/${missing}/transcript`, [...MARKS, ...FAMILY, 'students.manage']], ['get', `/results/students/${missing}/transcript/pdf`, [...MARKS, ...FAMILY, 'students.manage']],
    ['post', `/activities/${missing}/files`, ['activities.manage', 'activities.run']], ['post', `/activities/${missing}/replies/${missing}/files`, ['students.view.children']],
    ['get', '/requests', ['requests.answer', 'students.view.children']], ['get', `/requests/${missing}`, ['requests.answer', 'students.view.children']], ['post', '/requests', ['students.view.children']], ['post', `/requests/${missing}/files`, ['students.view.children']], ['post', `/requests/${missing}/withdraw`, ['students.view.children']], ['put', `/requests/${missing}/answer`, ['requests.answer']],
    ['get', '/results/curricula', ['results.approve']], ['put', '/results/curricula', ['results.approve']], ['get', `/results/classes/${missing}/report?format=pdf`, MARKS],
    ['get', `/announcements/${missing}/readers`, ['announcements.send']], ['post', '/announcements', ['announcements.send']], ['post', `/announcements/${missing}/files`, ['announcements.send']], ['put', `/announcements/${missing}`, ['announcements.send']], ['post', `/announcements/${missing}/withdraw`, ['announcements.send']],
    ...(['', '/categories', '/overview?from=2026-09-01&to=2026-09-30', '/report?from=2026-09-01&to=2026-09-30', `/${missing}`, `/${missing}/pdf`].map((x) => ['get', `/vouchers${x}`, VOUCHERS] as ['get', string, readonly Permission[]])),
    ['post', '/vouchers/categories', ['vouchers.pay']], ['post', '/vouchers/categories/usual', ['vouchers.pay']], ['put', `/vouchers/categories/${missing}`, ['vouchers.pay']], ['post', '/vouchers', ['vouchers.create']], ['put', `/vouchers/${missing}`, ['vouchers.create']], ['post', `/vouchers/${missing}/files`, ['vouchers.create', 'vouchers.pay']],
    ['put', `/vouchers/${missing}/answer`, ['vouchers.approve']], ['put', `/vouchers/${missing}/paid`, ['vouchers.pay']], ['post', `/vouchers/${missing}/cancel`, ['vouchers.create', 'vouchers.approve']],
    ...(['items', `items/${missing}`, 'moves?from=2026-09-01&to=2026-09-30', 'suppliers', 'orders', `orders/${missing}`, `orders/${missing}/pdf`].map((x) => ['get', `/inventory/${x}`, ['inventory.view']] as ['get', string, Permission[]])),
    ...(['items', `items/${missing}/moves`, 'suppliers', 'orders', `orders/${missing}/receive`].map((x) => ['post', `/inventory/${x}`, ['inventory.manage']] as ['post', string, Permission[]])),
    ['put', `/inventory/items/${missing}`, ['inventory.manage']], ['put', `/inventory/suppliers/${missing}`, ['inventory.manage']], ['put', `/inventory/orders/${missing}/answer`, ['inventory.approve']], ['post', `/inventory/orders/${missing}/cancel`, ['inventory.manage', 'inventory.approve']],
    ['get', '/transport/setup', ['transport.view', 'transport.manage']], ['get', '/transport/students', ['transport.manage']], ['post', '/transport/vehicles', ['transport.manage']], ['put', `/transport/vehicles/${missing}`, ['transport.manage']], ['post', '/transport/routes', ['transport.manage']], ['put', `/transport/routes/${missing}`, ['transport.manage']], ['put', '/transport/riders', ['transport.manage']], ['del', `/transport/riders/${missing}`, ['transport.manage']],
    ['get', '/transport/day', ['transport.view', 'transport.manage']], ['get', '/transport/drive', ['transport.drive', 'transport.manage']], ['post', `/transport/routes/${missing}/trips`, ['transport.drive', 'transport.manage']], ['get', `/transport/trips/${missing}`, ['transport.drive', 'transport.manage', 'transport.view']], ['put', `/transport/trips/${missing}/riders/${missing}`, ['transport.drive', 'transport.manage']],
    ...(['arrived', 'delay', 'problem', 'close'] as const).map((x) => ['post', `/transport/trips/${missing}/${x}`, ['transport.drive', 'transport.manage']] as ['post', string, Permission[]]),
    ['get', '/transport/mine', FAMILY], ['get', `/transport/students/${missing}`, ['transport.view', 'transport.manage', 'students.view.all', 'students.view.assigned', ...FAMILY]], ['put', `/transport/students/${missing}/day-off`, ['students.view.children', 'transport.manage']],
    ['post', '/students', ['students.manage']], ['post', `/students/${missing}/guardians`, ['students.manage']], ['del', `/students/${missing}/guardians/${missing}`, ['students.manage']],
  ];
  it.each(routes)('%s %s allows exactly the right roles', async (method, path, anyOf) => {
    expect((await client(w.app)[method](path)).status).toBe(401);
    for (const role of ROLES) {
      const { status } = await as[role].api[method](path);
      const allowed = anyOf.some((p) => ROLE_PERMISSIONS[role].includes(p));
      expect(status === 403, `${role} got ${status}`).toBe(!allowed);
      expect(status, `${role} got ${status}`).toBeLessThan(500);
    }
  });

  it('keeps the platform area to platform administrators, who see no school data', async () => {
    for (const role of ROLES) expect((await as[role].api.get('/platform/schools')).status).toBe(403);
    const admin = await makeUser(w.db, { mfa: true, platform: true });
    const { api } = await openSession(w, admin.id);
    expect((await api.get('/platform/schools')).status).toBe(200);
    for (const path of ['/students', '/users', '/school/audit']) expect((await api.get(path)).status).toBe(403);
  });
});

describe('students', () => {
  const names = async (r: Role) => (await as[r].api.get('/students')).body.map((s: { fullName: string }) => s.fullName);
  it('shows teachers their classes, parents their children, and the office everyone', async () => {
    expect(await names('TEACHER')).toEqual(['Mine']);
    expect(await names('PARENT')).toEqual(['Mine']);
    expect(await names('ADMINISTRATOR')).toEqual(['Mine', 'Other']);
  });
  it('hides other students when asked for by id', async () => {
    for (const r of ['TEACHER', 'PARENT'] as const) {
      expect((await as[r].api.get(`/students/${ids.mine}`)).status).toBe(200);
      expect((await as[r].api.get(`/students/${ids.other}`)).status).toBe(404);
    }
  });
  it('removes access as soon as a parent is unlinked', async () => {
    const p = await makeMember(w, schoolId, 'PARENT');
    const admin = as.ADMINISTRATOR.api;
    expect((await admin.post(`/students/${ids.other}/guardians`, { membershipId: p.membershipId, relationship: 'Father' })).status).toBe(204);
    expect((await p.api.get('/students')).body).toHaveLength(1);
    expect((await admin.del(`/students/${ids.other}/guardians/${p.membershipId}`)).status).toBe(204);
    expect((await p.api.get('/students')).body).toHaveLength(0);
  });
  it('links only people who hold the Parent role', async () => {
    expect((await as.ADMINISTRATOR.api.post(`/students/${ids.mine}/guardians`, { membershipId: as.DRIVER.membershipId, relationship: 'x' })).status).toBe(400);
  });
});

describe('managing people', () => {
  const put = (r: Role, target: Member, roles: Role[]) => as[r].api.put(`/users/${target.membershipId}/roles`, { roles });
  it('stops administrators promoting anyone, or touching people above them', async () => {
    const t = await makeMember(w, schoolId, 'TEACHER');
    expect((await put('ADMINISTRATOR', t, ['TEACHER', 'PROPRIETOR'])).status).toBe(403);
    expect((await put('ADMINISTRATOR', t, ['ACCOUNTS_OFFICER'])).status).toBe(403);
    expect((await put('ADMINISTRATOR', as.HEADTEACHER, ['TEACHER'])).status).toBe(403);
    expect((await as.ADMINISTRATOR.api.put(`/users/${as.PROPRIETOR.membershipId}/status`, { status: 'DEACTIVATED' })).status).toBe(403);
    expect((await as.ADMINISTRATOR.api.post(`/users/${as.PROPRIETOR.membershipId}/reset-mfa`)).status).toBe(403);
    expect((await as.ADMINISTRATOR.api.post('/users', { email: 'x@test.dev', fullName: 'X', roles: ['PROPRIETOR'] })).status).toBe(403);
    expect((await put('ADMINISTRATOR', t, ['STOREKEEPER'])).status).toBe(204);
  });
  it('stops anyone changing their own access', async () => {
    expect((await put('PROPRIETOR', as.PROPRIETOR, ['PARENT'])).status).toBe(403);
    expect((await as.PROPRIETOR.api.put(`/users/${as.PROPRIETOR.membershipId}/status`, { status: 'DEACTIVATED' })).status).toBe(403);
  });
  it('applies role changes and deactivation to open sessions at once', async () => {
    const t = await makeMember(w, schoolId, 'TEACHER');
    await as.ADMINISTRATOR.api.put(`/users/${t.membershipId}/classes`, { classIds: [ids.classB] });
    expect((await t.api.get('/students')).body.map((s: { fullName: string }) => s.fullName)).toEqual(['Other']);
    await put('PROPRIETOR', t, ['STOREKEEPER']);
    expect((await t.api.get('/students')).status).toBe(403);
    await put('PROPRIETOR', t, ['TEACHER']);
    expect((await t.api.get('/students')).body).toEqual([]);
    await as.PROPRIETOR.api.put(`/users/${t.membershipId}/status`, { status: 'DEACTIVATED' });
    expect((await t.api.get('/students')).status).toBe(401);
  });
  it('lets a Proprietor reset two-step sign-in, which also signs the person out', async () => {
    const a = await makeMember(w, schoolId, 'ACCOUNTS_OFFICER');
    expect((await as.PROPRIETOR.api.post(`/users/${a.membershipId}/reset-mfa`)).status).toBe(204);
    expect((await a.api.get('/auth/me')).status).toBe(401);
  });
});
