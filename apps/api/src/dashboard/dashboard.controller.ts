import { Controller, Get } from '@nestjs/common';
import { isLow, isStaff, noCounts, WANTED_DOCUMENTS, weekdayOf, type LessonChange } from '@hankra/shared';
import { familyActivities } from '../activities/access.js';
import { forMe, LIVE } from '../announcements/access.js';
import { seesVouchers } from '../vouchers/access.js';
import { countsBy, nowTime, registerClasses, rulesOf, summary, tally, whyClosed } from '../attendance/rules.js';
import { SignedIn } from '../common/access.js';
import { agesOf, owing } from '../fees/accounts.js';
import { CurrentCtx, type Ctx, type SchoolCtx } from '../common/context.js';
import { Db, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { taught, THIS_YEAR, TO_MARK } from '../learning/access.js';
import { expiringSoon } from '../people/people.controller.js';
import { answerable } from '../requests/access.js';
import { AT_SCHOOL, day, myStudents, teaches, today } from '../students/records.js';
import { busOf } from '../transport/rides.js';

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10); // Ghana keeps UTC all year.

/** One request per dashboard. Each section appears only if the person may see the data behind it. */
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly db: Db) {}

  @Get() @SignedIn()
  async show(@CurrentCtx() ctx: Ctx) {
    const { school, membershipId } = ctx;
    if (!school || !membershipId) return {};
    const can = (p: Ctx['permissions'][number]) => ctx.permissions.includes(p);
    return this.db.forSchool(school.id, async (tx) => ({
      term: await this.term(tx),
      students: can('students.view.all') ? await this.students(tx, can('students.documents.view')) : undefined,
      people: can('users.view') ? await this.people(tx, school.id) : undefined,
      signIns: can('audit.view') ? await this.signIns(tx, school.id) : undefined,
      activity: can('audit.view') ? await tx.auditLog.findMany({ orderBy: { id: 'desc' }, take: 6, where: { action: { not: 'auth.login' } }, select: { id: true, actorName: true, action: true, detail: true, createdAt: true } }) : undefined,
      fees: can('fees.view') ? await this.fees(tx, school.id) : undefined,
      spending: seesVouchers(ctx as SchoolCtx) ? await this.spending(tx) : undefined,
      stock: can('inventory.view') ? await this.stock(tx) : undefined,
      announcements: (await tx.announcement.findMany({ where: { AND: [forMe(ctx as SchoolCtx), LIVE()] }, orderBy: { id: 'desc' }, take: 4, include: { seen: { where: { membershipId } } } })).map((a) => ({ id: a.id, title: a.title, sentBy: a.sentBy, createdAt: a.createdAt, isNew: !a.seen.length && a.sentById !== ctx.userId })),
      expiring: can('staff.view') ? await expiringSoon(tx) : undefined,
      toMark: can('learning.teach') ? await tx.submission.count({ where: { ...TO_MARK, item: { ...THIS_YEAR, course: taught(ctx as SchoolCtx) } } }) : undefined,
      registers: can('attendance.record') || can('attendance.view.all') ? await this.registers(tx, ctx as SchoolCtx) : undefined,
      toApprove: can('results.approve') ? (await tx.classReport.findMany({ where: { submittedAt: { not: null }, publishedAt: null }, include: { class: true, term: true }, orderBy: { submittedAt: 'asc' } })).map((r) => ({ id: r.classId, termId: r.termId, name: r.class.name, term: r.term.name })) : undefined,
      lessons: can('learning.teach') ? await this.lessons(tx, membershipId) : undefined,
      clock: isStaff(ctx.roles) ? await this.clock(tx, membershipId) : undefined,
      classes: can('students.view.assigned') ? await this.classes(tx, membershipId) : undefined,
      requests: can('requests.answer') ? (await tx.familyRequest.findMany({ where: { AND: [answerable(ctx as SchoolCtx), { status: 'WAITING', sentById: { not: ctx.userId } }] }, orderBy: { id: 'asc' }, include: { student: { select: { fullName: true, class: { select: { name: true } } } } } })).map((r) => ({ id: r.id, kind: r.kind, fullName: r.student.fullName, className: r.student.class?.name ?? null, createdAt: r.createdAt, isNew: !r.seenAt })) : undefined,
      buses: can('transport.view') ? await this.buses(tx) : undefined,
      children: can('students.view.children') || can('students.view.self') ? await this.children(tx, ctx as SchoolCtx) : undefined,
    }));
  }

  /** Trips on the road today, and any that nobody has closed. */
  private async buses(tx: Tx) {
    if (!(await tx.busRoute.count({ where: { isActive: true } }))) return undefined;
    const trips = await tx.busTrip.findMany({ where: { OR: [{ date: day(today()) }, { closedAt: null }] }, include: { route: true, rides: { select: { status: true } } }, orderBy: { startedAt: 'desc' } });
    return trips.map((t) => ({ id: t.id, route: t.route.name, run: t.run, date: iso(t.date), open: !t.closedAt, problem: t.closedAt ? null : t.problem, delay: t.closedAt ? null : t.delayMinutes, aboard: t.rides.filter((r) => r.status === 'ABOARD').length, children: t.rides.length }));
  }
  private async fees(tx: Tx, schoolId: string) {
    const paid = async (from: string) => (await tx.feeEntry.aggregate({ where: { kind: 'PAYMENT', cancelledAt: null, on: { gte: day(from) } }, _sum: { amount: true } }))._sum.amount ?? 0;
    const owed = await owing(tx, schoolId);
    return { today: await paid(today()), month: await paid(`${today().slice(0, 7)}-01`), owed: owed.reduce((n, o) => n + o.owed, 0), students: owed.length };
  }
  /** Counted by the day it was paid. A voucher that is only approved is not spent yet. */
  private async spending(tx: Tx) {
    const paid = async (from: string) => (await tx.voucher.aggregate({ where: { status: 'PAID', paidOn: { gte: day(from), lte: day(today()) } }, _sum: { amount: true } }))._sum.amount ?? 0;
    const open = async (status: 'WAITING' | 'APPROVED') => { const x = await tx.voucher.aggregate({ where: { status }, _sum: { amount: true }, _count: true }); return { count: x._count, amount: x._sum.amount ?? 0 }; };
    return { today: await paid(today()), month: await paid(`${today().slice(0, 7)}-01`), waiting: await open('WAITING'), toPay: await open('APPROVED') };
  }
  private async stock(tx: Tx) {
    const items = await tx.stockItem.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, unit: true, quantity: true, lowAt: true } }), low = items.filter(isLow);
    return { items: items.length, low: low.length, lowest: low.sort((a, b) => a.quantity / a.lowAt - b.quantity / b.lowAt).slice(0, 5), waiting: await tx.purchaseOrder.count({ where: { status: 'WAITING' } }), ordered: await tx.purchaseOrder.count({ where: { status: 'ORDERED' } }) };
  }
  /** Today's registers. On a day the school is closed there is nothing to say. */
  private async registers(tx: Tx, ctx: SchoolCtx) {
    const rules = await rulesOf(tx);
    if (await whyClosed(tx, rules, today())) return undefined;
    const classes = await tx.schoolClass.findMany({ where: { AND: [{ isActive: true, students: { some: { status: 'ACTIVE' } } }, registerClasses(ctx)] }, orderBy: [{ level: 'asc' }, { name: 'asc' }], include: { registers: { where: { date: day(today()) }, include: { marks: { select: { code: true } } } }, teachers: { select: { membershipId: true } } } });
    return {
      date: today(), dueAt: rules.dueAt, overdue: nowTime() >= rules.dueAt, counts: tally(classes.flatMap((c) => c.registers.flatMap((r) => r.marks.map((m) => m.code)))),
      classes: classes.map((c) => ({ id: c.id, name: c.name, sent: c.registers.length > 0, mine: c.teachers.some((t) => t.membershipId === ctx.membershipId) })),
    };
  }
  private async lessons(tx: Tx, membershipId: string) {
    if (await whyClosed(tx, await rulesOf(tx), today())) return undefined;
    const rows = await tx.lesson.findMany({ where: { weekday: weekdayOf(today()), course: { OR: [{ teacherId: membershipId }, { teacherId: null, class: { teachers: { some: { membershipId } } } }] } }, include: { period: true, class: true, course: { include: { subject: true } } }, orderBy: { period: { startsAt: 'asc' } } });
    return rows.map((l) => ({ startsAt: l.period.startsAt, endsAt: l.period.endsAt, className: l.class.name, subject: l.course!.subject.name, room: l.room }));
  }
  private async clock(tx: Tx, membershipId: string) {
    const setUp = await tx.attendanceRules.findFirst({ select: { clockKey: true } });
    if (!setUp?.clockKey) return undefined;
    const row = await tx.staffDay.findUnique({ where: { membershipId_date: { membershipId, date: day(today()) } } });
    return { inAt: row?.inAt ?? null, outAt: row?.outAt ?? null };
  }

  private async term(tx: Tx) {
    const today = new Date(`${iso(new Date())}T00:00:00Z`);
    const current = await tx.term.findFirst({ where: { isCurrent: true }, include: { year: true } });
    const next = await tx.term.findFirst({ where: { startsOn: { gt: today } }, orderBy: { startsOn: 'asc' } });
    const show = (t: NonNullable<typeof next>) => ({ name: t.name, startsOn: iso(t.startsOn), endsOn: iso(t.endsOn) });
    return { current: current && { ...show(current), year: current.year.name }, next: next && show(next), today: iso(today) };
  }

  private async students(tx: Tx, papers: boolean) {
    const classes = await tx.schoolClass.findMany({ where: { isActive: true }, orderBy: [{ level: 'asc' }, { name: 'asc' }], include: { _count: { select: { students: true, teachers: true } } } });
    return {
      total: await tx.student.count({ where: { status: 'ACTIVE' } }),
      newThisMonth: await tx.student.count({ where: { status: 'ACTIVE', admittedOn: { gte: new Date(Date.now() - 30 * DAY), lte: new Date() } } }),
      withoutClass: await tx.student.count({ where: { status: 'ACTIVE', classId: null } }),
      withoutContact: await tx.student.count({ where: { status: 'ACTIVE', contacts: { none: {} } } }),
      withoutParent: await tx.student.count({ where: { status: 'ACTIVE', guardians: { none: {} } } }),
      withoutDocuments: papers ? await tx.student.count({ where: { status: 'ACTIVE', OR: WANTED_DOCUMENTS.map((type) => ({ documents: { none: { type } } })) } }) : 0,
      byClass: classes.map((c) => ({ id: c.id, name: c.name, students: c._count.students, hasTeacher: c._count.teachers > 0 })),
    };
  }

  private async people(tx: Tx, schoolId: string) {
    const members = await tx.membership.findMany({ select: { roles: true, status: true } });
    const active = members.filter((m) => m.status === 'ACTIVE');
    const online = await tx.session.findMany({ where: { schoolId, expiresAt: { gt: new Date() }, lastSeenAt: { gte: new Date(Date.now() - 15 * 60_000) } }, distinct: ['userId'], select: { userId: true } });
    return {
      staff: active.filter((m) => isStaff(m.roles)).length, parents: active.filter((m) => m.roles.includes('PARENT')).length,
      teachers: active.filter((m) => m.roles.includes('TEACHER')).length,
      invited: members.filter((m) => m.status === 'INVITED').length, online: online.length,
    };
  }

  /** People who signed in on each of the last 14 days. Days with none are included, as zero. */
  private async signIns(tx: Tx, schoolId: string) {
    const from = new Date(`${iso(new Date(Date.now() - 13 * DAY))}T00:00:00Z`);
    const rows = await tx.$queryRaw<{ day: string; people: number }[]>`
      SELECT to_char("createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(DISTINCT "actorId")::int AS people
      FROM "AuditLog" WHERE "schoolId" = ${schoolId}::uuid AND action = 'auth.login' AND "createdAt" >= ${from} GROUP BY 1`;
    return Array.from({ length: 14 }, (_, i) => {
      const day = iso(new Date(from.getTime() + i * DAY));
      return { day, people: rows.find((r) => r.day === day)?.people ?? 0 };
    });
  }

  /** A parent's children. For a student, just themselves. */
  private async children(tx: Tx, ctx: SchoolCtx) {
    const students = await tx.student.findMany({
      where: { AND: [{ status: 'ACTIVE' }, myStudents(ctx)] }, orderBy: { fullName: 'asc' },
      include: { photo: { select: { id: true } }, class: { include: { teachers: { where: AT_SCHOOL, include: { membership: { include: { user: true } } } } } } },
    });
    const activities = await familyActivities(tx, students);
    const rules = await rulesOf(tx);
    const mine = { in: students.map((s) => s.id) };
    const counts = await countsBy(tx, { studentId: mine, register: { term: { isCurrent: true } } });
    const cards = await tx.reportCard.findMany({ where: { studentId: mine, issuedAt: { not: null }, term: { year: { isCurrent: true } } }, orderBy: { term: { startsOn: 'desc' } }, select: { id: true, studentId: true, term: { select: { name: true } } } });
    // Fees are for parents to see, not for the child.
    const ages = ctx.permissions.includes('students.view.children') ? await agesOf(tx, students.map((s) => s.id)) : null;
    const parent = ctx.permissions.includes('students.view.children'), now = today();
    const codes = new Map((await tx.registerMark.findMany({ where: { studentId: mine, register: { date: day(now) } }, select: { studentId: true, code: true } })).map((m) => [m.studentId, m.code]));
    const closed = await whyClosed(tx, rules, now), bus = await busOf(tx, students.map((s) => s.id));
    const requests = parent ? await tx.familyRequest.findMany({ where: { sentById: ctx.userId, studentId: mine, OR: [{ status: 'WAITING' }, { answeredAt: { not: null }, answerSeenAt: null }] }, orderBy: { id: 'desc' } }) : [];
    const classIds = { in: students.flatMap((s) => (s.class?.timetableLive ? [s.classId!] : [])) };
    const lessons = closed ? [] : await tx.lesson.findMany({ where: { classId: classIds, weekday: weekdayOf(now) }, include: { period: true, course: { include: { subject: true } } }, orderBy: { period: { startsAt: 'asc' } } });
    const changes = await tx.timetableChange.findMany({ where: { classId: classIds, at: { gte: new Date(Date.now() - 7 * DAY) } }, orderBy: { at: 'desc' } });
    const marked = await tx.submission.findMany({ where: { studentId: mine, markedAt: { gte: new Date(Date.now() - 21 * DAY) }, mark: { not: null }, item: { ...THIS_YEAR, maxMark: { not: null } } }, orderBy: { markedAt: 'desc' }, include: { item: { include: { course: { include: { subject: true } } } } } });
    const rows = [];
    for (const s of students) rows.push({
      today: { closed, code: codes.get(s.id) ?? null }, bus: bus.get(s.id) ?? null,
      requests: requests.filter((r) => r.studentId === s.id).map((r) => ({ id: r.id, kind: r.kind, status: r.status, seen: !!r.seenAt })),
      lessons: lessons.filter((l) => l.classId === s.classId).map((l) => ({ startsAt: l.period.startsAt, endsAt: l.period.endsAt, what: l.course?.subject.name ?? l.label ?? '', room: l.room })),
      changes: changes.filter((c) => c.classId === s.classId).slice(0, 1).map((c) => ({ id: c.id, at: c.at, by: c.by, note: c.note, changes: c.changes as LessonChange[] })),
      marks: marked.filter((m) => m.studentId === s.id).slice(0, 3).map((m) => ({ id: m.itemId, title: m.item.title, subject: m.item.course.subject.name, mark: m.mark!, maxMark: m.item.maxMark! })),
      id: s.id, fullName: s.fullName, admissionNo: s.admissionNo, photoId: s.photo?.id ?? null, className: s.class?.name ?? null, teachers: s.class?.teachers.map((t) => t.membership.user.fullName) ?? [], due: await this.due(tx, s), homework: await this.homework(tx, s),
      attendance: summary(counts.get(s.id) ?? noCounts(), rules), card: cards.find((c) => c.studentId === s.id) ?? null, fees: ages?.get(s.id) ?? null,
      toAnswer: ctx.permissions.includes('students.view.children') ? activities.filter((a) => a.children.some((c) => c.id === s.id && c.waiting)).length : 0,
      joined: activities.filter((a) => a.a.kind !== 'PERMISSION' && !a.a.closedAt && a.children.some((c) => c.id === s.id && c.status === 'YES')).map((a) => ({ id: a.a.id, name: a.a.name, timetable: a.a.timetable })),
    });
    return rows;
  }
  /** Homework and quizzes still to do. Once the day has passed it is not counted: much of it is handed in on paper. */
  private due(tx: Tx, s: { id: string; classId: string | null }) {
    return s.classId ? tx.learningItem.count({ where: this.toDo(s) }) : 0;
  }
  private async homework(tx: Tx, s: { id: string; classId: string | null }) {
    if (!s.classId) return [];
    return (await tx.learningItem.findMany({ where: this.toDo(s), orderBy: { dueOn: 'asc' }, take: 3, include: { course: { include: { subject: true } } } })).map((i) => ({ id: i.id, title: i.title, subject: i.course.subject.name, dueOn: iso(i.dueOn!) }));
  }
  private toDo = (s: { id: string; classId: string | null }): Prisma.LearningItemWhereInput => ({ ...THIS_YEAR, kind: { not: 'LESSON' }, dueOn: { gte: day(today()) }, publishedAt: { not: null }, course: { classId: s.classId! }, work: { none: { studentId: s.id, OR: [{ submittedAt: { not: null } }, { markedAt: { not: null } }] } } });

  private async classes(tx: Tx, membershipId: string) {
    const rows = await tx.schoolClass.findMany({ where: teaches(membershipId), orderBy: { level: 'asc' }, include: { _count: { select: { students: true } } } });
    return rows.map((c) => ({ id: c.id, name: c.name, students: c._count.students }));
  }
}
