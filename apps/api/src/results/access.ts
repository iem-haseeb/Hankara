import { bandOf, DEFAULT_GRADING, placeOf, schemeFor, totalScore, type Band, type Grading, type IssuedCard } from '@hankra/shared';
import type { SchoolCtx } from '../common/context.js';
import type { Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { countsBy } from '../attendance/rules.js';
import { daysHere, daysMarked, noCounts } from '@hankra/shared';
import { AT_SCHOOL, iso, myStudents } from '../students/records.js';

const none = { id: { in: [] as string[] } };
export const approves = (ctx: SchoolCtx) => ctx.permissions.includes('results.approve');
export const records = (ctx: SchoolCtx) => ctx.permissions.includes('results.record');
/** Subjects whose marks someone may see. Teachers have their own subjects, and all subjects of a class they look after. */
export const markedCourses = (ctx: SchoolCtx): Prisma.CourseWhereInput =>
  approves(ctx) ? { schoolId: ctx.school.id } : records(ctx) ? { OR: [{ teacherId: ctx.membershipId }, { class: { teachers: { some: { membershipId: ctx.membershipId } } } }] } : none;
/** Classes whose reports someone may see and write on. */
export const reportClasses = (ctx: SchoolCtx): Prisma.SchoolClassWhereInput =>
  approves(ctx) ? { schoolId: ctx.school.id } : records(ctx) ? { teachers: { some: { membershipId: ctx.membershipId } } } : none;

/** Whose approved report cards someone may open. The office keeps the records, so it sees them all. */
export const cardStudents = (ctx: SchoolCtx): Prisma.StudentWhereInput =>
  (approves(ctx) || ctx.permissions.includes('students.manage') ? { schoolId: ctx.school.id } : { OR: [{ class: reportClasses(ctx) }, myStudents(ctx)] });

export async function gradingOf(tx: Tx): Promise<Grading> {
  const g = await tx.gradingRules.findFirst();
  return g ? { classWeight: g.classWeight, showPosition: g.showPosition, showAverage: g.showAverage, bands: g.bands as Band[], ratings: g.ratings, curricula: g.curricula as Grading['curricula'] } : DEFAULT_GRADING;
}
export async function termFor(tx: Tx, id?: string) {
  const include = { year: { select: { id: true, name: true, isCurrent: true } } } as const;
  if (id) return tx.term.findUniqueOrThrow({ where: { id }, include });
  return (await tx.term.findFirst({ where: { isCurrent: true }, include })) ?? (await tx.term.findFirst({ orderBy: { startsOn: 'desc' }, include }));
}
export type TermRow = NonNullable<Awaited<ReturnType<typeof termFor>>>;

/** This year the class is whoever is in it now. For earlier years it is whoever has marks or a card from it. */
export const inClass = (term: TermRow, classId: string): Prisma.StudentWhereInput => {
  const then = { OR: [{ results: { some: { termId: term.id, course: { classId } } } }, { reportCards: { some: { termId: term.id, classId } } }] };
  return term.year.isCurrent ? { OR: [{ classId, status: 'ACTIVE' }, { reportCards: { some: { termId: term.id, classId, issuedAt: { not: null } } } }] } : then;
};

const COURSES = { orderBy: { subject: { name: 'asc' } }, include: { subject: true, teacher: { include: { user: true } } } } as const;
/** Everything on a class's reports, worked out from the marks as they are now. */
export async function classResults(tx: Tx, term: TermRow, classId: string) {
  const grading = await gradingOf(tx);
  const c = await tx.schoolClass.findUniqueOrThrow({ where: { id: classId }, include: { courses: COURSES, teachers: { where: AT_SCHOOL, include: { membership: { include: { user: true } } } } } });
  const students = await tx.student.findMany({ where: inClass(term, classId), orderBy: { fullName: 'asc' }, include: { photo: { select: { id: true } }, reportCards: { where: { termId: term.id } } } });
  const results = await tx.result.findMany({ where: { termId: term.id, course: { classId }, studentId: { in: students.map((s) => s.id) } } });
  const counts = await countsBy(tx, { register: { termId: term.id }, studentId: { in: students.map((s) => s.id) } });
  const has = (r: (typeof results)[number]) => r.classScore !== null || r.examScore !== null || r.rating !== null || r.comment !== null;
  // A subject nobody has marks in is not taught this term, so it stays off the cards.
  const courses = c.courses.filter((k) => results.some((r) => r.courseId === k.id && has(r)));
  const totals = new Map<string, number | null>(results.map((r) => { const k = courses.find((x) => x.id === r.courseId); return [`${r.courseId}|${r.studentId}`, k?.subject.gradeType === 'SCORE' ? totalScore(r, schemeFor(grading, k.curriculum).classWeight) : null]; }));
  const all = (courseId: string) => students.map((s) => totals.get(`${courseId}|${s.id}`)).filter((t) => t !== null && t !== undefined);

  const rows = students.map((s) => {
    const subjects = courses.map((k) => {
      const r = results.find((x) => x.courseId === k.id && x.studentId === s.id);
      const total = totals.get(`${k.id}|${s.id}`) ?? null;
      const band = total === null ? null : bandOf(total, schemeFor(grading, k.curriculum).bands);
      return { courseId: k.id, subject: k.subject.name, gradeType: k.subject.gradeType, teacher: k.teacher?.user.fullName ?? null, classScore: r?.classScore ?? null, examScore: r?.examScore ?? null, total, grade: band?.grade ?? null, remark: k.subject.gradeType === 'RATING' ? (r?.rating ?? null) : (band?.remark ?? null), place: total === null ? null : placeOf(total, all(k.id)), comment: r?.comment ?? null, curriculum: k.curriculum && grading.curricula[k.curriculum] ? k.curriculum : null };
    });
    const scored = subjects.flatMap((x) => (x.total === null ? [] : [x.total]));
    const a = counts.get(s.id) ?? noCounts();
    return { student: s, card: s.reportCards[0] ?? null, subjects, average: scored.length ? Math.round((scored.reduce((n, x) => n + x, 0) / scored.length) * 10) / 10 : null, attendance: { here: daysHere(a), marked: daysMarked(a) } };
  });
  const averages = rows.flatMap((r) => (r.average === null ? [] : [r.average]));
  return { grading, class: c, courses, rows: rows.map((r) => ({ ...r, place: r.average === null ? null : placeOf(r.average, averages) })), teachers: c.teachers.map((t) => t.membership.user.fullName) };
}

/** Turns those results into the cards families get. Places are left out unless the school shows them. */
export async function makeCards(tx: Tx, term: TermRow, classId: string, by: string): Promise<{ studentId: string; card: IssuedCard }[]> {
  const r = await classResults(tx, term, classId);
  const school = await tx.school.findFirstOrThrow();
  const next = await tx.term.findFirst({ where: { startsOn: { gt: term.endsOn } }, orderBy: { startsOn: 'asc' } });
  const { classWeight, bands, showPosition, curricula } = r.grading;
  return r.rows.map((x) => ({ studentId: x.student.id, card: {
    school: { name: school.name, motto: school.motto, address: school.address, phone: school.phone, email: school.email },
    student: { id: x.student.id, fullName: x.student.fullName, admissionNo: x.student.admissionNo }, className: r.class.name, term: term.name, year: term.year.name, termEnds: iso(term.endsOn), nextTerm: next ? iso(next.startsOn) : null,
    subjects: x.subjects.map(({ courseId: _, gradeType: __, ...s }) => ({ ...s, place: showPosition ? s.place : null })),
    average: x.average, place: showPosition ? x.place : null, classSize: r.rows.length, grading: { classWeight, bands, curricula }, attendance: x.attendance,
    comments: { conduct: x.card?.conduct ?? null, attitude: x.card?.attitude ?? null, interest: x.card?.interest ?? null, teacherRemark: x.card?.teacherRemark ?? null, headRemark: x.card?.headRemark ?? null },
    teachers: r.teachers, approvedBy: by, approvedOn: iso(new Date()),
  } }));
}
