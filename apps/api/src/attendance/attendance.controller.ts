import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { absenceSchema, ATTENDANCE, attendanceRulesSchema, closureSchema, CODES, dayParam, daySchema, monthSchema, noCounts, registerSchema, type AttendanceCode } from '@hankra/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { audit, diff } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { xlsxFile } from '../common/files.js';
import { zod } from '../common/zod.pipe.js';
import { Db, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { familiesOf, forget, notify } from '../notices/notices.js';
import { day, iso, myStudents, today } from '../students/records.js';
import { writeXlsx } from '../students/spreadsheet.js';
import { attendanceStudents, canMark, checkDate, countsBy, latestSchoolDay, longDay, monthEnds, nowTime, openDays, registerClasses, rulesOf, summary, tally, whyClosed } from './rules.js';

const STAFF = ['attendance.view.all', 'attendance.record'] as const;
const FAMILY = ['students.view.children', 'students.view.self'] as const;
const NOTES = ['students.view.children', 'attendance.record', 'students.manage'] as const;
const PUPIL = { id: true, fullName: true, admissionNo: true, photo: { select: { id: true } } } as const;
const pupil = (s: Prisma.StudentGetPayload<{ select: typeof PUPIL }>) => ({ id: s.id, fullName: s.fullName, admissionNo: s.admissionNo, photoId: s.photo?.id ?? null });
const noteLink = (studentId: string, date: string) => `/attendance?child=${studentId}&day=${date}`;
type Note = Prisma.AbsenceNoteGetPayload<object>;
const note = (n: Note) => ({ id: n.id, startsOn: iso(n.startsOn), endsOn: iso(n.endsOn), ill: n.ill, reason: n.reason, by: n.createdBy });

@Controller('attendance')
export class AttendanceController {
  constructor(private readonly db: Db) {}

  // ---- Rules and holidays ----

  @Get('rules') @Can(...STAFF, 'academics.manage', 'staff.view')
  rules(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => ({
      ...(await rulesOf(tx)), closures: (await tx.closure.findMany({ orderBy: { startsOn: 'desc' }, take: 100 })).map((c) => ({ id: c.id, name: c.name, startsOn: iso(c.startsOn), endsOn: iso(c.endsOn) })),
    }));
  }
  @Put('rules') @Can('academics.manage') @HttpCode(204)
  async setRules(@CurrentSchool() ctx: SchoolCtx, @Body(zod(attendanceRulesSchema)) dto: z.output<typeof attendanceRulesSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const before = await rulesOf(tx);
      await tx.attendanceRules.upsert({ where: { schoolId }, update: dto, create: { ...dto, schoolId } });
      await audit(tx, { schoolId, actor: ctx, action: 'attendance.rules_updated', entity: 'School', entityId: schoolId, detail: diff(before, dto) });
    });
  }
  @Post('closures') @Can('academics.manage')
  addClosure(@CurrentSchool() ctx: SchoolCtx, @Body(zod(closureSchema)) dto: z.output<typeof closureSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      const { id } = await tx.closure.create({ data: { schoolId, name: dto.name, startsOn: day(dto.startsOn), endsOn: day(dto.endsOn) } });
      await audit(tx, { schoolId, actor: ctx, action: 'attendance.holiday_added', entity: 'Closure', entityId: id, detail: dto });
      return { id };
    });
  }
  @Delete('closures/:id') @Can('academics.manage') @HttpCode(204)
  async removeClosure(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const c = await tx.closure.delete({ where: { id } });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'attendance.holiday_removed', entity: 'Closure', entityId: id, detail: { name: c.name, startsOn: iso(c.startsOn) } });
    });
  }

  // ---- One day ----

  @Get('day') @Can(...STAFF)
  day(@CurrentSchool() ctx: SchoolCtx, @Query(zod(daySchema)) q: z.output<typeof daySchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rules = await rulesOf(tx);
      const date = q.date ?? (await latestSchoolDay(tx, rules));
      const closed = await whyClosed(tx, rules, date);
      const classes = await tx.schoolClass.findMany({
        where: { AND: [{ isActive: true }, registerClasses(ctx)] }, orderBy: [{ level: 'asc' }, { name: 'asc' }],
        include: { _count: { select: { students: true } }, teachers: { select: { membershipId: true, membership: { select: { user: { select: { fullName: true } } } } } }, registers: { where: { date: day(date) }, include: { marks: { include: { student: { select: PUPIL } } } } } },
      });
      const notes = await tx.absenceNote.findMany({ where: { startsOn: { lte: day(date) }, endsOn: { gte: day(date) }, student: { AND: [{ status: 'ACTIVE' }, { class: registerClasses(ctx) }] } }, include: { student: { select: { ...PUPIL, classId: true } } } });
      const told = new Map(notes.map((n) => [n.studentId, note(n)]));
      return {
        date, today: today(), closed, dueAt: rules.dueAt, overdue: !closed && (date < today() || (date === today() && nowTime() >= rules.dueAt)),
        classes: classes.map((c) => {
          const r = c.registers[0];
          return { id: c.id, name: c.name, students: c._count.students, teachers: c.teachers.map((t) => t.membership.user.fullName), canMark: canMark(ctx, c.teachers.map((t) => t.membershipId)), sentAt: r?.sentAt ?? null, sentBy: r?.sentBy ?? null, changedBy: r?.changedBy ?? null, counts: r ? tally(r.marks.map((m) => m.code)) : null };
        }),
        /** Everyone who is not simply present, with what the family told the school. */
        away: classes.flatMap((c) => (c.registers[0]?.marks ?? []).filter((m) => m.code !== 'P').map((m) => ({ ...pupil(m.student), classId: c.id, className: c.name, code: m.code, note: m.note, told: told.get(m.studentId) ?? null })))
          .sort((a, b) => a.className.localeCompare(b.className) || a.fullName.localeCompare(b.fullName)),
        expected: notes.map((n) => ({ ...pupil(n.student), classId: n.student.classId, className: classes.find((c) => c.id === n.student.classId)?.name ?? null, told: note(n) })),
      };
    });
  }

  @Get('registers/:classId/:date') @Can(...STAFF)
  register(@CurrentSchool() ctx: SchoolCtx, @Param('classId', ParseUUIDPipe) classId: string, @Param('date', zod(dayParam)) date: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rules = await rulesOf(tx);
      const c = await this.classFor(tx, ctx, classId);
      const register = await tx.register.findUnique({ where: { classId_date: { classId, date: day(date) } }, include: { marks: true } });
      const students = await this.roster(tx, classId, date, register?.marks.map((m) => m.studentId) ?? []);
      const notes = await tx.absenceNote.findMany({ where: { studentId: { in: students.map((s) => s.id) }, startsOn: { lte: day(date) }, endsOn: { gte: day(date) } } });
      const closed = await whyClosed(tx, rules, date);
      return {
        classId, className: c.name, date, today: today(), dueAt: rules.dueAt, tellParents: rules.tellParents, closed, canMark: canMark(ctx, c.teachers.map((t) => t.membershipId)) && !closed && date <= today() && (await this.mayChange(tx, ctx, date)),
        version: register?.version ?? 0, sentAt: register?.sentAt ?? null, sentBy: register?.sentBy ?? null, changedAt: register?.changedAt ?? null, changedBy: register?.changedBy ?? null,
        students: students.map((s) => {
          const m = register?.marks.find((x) => x.studentId === s.id), n = notes.find((x) => x.studentId === s.id);
          return { ...pupil(s), code: m?.code ?? null, note: m?.note ?? null, told: n ? note(n) : null };
        }),
      };
    });
  }

  /** The whole class in one go. Sending the same register twice changes nothing, so a phone with a weak signal may simply try again. */
  @Put('registers/:classId/:date') @Can('attendance.record')
  send(@CurrentSchool() ctx: SchoolCtx, @Param('classId', ParseUUIDPipe) classId: string, @Param('date', zod(dayParam)) date: string, @Body(zod(registerSchema)) dto: z.output<typeof registerSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      // One at a time per class, so two phones cannot both be first.
      await tx.$queryRaw`SELECT id FROM "SchoolClass" WHERE id = ${classId}::uuid FOR UPDATE`;
      const c = await this.classFor(tx, ctx, classId);
      if (!canMark(ctx, c.teachers.map((t) => t.membershipId))) throw new NotFoundException('Class not found');
      const rules = await rulesOf(tx);
      checkDate(date);
      const closed = await whyClosed(tx, rules, date);
      if (closed) throw new BadRequestException(closed);
      if (!(await this.mayChange(tx, ctx, date))) throw new BadRequestException('This term is over. Ask the Headteacher to change this register.');
      const before = await tx.register.findUnique({ where: { classId_date: { classId, date: day(date) } }, include: { marks: true } });
      const students = await this.roster(tx, classId, date, before?.marks.map((m) => m.studentId) ?? []);
      const names = new Map(students.map((s) => [s.id, s.fullName]));
      const marks = dto.marks.filter((m) => names.has(m.studentId)); // Someone may have moved class since the phone loaded the list.
      const missing = students.filter((s) => !marks.some((m) => m.studentId === s.id));
      if (missing.length) throw new ConflictException({ code: 'LIST_CHANGED', message: `Not marked yet: ${missing.slice(0, 3).map((s) => s.fullName).join(', ')}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''}` });

      const old = new Map(before?.marks.map((m) => [m.studentId, m]));
      const changed = marks.filter((m) => old.get(m.studentId)?.code !== m.code || (old.get(m.studentId)?.note ?? null) !== m.note);
      if (before && !changed.length) return { version: before.version, changed: 0 };
      if (before && before.version !== dto.version) throw new ConflictException({ code: 'REGISTER_CHANGED', message: `${before.changedBy ?? before.sentBy} has sent this register in the meantime. Look at it again before you change it.` });

      const term = await tx.term.findFirstOrThrow({ where: { startsOn: { lte: day(date) }, endsOn: { gte: day(date) } } });
      const register = before
        ? await tx.register.update({ where: { id: before.id }, data: { version: { increment: 1 }, changedAt: new Date(), changedBy: ctx.fullName } })
        : await tx.register.create({ data: { schoolId, classId, termId: term.id, date: day(date), sentBy: ctx.fullName } });
      await tx.registerMark.deleteMany({ where: { registerId: register.id, studentId: { in: changed.map((m) => m.studentId) } } });
      await tx.registerMark.createMany({ data: changed.map((m) => ({ schoolId, registerId: register.id, ...m })) });

      if (rules.tellParents) await this.tellParents(tx, schoolId, date, changed.map((m) => ({ studentId: m.studentId, from: old.get(m.studentId)?.code ?? null, to: m.code })));
      await audit(tx, { schoolId, actor: ctx, action: before ? 'attendance.register_changed' : 'attendance.register_sent', entity: 'SchoolClass', entityId: classId, detail: before
        ? { class: c.name, date, changes: changed.map((m) => `${names.get(m.studentId)}: ${old.get(m.studentId)?.code ?? 'none'} to ${m.code}`) }
        : { class: c.name, date, ...Object.fromEntries(CODES.map((k) => [ATTENDANCE[k].label.toLowerCase(), marks.filter((m) => m.code === k).length])) } });
      return { version: register.version, changed: changed.length };
    });
  }

  // ---- Reports ----

  @Get('month') @Can(...STAFF)
  async month(@CurrentSchool() ctx: SchoolCtx, @Query(zod(monthSchema)) q: z.output<typeof monthSchema>, @Res({ passthrough: true }) res: Response) {
    const out = await this.db.forSchool(ctx.school.id, async (tx) => {
      const rules = await rulesOf(tx);
      const { from, to } = monthEnds(q.month);
      const days = await openDays(tx, rules, from, to < today() ? to : today());
      const classes = await tx.schoolClass.findMany({ where: { AND: [registerClasses(ctx), q.classId ? { id: q.classId } : { isActive: true }] }, orderBy: [{ level: 'asc' }, { name: 'asc' }] });
      if (q.classId && !classes.length) throw new NotFoundException('Class not found');
      const registers = await tx.register.findMany({ where: { classId: { in: classes.map((c) => c.id) }, date: { gte: day(from), lte: day(to) } }, include: { marks: { select: { studentId: true, code: true } } }, orderBy: { date: 'asc' } });
      const totals = days.map((d) => ({ date: d, sent: registers.filter((r) => iso(r.date) === d).length, counts: tally(registers.filter((r) => iso(r.date) === d).flatMap((r) => r.marks.map((m) => m.code))) }));
      if (!q.classId) return { month: q.month, days, totals, className: null, students: null, classes: classes.map((c) => {
        const own = registers.filter((r) => r.classId === c.id);
        return { id: c.id, name: c.name, sent: own.length, byDay: Object.fromEntries(own.map((r) => { const t = tally(r.marks.map((m) => m.code)); return [iso(r.date), { rate: summary(t, rules).rate, away: t.A + t.I + t.E }]; })), ...summary(tally(own.flatMap((r) => r.marks.map((m) => m.code))), rules) };
      }) };
      const codes = new Map<string, Record<string, AttendanceCode>>();
      for (const r of registers) for (const m of r.marks) { const row = codes.get(m.studentId) ?? {}; row[iso(r.date)] = m.code; codes.set(m.studentId, row); }
      const people = await tx.student.findMany({ where: { OR: [{ id: { in: [...codes.keys()] } }, { classId: q.classId, status: 'ACTIVE' }] }, orderBy: { fullName: 'asc' }, select: PUPIL });
      return { month: q.month, days, totals, className: classes[0]!.name, classes: null, students: people.map((s) => ({ ...pupil(s), codes: codes.get(s.id) ?? {}, ...summary(tally(Object.values(codes.get(s.id) ?? {})), rules) })) };
    });
    if (q.format === 'json') return out;
    const labels = CODES.map((k) => ({ label: ATTENDANCE[k].label }));
    const cells = (r: { counts: Record<AttendanceCode, number>; rate: number | null }) => [...CODES.map((k) => String(r.counts[k])), r.rate === null ? '' : `${r.rate}%`];
    const sheet = out.students
      ? { name: out.className!, columns: [{ label: 'Admission no.', width: 14, keepAsText: true }, { label: 'Name', width: 28 }, ...out.days.map((d) => ({ label: String(Number(d.slice(8))), width: 5 })), ...labels, { label: 'At school' }], rows: out.students.map((s) => [s.admissionNo, s.fullName, ...out.days.map((d) => s.codes[d] ?? ''), ...cells(s)]) }
      : { name: 'All classes', columns: [{ label: 'Class', width: 20 }, { label: 'Registers sent' }, ...labels, { label: 'At school' }], rows: out.classes!.map((c) => [c.name, `${c.sent} of ${out.days.length}`, ...cells(c)]) };
    return xlsxFile(res, `attendance-${(out.className ?? 'all-classes').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${q.month}.xlsx`, writeXlsx([sheet]));
  }

  /** Children below the school's limit this term. */
  @Get('below') @Can(...STAFF)
  below(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rules = await rulesOf(tx);
      const who = { AND: [{ status: 'ACTIVE' as const }, { class: registerClasses(ctx) }] };
      const counts = await countsBy(tx, { register: { term: { isCurrent: true } }, student: who });
      const low = [...counts].filter(([, c]) => summary(c, rules).low);
      const people = await tx.student.findMany({ where: { id: { in: low.map(([id]) => id) } }, select: { ...PUPIL, class: { select: { name: true } } } });
      return { flagBelow: rules.flagBelow, students: people.map((s) => ({ ...pupil(s), className: s.class?.name ?? null, ...summary(counts.get(s.id)!, rules) })).sort((a, b) => (a.rate ?? 0) - (b.rate ?? 0) || a.fullName.localeCompare(b.fullName)) };
    });
  }

  // ---- One child ----

  @Get('mine') @Can(...FAMILY)
  mine(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const kids = await tx.student.findMany({ where: { AND: [{ status: 'ACTIVE' }, myStudents(ctx)] }, orderBy: { fullName: 'asc' }, select: { id: true } });
      const out = [];
      for (const k of kids) out.push(await this.child(tx, ctx, k.id));
      return out;
    });
  }
  @Get('students/:id') @Can(...STAFF, ...FAMILY)
  student(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.forSchool(ctx.school.id, (tx) => this.child(tx, ctx, id));
  }

  @Post('students/:id/absences') @Can(...NOTES)
  addAbsence(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Body(zod(absenceSchema)) dto: z.output<typeof absenceSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      const s = await tx.student.findFirst({ where: { AND: [{ id, status: 'ACTIVE' }, this.mayExplain(ctx)] }, include: { class: { include: { teachers: true } } } });
      if (!s) throw new NotFoundException('Student not found');
      if (dto.endsOn < today()) throw new BadRequestException({ message: 'Choose today or a later day', fields: { endsOn: 'Choose today or a later day' } });
      const same = await tx.absenceNote.findFirst({ where: { studentId: id, startsOn: { lte: day(dto.endsOn) }, endsOn: { gte: day(dto.startsOn) } } });
      if (same) throw new BadRequestException(`The school already knows about ${iso(same.startsOn)}${iso(same.endsOn) === iso(same.startsOn) ? '' : ` to ${iso(same.endsOn)}`}`);
      const n = await tx.absenceNote.create({ data: { schoolId, studentId: id, startsOn: day(dto.startsOn), endsOn: day(dto.endsOn), ill: dto.ill, reason: dto.reason, createdById: ctx.userId, createdBy: ctx.fullName } });
      await notify(tx, schoolId, (s.class?.teachers ?? []).map((t) => t.membershipId).filter((m) => m !== ctx.membershipId), { title: `${s.fullName} will be away ${dto.startsOn === dto.endsOn ? `on ${longDay(dto.startsOn)}` : `from ${longDay(dto.startsOn)}`}`, link: `/attendance/${s.classId}/${dto.startsOn}` });
      await audit(tx, { schoolId, actor: ctx, action: 'attendance.absence_told', entity: 'Student', entityId: id, detail: { student: s.fullName, from: dto.startsOn, to: dto.endsOn } });
      return { id: n.id };
    });
  }
  @Delete('absences/:id') @Can(...NOTES) @HttpCode(204)
  async removeAbsence(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const n = await tx.absenceNote.findFirst({ where: { id, student: this.mayExplain(ctx) }, include: { student: true } });
      if (!n) throw new NotFoundException('Not found');
      await tx.absenceNote.delete({ where: { id } });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'attendance.absence_removed', entity: 'Student', entityId: n.studentId, detail: { student: n.student.fullName, from: iso(n.startsOn), to: iso(n.endsOn) } });
    });
  }

  // ---- Helpers ----

  private readonly mayExplain = (ctx: SchoolCtx): Prisma.StudentWhereInput => {
    if (ctx.permissions.includes('students.manage')) return { schoolId: ctx.school.id };
    const parent = ctx.permissions.includes('students.view.children') ? [{ guardians: { some: { membershipId: ctx.membershipId } } }] : [];
    return { OR: [{ class: ctx.permissions.includes('attendance.record') ? registerClasses(ctx) : { id: { in: [] } } }, ...parent] };
  };

  private async classFor(tx: Tx, ctx: SchoolCtx, id: string) {
    const c = await tx.schoolClass.findFirst({ where: { AND: [{ id }, registerClasses(ctx)] }, include: { teachers: true } });
    if (!c) throw new NotFoundException('Class not found');
    return c;
  }
  /** The class on that day: its students now, plus anyone already in that day's register. */
  private roster(tx: Tx, classId: string, date: string, already: string[]) {
    return tx.student.findMany({ where: { OR: [{ id: { in: already } }, { classId, status: 'ACTIVE', OR: [{ admittedOn: null }, { admittedOn: { lte: day(date) } }] }] }, orderBy: { fullName: 'asc' }, select: PUPIL });
  }
  /** Class teachers can put things right during the term. After that it is for the Headteacher, within the school year. */
  private async mayChange(tx: Tx, ctx: SchoolCtx, date: string) {
    const t = await tx.term.findFirst({ where: { startsOn: { lte: day(date) }, endsOn: { gte: day(date) } }, include: { year: true } });
    return !!t && (ctx.permissions.includes('attendance.view.all') ? t.year.isCurrent : t.isCurrent);
  }
  private async tellParents(tx: Tx, schoolId: string, date: string, changes: { studentId: string; from: AttendanceCode | null; to: AttendanceCode }[]) {
    const absent = changes.filter((c) => c.to === 'A').map((c) => c.studentId), cleared = changes.filter((c) => c.from === 'A').map((c) => c.studentId);
    const when = date === today() ? `today, ${longDay(date)}` : `on ${longDay(date)}`;
    for (const f of await familiesOf(tx, { id: { in: absent } })) await notify(tx, schoolId, f.parents, { title: `${f.fullName} was marked absent ${when}`, link: noteLink(f.id, date) });
    for (const f of await familiesOf(tx, { id: { in: cleared } })) {
      const link = noteLink(f.id, date);
      const seen = await tx.notification.findMany({ where: { link, readAt: { not: null } }, select: { membershipId: true } });
      await forget(tx, link);
      const now = ATTENDANCE[changes.find((c) => c.studentId === f.id)!.to].label.toLowerCase();
      await notify(tx, schoolId, seen.map((x) => x.membershipId), { title: `Correction: ${f.fullName} is now marked ${now}, not absent, ${when}`, link });
    }
  }
  private async child(tx: Tx, ctx: SchoolCtx, id: string) {
    const s = await tx.student.findFirst({ where: { AND: [{ id }, attendanceStudents(ctx)] }, select: { ...PUPIL, class: { select: { name: true } } } });
    if (!s) throw new NotFoundException('Student not found');
    const rules = await rulesOf(tx);
    const term = await tx.term.findFirst({ where: { isCurrent: true } });
    const marks = term ? await tx.registerMark.findMany({ where: { studentId: id, register: { termId: term.id } }, include: { register: { select: { date: true } } }, orderBy: { register: { date: 'desc' } } }) : [];
    const notes = await tx.absenceNote.findMany({ where: { studentId: id, endsOn: { gte: day(today()) } }, orderBy: { startsOn: 'asc' } });
    return {
      ...pupil(s), className: s.class?.name ?? null, term: term?.name ?? null, flagBelow: rules.flagBelow, ...summary(marks.length ? tally(marks.map((m) => m.code)) : noCounts(), rules),
      days: marks.map((m) => ({ date: iso(m.register.date), code: m.code, note: m.note })), coming: notes.map(note), canTell: !!(await tx.student.count({ where: { AND: [{ id, status: 'ACTIVE' }, this.mayExplain(ctx)] } })),
    };
  }
}
