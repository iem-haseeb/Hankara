import type { SchoolCtx } from '../common/context.js';
import type { Prisma } from '../generated/prisma/client.js';

export const mayAnswer = (ctx: SchoolCtx) => ctx.permissions.includes('requests.answer');
/** The office answers for every child, a class teacher for their own class. */
export const answerable = (ctx: SchoolCtx): Prisma.FamilyRequestWhereInput =>
  !mayAnswer(ctx) ? { id: { in: [] } } : ctx.permissions.includes('students.view.all') ? { schoolId: ctx.school.id } : { student: { class: { teachers: { some: { membershipId: ctx.membershipId } } } } };
