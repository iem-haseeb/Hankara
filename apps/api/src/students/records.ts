import { formatAdmissionNo } from '@hankra/shared';
import type { SchoolCtx } from '../common/context.js';
import type { Tx } from '../db/db.service.js';
import type { Prisma, StudentEventType } from '../generated/prisma/client.js';

export const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const isoOrNull = (d: Date | null) => (d ? iso(d) : null);
export const today = () => iso(new Date());
/** Compares names without caring about case or extra spaces. */
export const sameName = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Leaves out people who have been deactivated. */
export const AT_SCHOOL = { membership: { status: { not: 'DEACTIVATED' } } } as const;
/** Classes someone looks after, or teaches a subject in. */
export const teaches = (membershipId: string) => ({ OR: [{ teachers: { some: { membershipId } } }, { courses: { some: { teacherId: membershipId } } }] }) satisfies Prisma.SchoolClassWhereInput;

/** The students this person may see. Every student-related query in later milestones must start from this. */
export function visibleStudents(ctx: SchoolCtx): Prisma.StudentWhereInput {
  // Spelled out, because Prisma skips an empty filter inside an OR.
  if (ctx.permissions.includes('students.view.all')) return { schoolId: ctx.school.id };
  const OR: Prisma.StudentWhereInput[] = [];
  if (ctx.permissions.includes('students.view.assigned')) OR.push({ class: teaches(ctx.membershipId) });
  return { OR: [...OR, myStudents(ctx)] };
}
/** A parent's own children, or a student's own record. For everyone else this finds nobody. */
export function myStudents(ctx: SchoolCtx): Prisma.StudentWhereInput {
  const OR: Prisma.StudentWhereInput[] = [];
  if (ctx.permissions.includes('students.view.children')) OR.push({ guardians: { some: { membershipId: ctx.membershipId } } });
  if (ctx.permissions.includes('students.view.self')) OR.push({ accountId: ctx.membershipId });
  // Never an empty OR: inside an AND, Prisma drops it and matches everyone.
  return OR.length ? { OR } : { id: { in: [] } };
}
/** Someone who has left can no longer sign in. The office can switch it on again if they come back. */
export async function closeAccounts(tx: Tx, schoolId: string, studentIds: string[]) {
  const accounts = await tx.membership.findMany({ where: { student: { id: { in: studentIds } } }, select: { id: true, userId: true } });
  if (!accounts.length) return;
  await tx.membership.updateMany({ where: { id: { in: accounts.map((a) => a.id) } }, data: { status: 'DEACTIVATED' } });
  await tx.session.deleteMany({ where: { schoolId, userId: { in: accounts.map((a) => a.userId) } } });
}

/** Anything that hands out numbers or moves students waits its turn here, one at a time per school. */
export async function lockStudents(tx: Tx, schoolId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`students:${schoolId}`}, 0))`;
}

/** The next free admission numbers, one for each admission year given. Call lockStudents first. */
export async function nextNumbers(tx: Tx, schoolId: string, years: (string | undefined)[], alsoTaken: Iterable<string> = []) {
  const school = await tx.school.findUniqueOrThrow({ where: { id: schoolId } });
  const taken = new Set([...alsoTaken, ...(await tx.student.findMany({ select: { admissionNo: true } })).map((s) => s.admissionNo)]);
  let n = school.admissionNext;
  const out = years.map((year) => {
    let no = formatAdmissionNo(school, n++, year);
    while (taken.has(no)) no = formatAdmissionNo(school, n++, year);
    taken.add(no);
    return no;
  });
  await tx.school.update({ where: { id: schoolId }, data: { admissionNext: n } });
  return out;
}

export const currentYearId = async (tx: Tx) => (await tx.academicYear.findFirst({ where: { isCurrent: true }, select: { id: true } }))?.id ?? null;

export type NewEvent = { studentId: string; type: StudentEventType; on: string; yearId: string | null; fromClassId?: string | null; toClassId?: string | null; note?: string | null };
export const eventRow = (ctx: SchoolCtx, e: NewEvent) => ({ ...e, on: day(e.on), schoolId: ctx.school.id, actorName: ctx.fullName });

/** The same person is one contact, however many children they have here: same name, and same phone or email. */
export type ContactInput = { fullName: string; phone: string | null; altPhone?: string | null; email: string | null };
export const contactKeys = (c: ContactInput) => [c.phone && `${sameName(c.fullName)}|${c.phone}`, c.email && `${sameName(c.fullName)}|${c.email.toLowerCase()}`].filter((k): k is string => !!k);
