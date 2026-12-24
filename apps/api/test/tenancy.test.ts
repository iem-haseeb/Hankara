import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, makeMember, makeSchool, openSession, type World } from './helpers.js';

let w: World;
type Side = { id: string; boss: Awaited<ReturnType<typeof makeMember>>; classId: string; studentId: string; yearId: string; termId: string; parentId: string; courseId: string; itemId: string; fileId: string; activityId: string; documentId: string; closureId: string; periodId: string; examId: string; cardId: string; requestId: string; vehicleId: string; routeId: string; stopId: string; tripId: string; newsId: string; categoryId: string; voucherId: string; stockId: string; supplierId: string; orderId: string; noticeId: string };
let a: Side, b: Side;

async function side(): Promise<Side> {
  const { id: schoolId } = await makeSchool(w.db);
  const boss = await makeMember(w, schoolId, 'PROPRIETOR');
  const parent = await makeMember(w, schoolId, 'PARENT');
  return w.db.forSchool(schoolId, async (tx) => {
    const c = await tx.schoolClass.create({ data: { schoolId, name: 'Class', level: 1 } });
    const s = await tx.student.create({ data: { schoolId, admissionNo: '1', fullName: 'Pupil', classId: c.id } });
    const y = await tx.academicYear.create({ data: { schoolId, name: 'Y', startsOn: new Date('2026-09-01'), endsOn: new Date('2027-07-31') } });
    const t = await tx.term.create({ data: { schoolId, yearId: y.id, name: 'T', startsOn: new Date('2026-09-01'), endsOn: new Date('2026-12-01') } });
    await tx.academicYear.update({ where: { id: y.id }, data: { isCurrent: true } });
    const j = await tx.subject.create({ data: { schoolId, name: 'S' } });
    const k = await tx.course.create({ data: { schoolId, classId: c.id, subjectId: j.id } });
    const i = await tx.learningItem.create({ data: { schoolId, courseId: k.id, termId: t.id, kind: 'HOMEWORK', title: 'H', publishedAt: new Date() } });
    const f = await tx.learningFile.create({ data: { schoolId, itemId: i.id, name: 'a.pdf', contentType: 'application/pdf', size: 1, bytes: new Uint8Array([1]) } });
    const v = await tx.activity.create({ data: { schoolId, kind: 'CLUB', name: 'Chess', createdById: boss.user.id } });
    const doc = await tx.document.create({ data: { schoolId, studentId: s.id, type: 'OTHER', name: 'a.pdf', contentType: 'application/pdf', size: 1, bytes: new Uint8Array([1]), uploadedById: boss.user.id, uploadedBy: 'x' } });
    const n = await tx.notification.create({ data: { schoolId, membershipId: boss.membershipId, title: 'Hi', link: '/' } });
    const closureId = (await tx.closure.create({ data: { schoolId, name: 'H', startsOn: new Date('2026-09-02'), endsOn: new Date('2026-09-02') } })).id;
    const periodId = (await tx.period.create({ data: { schoolId, name: 'P', startsAt: '08:00', endsAt: '09:00' } })).id;
    const examId = (await tx.exam.create({ data: { schoolId, termId: t.id, courseId: k.id, date: new Date('2026-09-02'), startsAt: '08:00', endsAt: '09:00' } })).id;
    const cardId = (await tx.reportCard.create({ data: { schoolId, termId: t.id, classId: c.id, studentId: s.id, issued: {}, issuedAt: new Date() } })).id;
    const requestId = (await tx.familyRequest.create({ data: { schoolId, studentId: s.id, kind: 'OTHER', details: 'x', sentById: parent.user.id, sentBy: 'x' } })).id;
    const vehicleId = (await tx.vehicle.create({ data: { schoolId, name: 'Bus', registration: 'GR 1-20', seats: 20 } })).id;
    const routeId = (await tx.busRoute.create({ data: { schoolId, name: 'R', vehicleId } })).id, stopId = (await tx.busStop.create({ data: { schoolId, routeId, name: 'Stop', position: 0 } })).id;
    await tx.busRider.create({ data: { schoolId, studentId: s.id, routeId, stopId, morning: true, afternoon: true } });
    const tripId = (await tx.busTrip.create({ data: { schoolId, routeId, date: new Date('2026-09-02'), run: 'MORNING', startedBy: 'x' } })).id;
    const newsId = (await tx.announcement.create({ data: { schoolId, title: 'x', body: 'x', audience: 'ALL', sentById: boss.user.id, sentBy: 'x' } })).id;
    const categoryId = (await tx.expenseCategory.create({ data: { schoolId, name: 'x' } })).id, voucherId = (await tx.voucher.create({ data: { schoolId, number: 1, payee: 'x', purpose: 'x', categoryId, amount: 1, requestedById: parent.user.id, requestedBy: 'x' } })).id;
    const stockId = (await tx.stockItem.create({ data: { schoolId, name: 'x', kind: 'OTHER', unit: 'x' } })).id, supplierId = (await tx.supplier.create({ data: { schoolId, name: 'x' } })).id;
    const orderId = (await tx.purchaseOrder.create({ data: { schoolId, number: 1, supplierId, askedById: parent.user.id, askedBy: 'x' } })).id;
    return { newsId, categoryId, voucherId, stockId, supplierId, orderId, requestId, vehicleId, routeId, stopId, tripId, closureId, periodId, examId, cardId, activityId: v.id, documentId: doc.id, noticeId: n.id, courseId: k.id, itemId: i.id, fileId: f.id, id: schoolId, boss, classId: c.id, studentId: s.id, yearId: y.id, termId: t.id, parentId: parent.membershipId };
  });
}
beforeAll(async () => { w = await boot(); a = await side(); b = await side(); });
afterAll(() => w.app.close());

describe('through the API, one school', () => {
  it('lists only its own records', async () => {
    expect((await a.boss.api.get('/students')).body.map((s: { id: string }) => s.id)).toEqual([a.studentId]);
    expect((await a.boss.api.get('/school/classes')).body.map((c: { id: string }) => c.id)).toEqual([a.classId]);
    const users = (await a.boss.api.get('/users')).body.map((u: { id: string }) => u.id);
    expect(users).toContain(a.parentId);
    expect(users).not.toContain(b.parentId);
  });
  it('gets "not found" for every id that belongs to another school', async () => {
    const range = { name: 'X', startsOn: '2026-09-02', endsOn: '2026-11-01' };
    const calls = [
      a.boss.api.get(`/students/${b.studentId}`),
      a.boss.api.post(`/students/${b.studentId}/guardians`, { membershipId: a.parentId, relationship: 'x' }),
      a.boss.api.put(`/students/${b.studentId}`, { fullName: 'X', admissionNo: '1' }), a.boss.api.get(`/students/${b.studentId}/medical`), a.boss.api.put(`/students/${b.studentId}/medical`, { notes: 'x' }),
      a.boss.api.post(`/students/${b.studentId}/class`, { classId: a.classId, on: '2026-09-02' }), a.boss.api.post(`/students/${b.studentId}/leave`, { status: 'WITHDRAWN', on: '2026-09-02' }),
      a.boss.api.post(`/students/${b.studentId}/contacts`, { fullName: 'X', relationship: 'x', phone: '0244000000' }), a.boss.api.get(`/students/${b.studentId}/photo`), a.boss.api.get(`/students/export?classId=${b.classId}`),
      a.boss.api.put(`/school/classes/${b.classId}`, { name: 'Hacked', level: 1 }),
      a.boss.api.put(`/school/years/${b.yearId}`, { name: 'X', startsOn: '2030-09-01', endsOn: '2031-07-01' }),
      a.boss.api.post(`/school/years/${b.yearId}/terms`, range),
      a.boss.api.put(`/school/terms/${b.termId}`, range),
      a.boss.api.post(`/school/terms/${b.termId}/current`),
      a.boss.api.put(`/users/${b.parentId}/roles`, { roles: ['TEACHER'] }),
      a.boss.api.put(`/users/${b.parentId}/status`, { status: 'DEACTIVATED' }),
      ...[`/people/${b.parentId}`, `/people/${b.boss.membershipId}`, `/people/${b.parentId}/photo`, `/classes/${b.classId}`, `/learning/courses/${b.courseId}`, `/learning/courses/${b.courseId}/marks`, `/learning/items/${b.itemId}`, `/learning/files/${b.fileId}`, `/learning/students/${b.studentId}`].map((x) => a.boss.api.get(x)),
      ...[`/activities/${b.activityId}`, `/documents/${b.documentId}/file`, `/documents/students/${b.studentId}`, `/documents/people/${b.boss.membershipId}`, `/students/${b.studentId}/account`].map((x) => a.boss.api.get(x)),
      a.boss.api.put(`/activities/${b.activityId}`, { kind: 'CLUB', name: 'x' }), a.boss.api.del(`/activities/${b.activityId}`), a.boss.api.put(`/activities/${b.activityId}/replies/${a.studentId}`, { answer: 'YES' }), a.boss.api.put(`/activities/${a.activityId}/replies/${b.studentId}`, { answer: 'YES' }),
      a.boss.api.put(`/documents/${b.documentId}`, { type: 'OTHER' }), a.boss.api.del(`/documents/${b.documentId}`),
      a.boss.api.post(`/students/${b.studentId}/account`), a.boss.api.post(`/students/${b.studentId}/account/password`), a.boss.api.put(`/students/${b.studentId}/account/status`, { active: false }), a.boss.api.post('/students/accounts', { classId: b.classId }),
      a.boss.api.put(`/people/${b.boss.membershipId}/profile`, { about: 'x' }), a.boss.api.put(`/people/${b.boss.membershipId}/staff`, { jobTitle: 'x' }), a.boss.api.put(`/classes/${b.classId}/teaching`, { teacherIds: [], courses: [] }),
      ...[`/attendance/registers/${b.classId}/2026-09-02`, `/attendance/students/${b.studentId}`, `/attendance/month?month=2026-09&classId=${b.classId}`, `/results/courses/${b.courseId}`, `/results/classes/${b.classId}`, `/results/classes/${b.classId}/cards`, `/results/?termId=${b.termId}`, `/results/students/${b.studentId}/cards`, `/results/cards/${b.cardId}`, `/timetable/classes/${b.classId}`, `/timetable/exams?termId=${b.termId}`].map((x) => a.boss.api.get(x)),
      a.boss.api.del(`/attendance/closures/${b.closureId}`), a.boss.api.post(`/attendance/students/${b.studentId}/absences`, { startsOn: '2099-01-01', endsOn: '2099-01-01' }), a.boss.api.put(`/staff-attendance/${b.boss.membershipId}/2026-09-02`, { inAt: '07:00' }),
      a.boss.api.post(`/results/classes/${b.classId}/publish`, { termId: a.termId }), a.boss.api.post(`/results/classes/${a.classId}/publish`, { termId: b.termId }), a.boss.api.put(`/results/classes/${b.classId}/students/${b.studentId}`, { termId: b.termId, headRemark: 'x' }),
      a.boss.api.put(`/timetable/classes/${b.classId}`, { live: false, lessons: [] }), a.boss.api.put('/timetable/periods', { periods: [{ id: b.periodId, name: 'X', startsAt: '08:00', endsAt: '09:00' }] }), a.boss.api.del(`/timetable/exams/${b.examId}`),
      a.boss.api.post('/timetable/exams', { termId: a.termId, courseId: b.courseId, date: '2026-09-02', startsAt: '08:00', endsAt: '09:00' }), a.boss.api.post('/timetable/exams/live', { termId: b.termId, live: false }),
      ...[`/results/students/${b.studentId}/progress`, `/results/students/${b.studentId}/transcript`, `/results/students/${b.studentId}/transcript/pdf`, `/requests/${b.requestId}`, `/transport/trips/${b.tripId}`, `/transport/students/${b.studentId}`].map((x) => a.boss.api.get(x)),
      ...[`/announcements/${b.newsId}`, `/announcements/${b.newsId}/readers`, `/vouchers/${b.voucherId}`, `/vouchers/${b.voucherId}/pdf`, `/inventory/items/${b.stockId}`, `/inventory/orders/${b.orderId}`, `/inventory/orders/${b.orderId}/pdf`, `/results/classes/${b.classId}/report?format=pdf`].map((x) => a.boss.api.get(x)),
      a.boss.api.put(`/announcements/${b.newsId}`, { title: 'x', body: 'x' }), a.boss.api.post(`/announcements/${b.newsId}/withdraw`), a.boss.api.put(`/vouchers/${b.voucherId}/answer`, { approve: true }), a.boss.api.post(`/vouchers/${b.voucherId}/cancel`, { why: 'x' }), a.boss.api.put(`/vouchers/categories/${b.categoryId}`, { name: 'y' }),
      a.boss.api.put(`/inventory/items/${b.stockId}`, { name: 'y', kind: 'OTHER', unit: 'x' }), a.boss.api.post(`/inventory/items/${b.stockId}/moves`, { kind: 'RECEIVED', quantity: 1 }), a.boss.api.put(`/inventory/suppliers/${b.supplierId}`, { name: 'y' }), a.boss.api.put(`/inventory/orders/${b.orderId}/answer`, { approve: true }), a.boss.api.put('/results/curricula', { courses: [{ id: b.courseId, curriculum: 'GES' }] }),
      a.boss.api.put(`/requests/${b.requestId}/answer`, { approve: true }), a.boss.api.put(`/transport/vehicles/${b.vehicleId}`, { name: 'x', registration: 'x', seats: 5 }), a.boss.api.put(`/transport/routes/${b.routeId}`, { name: 'x', stops: [{ name: 'x' }] }), a.boss.api.put(`/transport/routes/${a.routeId}`, { name: 'x', stops: [{ id: b.stopId, name: 'x' }] }),
      a.boss.api.put('/transport/riders', { studentId: a.studentId, stopId: b.stopId, morning: true, afternoon: true }), a.boss.api.put('/transport/riders', { studentId: b.studentId, stopId: a.stopId, morning: true, afternoon: true }), a.boss.api.del(`/transport/riders/${b.studentId}`),
      a.boss.api.post(`/transport/routes/${b.routeId}/trips`, { run: 'MORNING' }), a.boss.api.post(`/transport/trips/${b.tripId}/close`), a.boss.api.put(`/transport/students/${b.studentId}/day-off`, { date: '2099-01-01', run: 'MORNING', off: true }),
    ];
    for (const r of await Promise.all(calls)) expect(r.status).toBe(404);
  });
  it('cannot attach its records to another school', async () => {
    expect((await a.boss.api.post('/students', { admissionNo: '9', fullName: 'X', classId: b.classId })).status).toBe(400);
    expect((await a.boss.api.post(`/students/${a.studentId}/guardians`, { membershipId: b.parentId, relationship: 'x' })).status).toBe(400);
    expect((await a.boss.api.get(`/learning/files/${a.fileId}`)).status).toBe(200);
    expect((await a.boss.api.post('/vouchers', { payee: 'x', purpose: 'x', categoryId: b.categoryId, amount: 1 })).status).toBe(400);
    expect((await a.boss.api.post('/inventory/orders', { supplierId: b.supplierId, lines: [{ itemId: a.stockId, quantity: 1, price: 1 }] })).status).toBe(400);
    expect((await a.boss.api.post('/inventory/orders', { supplierId: a.supplierId, lines: [{ itemId: b.stockId, quantity: 1, price: 1 }] })).status).toBe(400);
    expect((await a.boss.api.post('/announcements', { title: 'x', body: 'x', audience: 'CLASSES', classIds: [b.classId] })).status).toBe(400);
    const far = await makeMember(w, b.id, 'TEACHER');
    expect((await a.boss.api.put(`/classes/${a.classId}/teaching`, { teacherIds: [far.membershipId], courses: [] })).status).toBe(400);
    await expect(w.db.forSchool(a.id, (tx) => tx.course.update({ where: { id: a.courseId }, data: { teacherId: far.membershipId } }))).rejects.toThrow();
  });
  it('cannot invite another school’s class, or touch its notices', async () => {
    expect((await a.boss.api.post('/activities', { kind: 'CLUB', name: 'X', classIds: [b.classId] })).status).toBe(400);
    expect((await a.boss.api.post('/activities', { kind: 'CLUB', name: 'X', leaderId: b.boss.membershipId })).status).toBe(400);
    await a.boss.api.post('/notices/read', { id: b.noticeId });
    expect((await b.boss.api.get('/notices')).body.unread).toBe(1);
  });
  it('logs activity where only that school can read it', async () => {
    await a.boss.api.post('/school/subjects', { name: 'Secret subject' });
    const actions = (r: { body: { action: string }[] }) => r.body.map((x) => x.action);
    expect(actions(await a.boss.api.get('/school/audit'))).toContain('subject.created');
    expect(actions(await b.boss.api.get('/school/audit'))).not.toContain('subject.created');
  });
});

describe('in the database, even if API code forgets a filter', () => {
  it('shows nothing without a school in scope', async () => {
    const counts = await w.db.run({}, async (tx) => [await tx.student.count(), await tx.membership.count(), await tx.school.count(), await tx.auditLog.count()]);
    expect(counts).toEqual([0, 0, 0, 0]);
  });
  it('refuses to write, move or change rows for another school', async () => {
    await expect(w.db.forSchool(a.id, (tx) => tx.subject.create({ data: { schoolId: b.id, name: 'X' } }))).rejects.toThrow(/row-level security/);
    await expect(w.db.forSchool(a.id, (tx) => tx.student.update({ where: { id: a.studentId }, data: { schoolId: b.id, classId: null } }))).rejects.toThrow();
    expect(await w.db.forSchool(a.id, (tx) => tx.student.updateMany({ where: { id: b.studentId }, data: { fullName: 'X' } }))).toEqual({ count: 0 });
  });
  it('does not carry scope over to the next query on a pooled connection', async () => {
    await Promise.all(Array.from({ length: 20 }, () => w.db.forSchool(a.id, (tx) => tx.student.count())));
    const counts = await Promise.all(Array.from({ length: 20 }, () => w.db.run({}, (tx) => tx.student.count())));
    expect(new Set(counts)).toEqual(new Set([0]));
  });
  it('covers every table that has a schoolId, apart from sign-in tables', async () => {
    const open = await w.db.identity.$queryRaw<{ name: string }[]>`
      SELECT c.relname AS name FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'schoolId'
      WHERE c.relkind = 'r' AND NOT c.relrowsecurity ORDER BY 1`;
    expect(open.map((r) => r.name)).toEqual(['AuthToken', 'Session']);
  });
  it('never lets the activity log be edited or deleted', async () => {
    await expect(w.db.forSchool(a.id, (tx) => tx.auditLog.deleteMany())).rejects.toThrow(/permission denied/);
    await expect(w.db.forSchool(a.id, (tx) => tx.auditLog.updateMany({ data: { action: 'x' } }))).rejects.toThrow(/permission denied/);
  });
});

describe('someone who belongs to two schools', () => {
  it('has separate roles in each and works in one at a time', async () => {
    const t = await makeMember(w, a.id, 'TEACHER');
    await w.db.forSchool(b.id, (tx) => tx.membership.create({ data: { schoolId: b.id, userId: t.user.id, roles: ['PARENT'], status: 'ACTIVE', acceptedAt: new Date() } }));
    expect((await t.api.get('/auth/me')).body).toMatchObject({ roles: ['TEACHER'], school: { id: a.id } });
    expect((await t.api.post('/auth/switch-school', { schoolId: b.id })).status).toBe(204);
    expect((await t.api.get('/auth/me')).body).toMatchObject({ roles: ['PARENT'], school: { id: b.id } });
    expect((await t.api.get('/school')).status).toBe(403);
    // One school must not weaken a login that another school relies on.
    expect((await a.boss.api.post(`/users/${t.membershipId}/reset-mfa`)).status).toBe(403);
  });
  it('cannot switch to a school they do not belong to', async () => {
    expect((await a.boss.api.post('/auth/switch-school', { schoolId: b.id })).status).toBe(403);
    // Even a session row pointing at the wrong school gives nothing.
    const forged = await openSession(w, a.boss.user.id, b.id);
    expect((await forged.api.get('/students')).status).toBe(403);
  });
});
