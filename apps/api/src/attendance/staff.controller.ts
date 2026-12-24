import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { clockSchema, dayParam, daySchema, isStaff, monthSchema, ROLES, STAFF_AWAY, staffDaySchema } from '@hankra/shared';
import type { Response } from 'express';
import { toDataURL } from 'qrcode';
import type { z } from 'zod';
import { audit, diff } from '../audit/audit.js';
import { Can, Public, SignedIn } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { keyedHash, newToken, sha256 } from '../common/crypto.js';
import { xlsxFile } from '../common/files.js';
import { zod } from '../common/zod.pipe.js';
import { config } from '../config.js';
import { Db, type Tx } from '../db/db.service.js';
import type { StaffDay } from '../generated/prisma/client.js';
import { day, iso, today } from '../students/records.js';
import { writeXlsx } from '../students/spreadsheet.js';
import { checkDate, latestSchoolDay, monthEnds, nowTime, openDays, rulesOf, whyClosed } from './rules.js';

/** The code on the gate screen changes this often. A phone gets a little longer, to open its browser. */
const EVERY = 30_000, STILL_GOOD = 4;
const TWICE = 5; // Minutes. A second scan straight away is a mistake, not someone going home.
const STAFF_ROLES = ROLES.filter((r) => isStaff([r]));
const codeAt = (schoolId: string, key: string, slot: number) => keyedHash(`clock|${schoolId}|${key}|${slot}`).slice(0, 24);
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

@Controller('staff-attendance')
export class StaffAttendanceController {
  constructor(private readonly db: Db) {}

  // ---- Everyone, for themselves ----

  @Post('clock') @SignedIn()
  clock(@CurrentSchool() ctx: SchoolCtx, @Body(zod(clockSchema)) { code }: z.output<typeof clockSchema>) {
    if (!isStaff(ctx.roles)) throw new ForbiddenException('Only staff sign in at the gate');
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      const key = (await tx.attendanceRules.findUnique({ where: { schoolId } }))?.clockKey;
      const slot = Math.floor(Date.now() / EVERY);
      if (!key || !Array.from({ length: STILL_GOOD }, (_, i) => codeAt(schoolId, key, slot - i)).includes(code)) throw new BadRequestException('This code has expired. Scan the screen at the gate again.');
      const at = nowTime(), id = { membershipId: ctx.membershipId, date: day(today()) };
      const { count } = await tx.staffDay.createMany({ data: [{ ...id, schoolId, inAt: at }], skipDuplicates: true });
      if (count) return { did: 'in' as const, at };
      const row = await tx.staffDay.findUniqueOrThrow({ where: { membershipId_date: id } });
      if (!row.inAt) { await tx.staffDay.update({ where: { membershipId_date: id }, data: { inAt: at, away: null, byHand: null } }); return { did: 'in' as const, at }; }
      if (minutes(at) - minutes(row.inAt) < TWICE) return { did: 'already' as const, at: row.inAt };
      await tx.staffDay.update({ where: { membershipId_date: id }, data: { outAt: at } });
      return { did: 'out' as const, at };
    });
  }
  @Get('mine') @SignedIn()
  mine(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rules = await rulesOf(tx);
      const rows = await tx.staffDay.findMany({ where: { membershipId: ctx.membershipId, date: { gte: day(iso(new Date(Date.now() - 31 * 86_400_000))) } }, orderBy: { date: 'desc' } });
      return { today: today(), startAt: rules.staffStartAt, days: rows.map((r) => show(r, rules.staffStartAt)) };
    });
  }

  // ---- The screen at the gate ----

  /** Makes a new secret link. A link that got out stops working as soon as the next one is made. */
  @Post('screen') @Can('staff.manage', 'users.manage')
  newScreen(@CurrentSchool() ctx: SchoolCtx) {
    const schoolId = ctx.school.id, key = newToken();
    return this.db.forSchool(schoolId, async (tx) => {
      const clockKey = sha256(key);
      await tx.attendanceRules.upsert({ where: { schoolId }, update: { clockKey }, create: { schoolId, clockKey } });
      await audit(tx, { schoolId, actor: ctx, action: 'staff.clock_screen_made', entity: 'School', entityId: schoolId });
      return { path: `/clock-screen/${schoolId}/${key}` };
    });
  }
  @Delete('screen') @Can('staff.manage', 'users.manage') @HttpCode(204)
  async closeScreen(@CurrentSchool() ctx: SchoolCtx) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      await tx.attendanceRules.updateMany({ data: { clockKey: null } });
      await audit(tx, { schoolId, actor: ctx, action: 'staff.clock_screen_closed', entity: 'School', entityId: schoolId });
    });
  }
  /** For a tablet at the gate, which nobody is signed in to. It shows a code and the time, and no names. */
  @Get('screen/:schoolId/:key') @Public()
  async screen(@Param('schoolId', ParseUUIDPipe) schoolId: string, @Param('key') key: string) {
    const name = await this.db.forSchool(schoolId, async (tx) => ((await tx.attendanceRules.findFirst({ where: { clockKey: sha256(key) } })) ? (await tx.school.findUniqueOrThrow({ where: { id: schoolId } })).name : null));
    if (!name) throw new NotFoundException('This link no longer works. Ask the office for a new one.');
    const code = codeAt(schoolId, sha256(key), Math.floor(Date.now() / EVERY));
    return { school: name, qr: await toDataURL(`${config.WEB_ORIGIN}/clock?code=${code}`, { width: 640, margin: 2 }), nextIn: EVERY - (Date.now() % EVERY) };
  }

  // ---- For HR ----

  @Get('day') @Can('staff.view')
  day(@CurrentSchool() ctx: SchoolCtx, @Query(zod(daySchema)) q: z.output<typeof daySchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rules = await rulesOf(tx);
      const date = q.date ?? (await latestSchoolDay(tx, rules));
      const staff = await this.staff(tx);
      const rows = new Map((await tx.staffDay.findMany({ where: { date: day(date) } })).map((r) => [r.membershipId, r]));
      const setUp = await tx.attendanceRules.findUnique({ where: { schoolId: ctx.school.id } });
      return { date, today: today(), closed: await whyClosed(tx, rules, date), startAt: rules.staffStartAt, screen: !!setUp?.clockKey, staff: staff.map((p) => { const r = rows.get(p.id); return { ...p, day: r ? show(r, rules.staffStartAt) : null, canChange: this.mayChange(ctx, p.id) }; }) };
    });
  }
  @Put(':membershipId/:date') @Can('staff.manage') @HttpCode(204)
  async set(@CurrentSchool() ctx: SchoolCtx, @Param('membershipId', ParseUUIDPipe) membershipId: string, @Param('date', zod(dayParam)) date: string, @Body(zod(staffDaySchema)) dto: z.output<typeof staffDaySchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const who = (await this.staff(tx)).find((p) => p.id === membershipId);
      if (!who) throw new NotFoundException('Staff member not found');
      if (!this.mayChange(ctx, membershipId)) throw new ForbiddenException('Someone else must change your own times');
      // Leave is often known ahead. Hours are not.
      if (dto.away !== 'LEAVE' && dto.away !== 'DUTY') checkDate(date);
      const id = { membershipId, date: day(date) };
      const before = await tx.staffDay.findUnique({ where: { membershipId_date: id } });
      if (!dto.inAt && !dto.away) await tx.staffDay.deleteMany({ where: id });
      else await tx.staffDay.upsert({ where: { membershipId_date: id }, update: { ...dto, byHand: ctx.fullName }, create: { ...id, ...dto, schoolId, byHand: ctx.fullName } });
      const { note: _, ...told } = dto; // The note may say why someone was ill.
      await audit(tx, { schoolId, actor: ctx, action: 'staff.day_updated', entity: 'Membership', entityId: membershipId, detail: { person: who.fullName, date, ...diff({ inAt: before?.inAt, outAt: before?.outAt, away: before?.away }, told) } });
    });
  }
  @Get('month') @Can('staff.view')
  async month(@CurrentSchool() ctx: SchoolCtx, @Query(zod(monthSchema)) q: z.output<typeof monthSchema>, @Res({ passthrough: true }) res: Response) {
    const out = await this.db.forSchool(ctx.school.id, async (tx) => {
      const rules = await rulesOf(tx);
      const { from, to } = monthEnds(q.month);
      const days = await openDays(tx, rules, from, to < today() ? to : today());
      const rows = await tx.staffDay.findMany({ where: { date: { gte: day(from), lte: day(to) } } });
      return { month: q.month, workingDays: days.length, staff: (await this.staff(tx)).map((p) => {
        const own = rows.filter((r) => r.membershipId === p.id).map((r) => show(r, rules.staffStartAt));
        const expected = days.filter((d) => !p.startedOn || p.startedOn <= d);
        const count = (a: string) => own.filter((r) => r.away === a).length;
        return { ...p, present: own.filter((r) => r.inAt).length, late: own.filter((r) => r.late).length, leave: count('LEAVE'), sick: count('SICK'), duty: count('DUTY'), absent: count('ABSENT'), noRecord: expected.filter((d) => !own.some((r) => r.date === d)).length };
      }) };
    });
    if (q.format === 'json') return out;
    const cols = [['present', 'Days in'], ['late', 'Late'], ['leave', STAFF_AWAY.LEAVE], ['sick', STAFF_AWAY.SICK], ['duty', STAFF_AWAY.DUTY], ['absent', STAFF_AWAY.ABSENT], ['noRecord', 'No record']] as const;
    return xlsxFile(res, `staff-attendance-${q.month}.xlsx`, writeXlsx([{ name: q.month, columns: [{ label: 'Name', width: 28 }, { label: 'Job', width: 24 }, ...cols.map(([, label]) => ({ label }))], rows: out.staff.map((p) => [p.fullName, p.jobTitle ?? '', ...cols.map(([k]) => String(p[k]))]) }]));
  }

  private readonly mayChange = (ctx: SchoolCtx, id: string) => ctx.permissions.includes('staff.manage') && (id !== ctx.membershipId || ctx.roles.includes('PROPRIETOR'));
  private async staff(tx: Tx) {
    const rows = await tx.membership.findMany({ where: { status: 'ACTIVE', roles: { hasSome: STAFF_ROLES } }, orderBy: { user: { fullName: 'asc' } }, include: { user: { select: { fullName: true } }, staff: { select: { jobTitle: true, startedOn: true } }, photo: { select: { id: true } } } });
    return rows.map((m) => ({ id: m.id, fullName: m.user.fullName, jobTitle: m.staff?.jobTitle ?? null, photoId: m.photo?.id ?? null, startedOn: m.staff?.startedOn ? iso(m.staff.startedOn) : null }));
  }
}
const show = (r: StaffDay, startAt: string) => ({ date: iso(r.date), inAt: r.inAt, outAt: r.outAt, away: r.away, note: r.note, byHand: r.byHand, late: !!r.inAt && r.inAt > startAt });
