import { BadRequestException } from '@nestjs/common';
import { ATTENDANCE, attendanceRate, daysHere, daysMarked, DEFAULT_ATTENDANCE, FLAG_AFTER, noCounts, weekdayOf, type AttendanceCode, type AttendanceRules, type Counts } from '@hankra/shared';
import type { SchoolCtx } from '../common/context.js';
import type { Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { day, iso, myStudents, today } from '../students/records.js';

export const nowTime = () => new Date().toISOString().slice(11, 16); // Ghana keeps UTC all year.

export async function rulesOf(tx: Tx): Promise<AttendanceRules> {
  const r = await tx.attendanceRules.findFirst({ omit: { schoolId: true, clockKey: true } });
  return r ?? DEFAULT_ATTENDANCE;
}

/** Every day the school is open between two dates, both included. Holidays, weekends and the weeks between terms are left out. */
export async function openDays(tx: Tx, rules: AttendanceRules, from: string, to: string): Promise<string[]> {
  const span = { startsOn: { lte: day(to) }, endsOn: { gte: day(from) } };
  const [terms, closed] = [await tx.term.findMany({ where: span }), await tx.closure.findMany({ where: span })];
  const within = (d: string, list: { startsOn: Date; endsOn: Date }[]) => list.some((x) => iso(x.startsOn) <= d && d <= iso(x.endsOn));
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) {
    const d = iso(new Date(t));
    if (rules.schoolDays.includes(weekdayOf(d)) && within(d, terms) && !within(d, closed)) out.push(d);
  }
  return out;
}
/** Why there is no register on a day, or null when there should be one. */
export async function whyClosed(tx: Tx, rules: AttendanceRules, date: string): Promise<string | null> {
  const term = await tx.term.findFirst({ where: { startsOn: { lte: day(date) }, endsOn: { gte: day(date) } } });
  if (!term) return 'This day is outside the school terms';
  const holiday = await tx.closure.findFirst({ where: { startsOn: { lte: day(date) }, endsOn: { gte: day(date) } } });
  if (holiday) return `The school is closed: ${holiday.name}`;
  return rules.schoolDays.includes(weekdayOf(date)) ? null : 'This is not a school day';
}
/** Today when the school is open, otherwise the last day it was. */
export async function latestSchoolDay(tx: Tx, rules: AttendanceRules) {
  const now = today();
  const last = await tx.term.findFirst({ where: { startsOn: { lte: day(now) } }, orderBy: { startsOn: 'desc' } });
  if (!last) return now;
  const end = iso(last.endsOn) < now ? iso(last.endsOn) : now;
  const from = iso(new Date(Math.max(+last.startsOn, Date.parse(end) - 40 * 86_400_000)));
  return (await openDays(tx, rules, from, end)).at(-1) ?? now;
}

/** Classes whose registers someone may see: all of them, or the ones they are the class teacher of. */
export const registerClasses = (ctx: SchoolCtx): Prisma.SchoolClassWhereInput =>
  ctx.permissions.includes('attendance.view.all') ? { schoolId: ctx.school.id }
    : ctx.permissions.includes('attendance.record') ? { teachers: { some: { membershipId: ctx.membershipId } } } : { id: { in: [] } };
export const canMark = (ctx: SchoolCtx, teacherIds: string[]) =>
  ctx.permissions.includes('attendance.record') && (ctx.permissions.includes('attendance.view.all') || teacherIds.includes(ctx.membershipId));
/** Students whose attendance someone may see. */
export const attendanceStudents = (ctx: SchoolCtx): Prisma.StudentWhereInput =>
  ctx.permissions.includes('attendance.view.all') ? { schoolId: ctx.school.id }
    : { OR: [...(ctx.permissions.includes('attendance.record') ? [{ class: registerClasses(ctx) }] : []), myStudents(ctx)] };

export async function countsBy(tx: Tx, where: Prisma.RegisterMarkWhereInput): Promise<Map<string, Counts>> {
  const rows = await tx.registerMark.groupBy({ by: ['studentId', 'code'], where, _count: { _all: true } });
  const out = new Map<string, Counts>();
  for (const r of rows) { const c = out.get(r.studentId) ?? noCounts(); c[r.code] = r._count._all; out.set(r.studentId, c); }
  return out;
}
export const tally = (codes: AttendanceCode[]) => { const c = noCounts(); for (const k of codes) c[k]++; return c; };
export const isLow = (c: Counts, rules: AttendanceRules) => daysMarked(c) >= FLAG_AFTER && (attendanceRate(c) ?? 100) < rules.flagBelow;
export const summary = (c: Counts, rules: AttendanceRules) => ({ counts: c, here: daysHere(c), marked: daysMarked(c), rate: attendanceRate(c), low: isLow(c, rules) });
export const codeName = (c: AttendanceCode) => ATTENDANCE[c].label;

export function checkDate(date: string) {
  if (date > today()) throw new BadRequestException('This day has not come yet');
}
export const monthEnds = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return { from: `${month}-01`, to: iso(new Date(Date.UTC(y, m, 0))) };
};
export const longDay = (date: string) => day(date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
