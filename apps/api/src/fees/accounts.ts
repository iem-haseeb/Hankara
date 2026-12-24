import { ageing, effect, type Ageing, type Debt, type FeeEntry } from '@hankra/shared';
import type { SchoolCtx } from '../common/context.js';
import type { Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { iso, today } from '../students/records.js';

/** The office, and a child's own parents. Never the child, and never a teacher. */
export const feeStudents = (ctx: SchoolCtx): Prisma.StudentWhereInput =>
  ctx.permissions.includes('fees.view') ? { schoolId: ctx.school.id }
    : ctx.permissions.includes('students.view.children') ? { guardians: { some: { membershipId: ctx.membershipId } } } : { id: { in: [] } };

/** Families see the lines, but not which member of staff wrote them or the office's notes. */
export const show = (e: Prisma.FeeEntryModel, staff: boolean): FeeEntry => ({
  id: e.id, termId: e.termId, kind: e.kind, label: e.label, amount: e.amount, on: iso(e.on), note: staff ? e.note : null, by: staff ? e.recordedBy : '', cancelled: !!e.cancelledAt, cancelledWhy: staff ? e.cancelledWhy : null, cancelledBy: staff ? e.cancelledBy : null,
  payment: e.method && e.receiptNo ? { method: e.method, reference: e.reference, payer: e.payer, receiptNo: e.receiptNo } : null,
});
export const balanceOf = (rows: Prisma.FeeEntryModel[]) => rows.reduce((n, e) => n + effect({ ...e, cancelled: !!e.cancelledAt }), 0);

/** The day each term's fees are due. Until the office sets one, that is the first day of term. */
export async function dueDays(tx: Tx) {
  return new Map((await tx.term.findMany({ select: { id: true, startsOn: true, feesDueOn: true } })).map((t) => [t.id, iso(t.feesDueOn ?? t.startsOn)]));
}

/** What each of these students owes, and how late it is. */
export async function agesOf(tx: Tx, studentIds: string[], on = today()): Promise<Map<string, Ageing>> {
  const due = await dueDays(tx), rows = new Map<string, Debt[]>(studentIds.map((id) => [id, []]));
  for (const e of await tx.feeEntry.findMany({ where: { studentId: { in: studentIds }, cancelledAt: null }, select: { studentId: true, termId: true, kind: true, amount: true, on: true } }))
    rows.get(e.studentId)!.push({ termId: e.termId, kind: e.kind, amount: e.amount, on: iso(e.on), dueOn: due.get(e.termId)! });
  return new Map([...rows].map(([id, list]) => [id, ageing(list, on)]));
}

/** Everyone with something left to pay, worked out in the database so that years of settled accounts are never loaded. */
export async function owing(tx: Tx, schoolId: string): Promise<{ id: string; owed: number }[]> {
  return tx.$queryRaw`SELECT "studentId" AS id, SUM(CASE WHEN "kind" IN ('DISCOUNT', 'PAYMENT') THEN -"amount" ELSE "amount" END)::int AS owed
    FROM "FeeEntry" WHERE "schoolId" = ${schoolId}::uuid AND "cancelledAt" IS NULL GROUP BY 1 HAVING SUM(CASE WHEN "kind" IN ('DISCOUNT', 'PAYMENT') THEN -"amount" ELSE "amount" END) > 0`;
}
/** One at a time per school: prices, bills and bulk charges must not change under each other. */
export const lockBilling = (tx: Tx, schoolId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`billing:${schoolId}`}, 0))`;
