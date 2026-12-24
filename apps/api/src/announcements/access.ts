import { isStaff } from '@hankra/shared';
import type { SchoolCtx } from '../common/context.js';
import type { Prisma } from '../generated/prisma/client.js';
import { day, today } from '../students/records.js';

/** Still on show: not taken back, and its last day has not passed. */
export const LIVE = () => ({ withdrawnAt: null, OR: [{ expiresOn: null }, { expiresOn: { gte: day(today()) } }] }) satisfies Prisma.AnnouncementWhereInput;

/** Meant for this person, as a parent, a student or a member of staff. What is only for some parents is not shown to the students. */
export function addressedTo(ctx: SchoolCtx): Prisma.AnnouncementWhereInput {
  const parent = ctx.permissions.includes('students.view.children'), student = ctx.permissions.includes('students.view.self');
  const mine: Prisma.StudentWhereInput[] = [
    ...(parent ? [{ guardians: { some: { membershipId: ctx.membershipId } } }] : []),
    ...(student ? [{ account: { id: ctx.membershipId } }] : []),
  ];
  const child = { status: 'ACTIVE' as const, OR: mine };
  return { OR: [
    { id: { in: [] } },
    ...(isStaff(ctx.roles) ? [{ staffToo: true }] : []),
    ...(mine.length ? [{ audience: 'ALL' as const, school: { students: { some: child } } }, { audience: 'CLASSES' as const, classes: { some: { class: { students: { some: child } } } } }] : []),
    ...(parent ? [{ audience: 'STUDENTS' as const, students: { some: { student: { guardians: { some: { membershipId: ctx.membershipId } } } } } }] : []),
  ] };
}
/** What someone may open. Those who send announcements see every one, also after it was taken back. */
export const forMe = (ctx: SchoolCtx): Prisma.AnnouncementWhereInput => (ctx.permissions.includes('announcements.send') ? { schoolId: ctx.school.id } : { AND: [{ withdrawnAt: null }, addressedTo(ctx)] });
