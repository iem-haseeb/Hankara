import { lastDay } from '@hankra/shared';
import type { SchoolCtx } from '../common/context.js';
import type { Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { isoOrNull, myStudents, teaches, today } from '../students/records.js';

export const SHOW = { classes: { include: { class: { select: { name: true, level: true } } }, orderBy: { class: { level: 'asc' } } }, leader: { select: { id: true, user: { select: { fullName: true } } } } } as const satisfies Prisma.ActivityInclude;
export type Row = Prisma.ActivityGetPayload<{ include: typeof SHOW }>;

export const dates = (a: Pick<Row, 'startsOn' | 'endsOn' | 'replyBy'>) => ({ startsOn: isoOrNull(a.startsOn), endsOn: isoOrNull(a.endsOn), replyBy: isoOrNull(a.replyBy) });
/** Whether families can still answer. */
export function isOpen(a: Pick<Row, 'kind' | 'closedAt' | 'startsOn' | 'endsOn' | 'replyBy'>) {
  const last = lastDay({ kind: a.kind, ...dates(a) });
  return !a.closedAt && (!last || last >= today());
}
export const isFor = (a: Row, s: { classId: string | null; status: string }) => s.status === 'ACTIVE' && (!a.classes.length || a.classes.some((c) => c.classId === s.classId));
export const invited = (a: { classes: { classId: string }[] }): Prisma.StudentWhereInput => ({ status: 'ACTIVE', ...(a.classes.length ? { classId: { in: a.classes.map((c) => c.classId) } } : {}) });
/** Said yes before the school changed the details. */
export const isStale = (a: Pick<Row, 'changedAt'>, r: { at: Date; status: string } | undefined) => !!a.changedAt && r?.status === 'YES' && r.at < a.changedAt;

/** The office runs everything. A teacher runs what they lead or started. */
export const mayRun = (ctx: SchoolCtx, a: Pick<Row, 'leaderId' | 'createdById'>) =>
  ctx.permissions.includes('activities.manage') || (ctx.permissions.includes('activities.run') && (a.leaderId === ctx.membershipId || a.createdById === ctx.userId));

const never = { id: { in: [] as string[] } };
/** The same rule as a filter. */
export const runs = (ctx: SchoolCtx): Prisma.ActivityWhereInput =>
  ctx.permissions.includes('activities.manage') ? { schoolId: ctx.school.id } : ctx.permissions.includes('activities.run') ? { OR: [{ leaderId: ctx.membershipId }, { createdById: ctx.userId }] } : never;
/** Teachers see what concerns their classes or the whole school, and what they run themselves. */
export const staffActivities = (ctx: SchoolCtx): Prisma.ActivityWhereInput =>
  ctx.permissions.includes('activities.manage') || !ctx.permissions.includes('activities.run') ? runs(ctx) : { OR: [runs(ctx), { classes: { none: {} } }, { classes: { some: { class: teaches(ctx.membershipId) } } }] };
export const familySees = (ctx: SchoolCtx): Prisma.ActivityWhereInput => {
  if (!ctx.permissions.includes('students.view.children') && !ctx.permissions.includes('students.view.self')) return never;
  const mine = myStudents(ctx), here = { AND: [{ status: 'ACTIVE' as const }, mine] };
  return { AND: [ctx.permissions.includes('students.view.children') ? { schoolId: ctx.school.id } : { kind: { not: 'PERMISSION' } }, { OR: [{ classes: { none: {} } }, { classes: { some: { class: { students: { some: here } } } } }, { replies: { some: { student: mine } } }] }] };
};

type Child = { id: string; fullName: string; classId: string | null; status: string };
/** Everything a family can answer or has answered, with where each child stands. */
export async function familyActivities(tx: Tx, students: Child[]) {
  const ids = students.map((s) => s.id);
  if (!ids.length) return [];
  const rows = await tx.activity.findMany({
    where: { OR: [{ closedAt: null, classes: { none: {} } }, { closedAt: null, classes: { some: { classId: { in: students.flatMap((s) => s.classId ?? []) } } } }, { replies: { some: { studentId: { in: ids } } } }] },
    orderBy: { id: 'desc' }, include: { ...SHOW, replies: { where: { studentId: { in: ids } } } },
  });
  return rows.map((a) => {
    const open = isOpen(a);
    const children = students.flatMap((s) => {
      const r = a.replies.find((x) => x.studentId === s.id);
      if (s.status !== 'ACTIVE' || (!r && (!open || !isFor(a, s)))) return [];
      return [{ id: s.id, fullName: s.fullName, status: r?.status ?? null, note: r?.note ?? null, by: r?.by ?? null, at: r?.at ?? null, stale: isStale(a, r), waiting: open && (r ? r.status === 'ASKED' || isStale(a, r) : a.askAll) }];
    });
    return { a, open, children };
  }).filter((x) => x.children.length);
}
