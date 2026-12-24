import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { examSchema, examsLiveSchema, periodsSchema, termQuerySchema, timetableSchema, WEEKDAYS, type LessonChange } from '@hankra/shared';
import type { z } from 'zod';
import { longDay, rulesOf } from '../attendance/rules.js';
import { audit } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { everyone, familiesOf, notify } from '../notices/notices.js';
import { termFor } from '../results/access.js';
import { day, iso, myStudents, teaches } from '../students/records.js';

const VIEW = ['school.view', 'students.view.children', 'students.view.self'] as const;
const LESSON = { include: { period: true, class: { include: { teachers: true } }, course: { include: { subject: true, teacher: { include: { user: { select: { fullName: true } } } } } } } } as const;
type Lesson = Prisma.LessonGetPayload<typeof LESSON>;
/** Who stands in front of the class: the subject teacher, or the class teacher when the subject has none. */
const teacherOf = (l: Lesson) => (!l.course ? null : (l.course.teacherId ?? (l.class.teachers.length === 1 ? l.class.teachers[0]!.membershipId : null)));
const show = (l: Lesson) => ({ classId: l.classId, className: l.class.name, weekday: l.weekday, periodId: l.periodId, courseId: l.courseId, subject: l.course?.subject.name ?? null, label: l.label, teacher: l.course?.teacher?.user.fullName ?? null, room: l.room, curriculum: l.curriculum });

/** The office and the timetable officer change every class, a class teacher their own. */
const mayEdit = (ctx: SchoolCtx, teachers: { membershipId: string }[]) => ctx.permissions.includes('timetable.manage') || (ctx.permissions.includes('timetable.own') && teachers.some((t) => t.membershipId === ctx.membershipId));
const inWords = (c: LessonChange) => `${WEEKDAYS[c.weekday - 1]} ${c.startsAt}, ${c.from && c.to ? `${c.to} instead of ${c.from}` : c.to ? `${c.to} added` : `no ${c.from}`}`;
/** Place by place, what is different, and which teachers it concerns. */
function compare(before: Lesson[], after: Lesson[], periods: { id: string; name: string; startsAt: string }[]) {
  const changes: LessonChange[] = [], teachers = new Set<string>();
  const name = (l?: Lesson) => (l ? [l.course?.subject.name ?? l.label, l.room && `in ${l.room}`].filter(Boolean).join(' ') : null);
  for (let weekday = 1; weekday <= 7; weekday++) for (const p of [...periods].sort((x, y) => x.startsAt.localeCompare(y.startsAt))) {
    const at = (list: Lesson[]) => list.find((l) => l.weekday === weekday && l.periodId === p.id), from = at(before), to = at(after);
    if (name(from) === name(to)) continue;
    changes.push({ weekday, period: p.name, startsAt: p.startsAt, from: name(from), to: name(to) });
    for (const l of [from, to]) { const t = l && teacherOf(l); if (t) teachers.add(t); }
  }
  return { changes, teachers };
}

@Controller('timetable')
export class TimetableController {
  constructor(private readonly db: Db) {}

  /** Own week: lessons someone teaches, and the classes of their children. */
  @Get('mine') @Can(...VIEW)
  mine(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const teaching = (await tx.lesson.findMany({ where: { class: { AND: [{ isActive: true }, teaches(ctx.membershipId)] }, courseId: { not: null } }, ...LESSON })).filter((l) => teacherOf(l) === ctx.membershipId);
      const children = await tx.student.findMany({ where: { AND: [{ status: 'ACTIVE' }, myStudents(ctx)] }, orderBy: { fullName: 'asc' }, include: { class: true } });
      const live = children.filter((c) => c.class?.timetableLive);
      const lessons = await tx.lesson.findMany({ where: { classId: { in: live.map((c) => c.classId!) } }, ...LESSON });
      const changes = await this.recent(tx, live.map((c) => c.classId!));
      const own = ctx.permissions.includes('timetable.own') && !ctx.permissions.includes('timetable.manage') ? (await tx.schoolClass.findMany({ where: { isActive: true, teachers: { some: { membershipId: ctx.membershipId } } }, select: { id: true } })).map((c) => c.id) : [];
      return { ...(await this.frame(tx)), own, teaching: teaching.map(show), children: children.map((c) => ({ id: c.id, fullName: c.fullName, className: c.class?.name ?? null, live: !!c.class?.timetableLive, changes: changes.filter((x) => x.classId === c.classId), lessons: lessons.filter((l) => l.classId === c.classId).map(show) })) };
    });
  }

  @Get('classes/:id') @Can(...VIEW)
  forClass(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const staff = ctx.permissions.includes('school.view');
      const c = await tx.schoolClass.findFirst({ where: { AND: [{ id }, staff ? { schoolId: ctx.school.id } : { timetableLive: true, students: { some: myStudents(ctx) } }] }, include: { teachers: true, courses: { orderBy: { subject: { name: 'asc' } }, include: { subject: true, teacher: { include: { user: { select: { fullName: true } } } } } } } });
      if (!c) throw new NotFoundException('Class not found');
      const lessons = await tx.lesson.findMany({ where: { classId: id }, ...LESSON });
      const canEdit = mayEdit(ctx, c.teachers);
      return { ...(await this.frame(tx)), id, name: c.name, live: c.timetableLive, canEdit, canEditDay: ctx.permissions.includes('timetable.manage'), changes: await this.recent(tx, [id]), lessons: lessons.map(show), clashes: canEdit ? await this.clashes(tx, lessons) : [], courses: c.courses.map((k) => ({ id: k.id, subject: k.subject.name, teacher: k.teacher?.user.fullName ?? null })) };
    });
  }

  @Put('periods') @Can('timetable.manage') @HttpCode(204)
  async periods(@CurrentSchool() ctx: SchoolCtx, @Body(zod(periodsSchema)) { periods }: z.output<typeof periodsSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "School" WHERE id = ${schoolId}::uuid FOR UPDATE`;
      const old = await tx.period.findMany({ include: { lessons: { take: 1, include: { class: true } } } });
      if (periods.some((p) => p.id && !old.some((o) => o.id === p.id))) throw new NotFoundException('Period not found');
      const gone = old.filter((o) => !periods.some((p) => p.id === o.id));
      const used = gone.find((o) => o.lessons.length);
      if (used) throw new BadRequestException(`${used.name} is still used in the timetable of ${used.lessons[0]!.class.name}. Empty it there first.`);
      await tx.period.deleteMany({ where: { id: { in: gone.map((o) => o.id) } } });
      for (const { id, ...p } of periods) if (id) await tx.period.update({ where: { id }, data: p }); else await tx.period.create({ data: { ...p, schoolId } });
      await audit(tx, { schoolId, actor: ctx, action: 'timetable.periods_changed', entity: 'School', entityId: schoolId, detail: { periods: periods.map((p) => `${p.name} ${p.startsAt} to ${p.endsAt}`) } });
    });
  }

  /** Replaces one class's week. A teacher in two places is a warning, not an error: two classes may share a lesson. */
  @Put('classes/:id') @Can('timetable.manage', 'timetable.own')
  save(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) classId: string, @Body(zod(timetableSchema)) dto: z.output<typeof timetableSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "SchoolClass" WHERE id = ${classId}::uuid FOR UPDATE`;
      const c = await tx.schoolClass.findUniqueOrThrow({ where: { id: classId }, include: { courses: true, teachers: true } });
      if (!mayEdit(ctx, c.teachers)) throw new ForbiddenException('You can change only the timetable of a class you are the class teacher of');
      const periods = await tx.period.findMany();
      if (dto.lessons.some((l) => !periods.some((p) => p.id === l.periodId))) throw new BadRequestException('The school day has changed. Refresh the page.');
      if (dto.lessons.some((l) => l.courseId && !c.courses.some((k) => k.id === l.courseId))) throw new BadRequestException('One of these subjects is not taught in this class');
      if (dto.live && !dto.lessons.length) throw new BadRequestException('Add lessons before you show the timetable to families');
      const before = await tx.lesson.findMany({ where: { classId }, ...LESSON });
      await tx.lesson.deleteMany({ where: { classId } });
      await tx.lesson.createMany({ data: dto.lessons.map((l) => ({ ...l, schoolId, classId })) });
      await tx.schoolClass.update({ where: { id: classId }, data: { timetableLive: dto.live } });
      const after = await tx.lesson.findMany({ where: { classId }, ...LESSON });
      const { changes, teachers } = compare(before, after, periods);
      const what = changes.length <= 2 ? changes.map(inWords).join('. ') : `${changes.length} lessons are different`;
      const families = async () => everyone(await familiesOf(tx, { classId, status: 'ACTIVE' }));
      if (dto.live && !c.timetableLive) await notify(tx, schoolId, await families(), { title: `The timetable of ${c.name} is ready`, link: '/timetable' });
      else if (dto.live && changes.length) {
        await tx.timetableChange.create({ data: { schoolId, classId, by: ctx.fullName, note: dto.note, changes } });
        await notify(tx, schoolId, await families(), { title: `Timetable of ${c.name}: ${what}${dto.note ? `. ${dto.note}` : ''}`, link: '/timetable' });
      }
      // Whoever lost or got a lesson has to know, also while families do not see the timetable yet.
      if (changes.length) await notify(tx, schoolId, [...teachers].filter((t) => t !== ctx.membershipId), { title: `Your lessons in ${c.name}: ${what}`, link: '/timetable' });
      if (changes.length || dto.live !== c.timetableLive) await audit(tx, { schoolId, actor: ctx, action: 'timetable.saved', entity: 'SchoolClass', entityId: classId, detail: { class: c.name, lessons: after.length, shown: dto.live, changes: changes.slice(0, 10).map(inWords) } });
      return { clashes: await this.clashes(tx, after), changed: changes.length };
    });
  }

  // ---- Exams ----

  @Get('exams') @Can(...VIEW)
  exams(@CurrentSchool() ctx: SchoolCtx, @Query(zod(termQuerySchema)) q: z.output<typeof termQuerySchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const t = await termFor(tx, q.termId);
      const staff = ctx.permissions.includes('school.view');
      if (!t) return { term: null, live: false, canEdit: false, exams: [] };
      const rows = await tx.exam.findMany({ where: { termId: t.id, ...(staff ? {} : { term: { examsLive: true }, course: { class: { students: { some: { AND: [{ status: 'ACTIVE' }, myStudents(ctx)] } } } } }) }, include: { course: { include: { subject: true, class: true } } }, orderBy: [{ date: 'asc' }, { startsAt: 'asc' }] });
      const mine = await tx.schoolClass.findMany({ where: { OR: [{ students: { some: { AND: [{ status: 'ACTIVE' }, myStudents(ctx)] } } }, teaches(ctx.membershipId)] }, select: { id: true } });
      return { term: { id: t.id, name: t.name, year: t.year.name, startsOn: iso(t.startsOn), endsOn: iso(t.endsOn) }, live: t.examsLive, canEdit: ctx.permissions.includes('timetable.manage'), exams: rows.map((e) => ({ id: e.id, courseId: e.courseId, classId: e.course.classId, className: e.course.class.name, subject: e.course.subject.name, date: iso(e.date), startsAt: e.startsAt, endsAt: e.endsAt, room: e.room, mine: mine.some((c) => c.id === e.course.classId) })) };
    });
  }
  @Post('exams') @Can('timetable.manage')
  addExam(@CurrentSchool() ctx: SchoolCtx, @Body(zod(examSchema)) dto: z.output<typeof examSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const { detail, data, course, term } = await this.checkExam(tx, dto);
      const { id } = await tx.exam.create({ data: { ...data, schoolId: ctx.school.id } });
      if (term.examsLive) await notify(tx, ctx.school.id, everyone(await familiesOf(tx, { classId: course.classId, status: 'ACTIVE' })), { title: `New exam for ${course.class.name}: ${course.subject.name} on ${longDay(dto.date)}, ${dto.startsAt}`, link: '/timetable?show=exams' });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'timetable.exam_added', entity: 'Exam', entityId: id, detail });
      return { id };
    });
  }
  @Put('exams/:id') @Can('timetable.manage') @HttpCode(204)
  async changeExam(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Body(zod(examSchema)) dto: z.output<typeof examSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const old = await tx.exam.findUniqueOrThrow({ where: { id }, include: { term: true } });
      const { detail, data, course } = await this.checkExam(tx, dto, id);
      await tx.exam.update({ where: { id }, data });
      if (old.term.examsLive && (iso(old.date) !== dto.date || old.startsAt !== dto.startsAt || old.room !== dto.room)) await notify(tx, ctx.school.id, everyone(await familiesOf(tx, { classId: course.classId, status: 'ACTIVE' })), { title: `The ${course.subject.name} exam of ${course.class.name} is now on ${longDay(dto.date)}, ${dto.startsAt}${dto.room ? `, ${dto.room}` : ''}`, link: '/timetable?show=exams' });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'timetable.exam_changed', entity: 'Exam', entityId: id, detail });
    });
  }
  @Delete('exams/:id') @Can('timetable.manage') @HttpCode(204)
  async removeExam(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const e = await tx.exam.delete({ where: { id }, include: { term: true, course: { include: { subject: true, class: true } } } });
      if (e.term.examsLive) await notify(tx, ctx.school.id, everyone(await familiesOf(tx, { classId: e.course.classId, status: 'ACTIVE' })), { title: `The ${e.course.subject.name} exam of ${e.course.class.name} on ${longDay(iso(e.date))} is cancelled`, link: '/timetable?show=exams' });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'timetable.exam_removed', entity: 'Exam', entityId: id, detail: { class: e.course.class.name, subject: e.course.subject.name, date: iso(e.date) } });
    });
  }
  @Post('exams/live') @Can('timetable.manage') @HttpCode(204)
  async examsLive(@CurrentSchool() ctx: SchoolCtx, @Body(zod(examsLiveSchema)) { termId, live }: z.output<typeof examsLiveSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const t = await tx.term.findUniqueOrThrow({ where: { id: termId }, include: { exams: { include: { course: true } } } });
      if (live && !t.exams.length) throw new BadRequestException('Add exams before you show them to families');
      await tx.term.update({ where: { id: termId }, data: { examsLive: live } });
      if (live && !t.examsLive) await notify(tx, schoolId, everyone(await familiesOf(tx, { status: 'ACTIVE', classId: { in: t.exams.map((e) => e.course.classId) } })), { title: `The exam timetable for ${t.name} is ready`, link: '/timetable?show=exams' });
      await audit(tx, { schoolId, actor: ctx, action: 'timetable.exams_shown', entity: 'Term', entityId: termId, detail: { term: t.name, shown: live } });
    });
  }

  // ---- Helpers ----

  private async frame(tx: Tx) {
    return { days: (await rulesOf(tx)).schoolDays, periods: await tx.period.findMany({ orderBy: { startsAt: 'asc' }, omit: { schoolId: true } }) };
  }
  /** What changed in the last two weeks, newest first. */
  private async recent(tx: Tx, classIds: string[]) {
    const rows = await tx.timetableChange.findMany({ where: { classId: { in: classIds }, at: { gte: new Date(Date.now() - 14 * 86_400_000) } }, orderBy: { at: 'desc' }, take: 5 * Math.max(1, classIds.length) });
    return rows.map((r) => ({ id: r.id, classId: r.classId, by: r.by, note: r.note, at: r.at, changes: r.changes as LessonChange[] }));
  }
  private async clashes(tx: Tx, own: Lesson[]) {
    if (!own.length) return [];
    const others = await tx.lesson.findMany({ where: { classId: { not: own[0]!.classId }, class: { isActive: true }, periodId: { in: [...new Set(own.map((l) => l.periodId))] } }, ...LESSON });
    const names = new Map<string, string>();
    const people = async (id: string) => { if (!names.has(id)) names.set(id, (await tx.membership.findUniqueOrThrow({ where: { id }, include: { user: true } })).user.fullName); return names.get(id)!; };
    const out: { weekday: number; periodId: string; text: string }[] = [];
    for (const l of own) for (const o of others.filter((x) => x.weekday === l.weekday && x.periodId === l.periodId)) {
      const t = teacherOf(l), when = `${WEEKDAYS[l.weekday - 1]}, ${l.period.name}`;
      if (t && t === teacherOf(o)) out.push({ weekday: l.weekday, periodId: l.periodId, text: `${when}: ${await people(t)} also teaches ${o.class.name}` });
      if (l.room && l.room.toLowerCase() === o.room?.toLowerCase()) out.push({ weekday: l.weekday, periodId: l.periodId, text: `${when}: ${l.room} is also used by ${o.class.name}` });
    }
    return out;
  }
  private async checkExam(tx: Tx, dto: z.output<typeof examSchema>, except?: string) {
    const t = await tx.term.findUniqueOrThrow({ where: { id: dto.termId } });
    const course = await tx.course.findUniqueOrThrow({ where: { id: dto.courseId }, include: { subject: true, class: true } });
    const bad = (message: string) => new BadRequestException({ message, fields: { date: message } });
    if (day(dto.date) < t.startsOn || day(dto.date) > t.endsOn) throw bad(`Choose a day within ${t.name}`);
    if (await tx.exam.findFirst({ where: { termId: dto.termId, courseId: dto.courseId, id: { not: except } } })) throw new ConflictException(`${course.class.name} already has a ${course.subject.name} exam this term`);
    // Times are HH:MM, so they compare as text.
    const same = await tx.exam.findFirst({ where: { id: { not: except }, date: day(dto.date), course: { classId: course.classId }, startsAt: { lt: dto.endsAt }, endsAt: { gt: dto.startsAt } }, include: { course: { include: { subject: true } } } });
    if (same) throw bad(`${course.class.name} already has ${same.course.subject.name} at that time`);
    return { course, term: t, data: { ...dto, date: day(dto.date) }, detail: { class: course.class.name, subject: course.subject.name, date: dto.date, startsAt: dto.startsAt } };
  }
}
