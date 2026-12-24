import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ACTIVITY_KINDS, activitySchema, closedSchema, isStaff, replySchema } from '@hankra/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import { audit, diff } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { everyone, familiesOf, forget, notify } from '../notices/notices.js';
import { checkRoom, keepFile, META } from '../learning/access.js';
import { StorageService } from '../storage/storage.service.js';
import { AT_SCHOOL, day, myStudents, teaches, visibleStudents } from '../students/records.js';
import { dates, familyActivities, invited, isFor, isOpen, isStale, mayRun, SHOW, staffActivities, type Row } from './access.js';

const Id = () => Param('id', ParseUUIDPipe);
const STAFF = ['activities.manage', 'activities.run'] as const;
type Input = z.output<typeof activitySchema>;
/** Changing one of these changes what a parent said yes to. */
const AGREED = ['name', 'details', 'place', 'timetable', 'startsOn', 'endsOn'] as const;
const linkTo = (id: string) => `/activities/${id}`;
const nice = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/** Clubs, sports, trips and events, and plain permission requests. A child takes part only once a parent has said yes. */
@Controller('activities')
export class ActivitiesController {
  constructor(private readonly db: Db, private readonly storage: StorageService) {}

  @Get() @Can(...STAFF, 'students.view.children', 'students.view.self')
  list(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const family = await this.family(tx, ctx);
      const staff = await this.forStaff(tx, ctx);
      const rows = new Map<string, Row>([...staff.rows, ...family.map((f) => f.a)].map((a) => [a.id, a]));
      return [...rows.values()].sort((x, y) => y.id.localeCompare(x.id)).map((a) => ({ ...this.basics(a), staff: staff.numbers(a), children: family.find((f) => f.a.id === a.id)?.children ?? [] }));
    });
  }

  /** Staff who can be put in charge. */
  @Get('leaders') @Can('activities.manage')
  leaders(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) =>
      (await tx.membership.findMany({ where: { status: 'ACTIVE' }, orderBy: { user: { fullName: 'asc' } }, include: { user: { select: { fullName: true } } } })).filter((m) => isStaff(m.roles)).map((m) => ({ id: m.id, fullName: m.user.fullName })));
  }

  @Get(':id') @Can(...STAFF, 'students.view.children', 'students.view.self')
  one(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const mine = (await this.family(tx, ctx)).find((f) => f.a.id === id);
      const staff = await this.forStaff(tx, ctx, id);
      const a = staff.rows[0] ?? mine?.a;
      if (!a) throw new NotFoundException('Not found');
      const canEdit = mayRun(ctx, a), parent = ctx.permissions.includes('students.view.children');
      // Opening it is what counts as read.
      if (mine && parent) await tx.activitySeen.createMany({ skipDuplicates: true, data: { activityId: id, membershipId: ctx.membershipId, schoolId: ctx.school.id } });
      const files = await tx.learningFile.findMany({ where: { activityId: id }, select: { ...META.select, studentId: true }, orderBy: { id: 'asc' } });
      const own = parent ? new Set((await tx.guardianLink.findMany({ where: { membershipId: ctx.membershipId }, select: { studentId: true } })).map((g) => g.studentId)) : new Set<string>();
      return { ...this.basics(a), files: files.filter((f) => !f.studentId), staff: staff.numbers(a), children: (mine?.children ?? []).map((c) => ({ ...c, files: own.has(c.id) ? files.filter((f) => f.studentId === c.id) : [] })), canEdit, answers: staff.rows.length ? await this.answers(tx, ctx, a, canEdit ? files : []) : null };
    });
  }

  /** The office sees everyone who was asked. A teacher sees their own students, and, in what they lead, whoever answered. */
  private async answers(tx: Tx, ctx: SchoolCtx, a: Row, files: { id: string; name: string; size: number; contentType: string; studentId: string | null }[]) {
    const seen = new Map((await tx.activitySeen.findMany({ where: { activityId: a.id } })).map((x) => [x.membershipId, x.at]));
    const replies = new Map((await tx.activityReply.findMany({ where: { activityId: a.id } })).map((r) => [r.studentId, r]));
    const see: Prisma.StudentWhereInput = ctx.permissions.includes('activities.manage') ? { schoolId: ctx.school.id }
      : { OR: [visibleStudents(ctx), ...(mayRun(ctx, a) ? [{ replies: { some: { activityId: a.id } } }] : [])] };
    const students = await tx.student.findMany({
      where: { AND: [see, { OR: [invited(a), { replies: { some: { activityId: a.id } } }] }] }, orderBy: [{ class: { level: 'asc' } }, { fullName: 'asc' }], select: { id: true, fullName: true, class: { select: { name: true } }, guardians: { where: AT_SCHOOL, select: { membershipId: true } } },
    });
    return students.map((s) => {
      const r = replies.get(s.id);
      return { id: s.id, fullName: s.fullName, className: s.class?.name ?? null, status: r?.status ?? null, note: r?.note ?? null, by: r?.by ?? null, onPaper: r?.onPaper ?? false, at: r?.at ?? null, stale: isStale(a, r), files: files.filter((f) => f.studentId === s.id),
        /** Null when no parent has an account, so nobody could have read it. */
        seenAt: s.guardians.map((g) => seen.get(g.membershipId)).find(Boolean) ?? null, canSee: s.guardians.length > 0 };
    });
  }

  @Post() @Can(...STAFF)
  create(@CurrentSchool() ctx: SchoolCtx, @Body(zod(activitySchema)) dto: Input) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const { classIds, ...rest } = await this.check(tx, ctx, dto);
      const a = await tx.activity.create({ data: { ...rest, ...this.asDates(rest), schoolId: ctx.school.id, createdById: ctx.userId, classes: { create: classIds.map((classId) => ({ classId })) } }, include: SHOW });
      await this.log(tx, ctx, 'activity.created', a, { classes: a.classes.map((c) => c.class.name).join(', ') || 'whole school' });
      await this.announce(tx, ctx, a, invited(a));
      return { id: a.id };
    });
  }

  @Put(':id') @Can(...STAFF) @HttpCode(204)
  async update(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(activitySchema)) dto: Input) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const before = await this.mine(tx, ctx, id);
      if (before.closedAt) throw new BadRequestException('This is closed. Open it again first.');
      if ((dto.kind === 'PERMISSION') !== (before.kind === 'PERMISSION')) throw new BadRequestException('A permission request cannot become an activity, or the other way round. Add a new one instead.');
      const { classIds, ...rest } = await this.check(tx, ctx, dto, before);
      const old = { ...before, ...dates(before) };
      const yes = await tx.activityReply.findMany({ where: { activityId: id, status: 'YES' }, select: { studentId: true } });
      if (rest.capacity && yes.length > rest.capacity) throw new BadRequestException({ message: 'Please check the details you entered', fields: { capacity: `${yes.length} children already have a place` } });
      const changed = AGREED.some((k) => (old[k] ?? null) !== rest[k]);
      const was = before.classes.map((c) => c.classId);
      await tx.activityClass.deleteMany({ where: { activityId: id, classId: { notIn: classIds } } });
      await tx.activityClass.createMany({ skipDuplicates: true, data: classIds.map((classId) => ({ activityId: id, classId, schoolId: ctx.school.id })) });
      const a = await tx.activity.update({ where: { id }, data: { ...rest, ...this.asDates(rest), ...(changed ? { changedAt: new Date() } : {}) }, include: SHOW });
      const parts = Object.keys(diff(old, rest));
      if (was.length !== classIds.length || was.some((c) => !classIds.includes(c))) parts.push('classes');
      if (parts.length) await this.log(tx, ctx, 'activity.changed', a, { parts });
      if (changed && yes.length) await notify(tx, ctx.school.id, (await familiesOf(tx, { id: { in: yes.map((y) => y.studentId) } })).flatMap((f) => f.parents), { title: `The details of ${a.name} have changed. Please look, and answer again`, link: linkTo(id) });
      // Classes that were added hear about it for the first time.
      const added = classIds.filter((c) => !was.includes(c));
      if (was.length && (added.length || !classIds.length)) await this.announce(tx, ctx, a, { status: 'ACTIVE', classId: classIds.length ? { in: added } : { notIn: was } });
    });
  }

  @Post(':id/closed') @Can(...STAFF) @HttpCode(204)
  async close(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(closedSchema)) { closed }: z.output<typeof closedSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const a = await this.mine(tx, ctx, id);
      if (!!a.closedAt === closed) return;
      await tx.activity.update({ where: { id }, data: { closedAt: closed ? new Date() : null } });
      await this.log(tx, ctx, closed ? 'activity.closed' : 'activity.reopened', a);
      if (a.kind === 'PERMISSION') return;
      const joined = await familiesOf(tx, { replies: { some: { activityId: id, status: 'YES' } } });
      await notify(tx, ctx.school.id, everyone(joined), { title: `${a.name} ${closed ? 'has been closed by the school' : 'is open again'}`, link: linkTo(id) });
    });
  }

  @Delete(':id') @Can(...STAFF) @HttpCode(204)
  async remove(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    const keys = await this.db.forSchool(ctx.school.id, async (tx) => {
      const a = await this.mine(tx, ctx, id);
      if (await tx.activityReply.count({ where: { activityId: id, status: { not: 'ASKED' } } })) throw new BadRequestException('Parents have already answered, so this stays on record. Close it instead.');
      if (await tx.learningFile.count({ where: { activityId: id, studentId: { not: null } } })) throw new BadRequestException('Parents have already sent files, so this stays on record. Close it instead.');
      const files = await tx.learningFile.findMany({ where: { activityId: id }, select: { storageKey: true } });
      await tx.learningFile.deleteMany({ where: { activityId: id } });
      await tx.activitySeen.deleteMany({ where: { activityId: id } });
      await tx.activityReply.deleteMany({ where: { activityId: id } });
      await tx.activityClass.deleteMany({ where: { activityId: id } });
      await tx.activity.delete({ where: { id } });
      await forget(tx, linkTo(id));
      await this.log(tx, ctx, 'activity.removed', a);
      return files.flatMap((f) => f.storageKey ?? []);
    });
    for (const k of keys) await this.storage.remove(k);
  }

  // ---- Files ----

  /** From the school: a letter, a packing list, a form to fill in. */
  @Post(':id/files') @Can(...STAFF)
  async addFile(@CurrentSchool() ctx: SchoolCtx, @Id() activityId: string, @Req() req: Request, @Query('name') name: unknown) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => { await this.mine(tx, ctx, activityId); await checkRoom(tx, { activityId, studentId: null }); });
    const file = await keepFile(this.storage, schoolId, req.body, name);
    return this.db.forSchool(schoolId, (tx) => tx.learningFile.create({ data: { ...file, activityId }, select: META.select }));
  }
  /** From a parent, with the answer: a signed form, a passport page. */
  @Post(':id/replies/:studentId/files') @Can('students.view.children')
  async addReplyFile(@CurrentSchool() ctx: SchoolCtx, @Id() activityId: string, @Param('studentId', ParseUUIDPipe) studentId: string, @Req() req: Request, @Query('name') name: unknown) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const mine = (await this.family(tx, ctx)).find((f) => f.a.id === activityId && f.children.some((c) => c.id === studentId));
      if (!mine || !(await tx.guardianLink.count({ where: { studentId, membershipId: ctx.membershipId } }))) throw new NotFoundException('Not found');
      if (!mine.open) throw new BadRequestException('It is too late to answer here. Contact the school.');
      await checkRoom(tx, { activityId, studentId });
    });
    const file = await keepFile(this.storage, schoolId, req.body, name);
    return this.db.forSchool(schoolId, (tx) => tx.learningFile.create({ data: { ...file, activityId, studentId }, select: META.select }));
  }

  // ---- Answers ----

  /** A parent answers for their own child. Whoever runs it may enter an answer that came on paper. */
  @Put(':id/replies/:studentId') @Can(...STAFF, 'students.view.children') @HttpCode(204)
  async reply(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Param('studentId', ParseUUIDPipe) studentId: string, @Body(zod(replySchema)) { answer, note }: z.output<typeof replySchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const { a, s, old } = await this.lock(tx, id, studentId);
      const parent = ctx.permissions.includes('students.view.children') && !!s && !!(await tx.guardianLink.count({ where: { studentId, membershipId: ctx.membershipId } }));
      if (!a || !s || !(parent || mayRun(ctx, a)) || (!old && !isFor(a, s))) throw new NotFoundException('Not found');
      if (a.closedAt) throw new BadRequestException('This is closed.');
      if (!mayRun(ctx, a) && !isOpen(a)) throw new BadRequestException('It is too late to answer here. Contact the school.');
      if (answer === 'YES' && old?.status !== 'YES' && a.capacity && (await tx.activityReply.count({ where: { activityId: id, status: 'YES' } })) >= a.capacity) throw new ConflictException('All places are taken');
      const data = { status: answer, note, by: ctx.fullName, onPaper: !parent, at: new Date() };
      await tx.activityReply.upsert({ where: { activityId_studentId: { activityId: id, studentId } }, update: data, create: { ...data, activityId: id, studentId, schoolId: ctx.school.id } });
      await this.log(tx, ctx, 'activity.answered', a, { student: s.fullName, answer: answer === 'YES' ? 'yes' : 'no', ...(parent ? {} : { how: 'entered by the school' }) });
      if (old?.status === answer) return;
      const [f] = await familiesOf(tx, { id: studentId });
      if (!parent) await notify(tx, ctx.school.id, f!.parents, { title: `${ctx.fullName} entered your answer for ${s.fullName}: ${answer === 'YES' ? 'yes' : 'no'} to ${a.name}`, link: linkTo(id) });
      if (a.kind !== 'PERMISSION') await notify(tx, ctx.school.id, [f!.self], { title: answer === 'YES' ? `You have a place: ${a.name}` : `The answer was no this time: ${a.name}`, link: linkTo(id) });
    });
  }

  /** A student cannot join alone. Asking puts the question to their parents. */
  @Post(':id/ask') @Can('students.view.self') @HttpCode(204)
  async ask(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const me = await tx.student.findFirst({ where: myStudents(ctx) });
      const { a, s, old } = me ? await this.lock(tx, id, me.id) : {};
      if (!a || !s || a.kind === 'PERMISSION' || !isFor(a, s)) throw new NotFoundException('Not found');
      if (!isOpen(a)) throw new BadRequestException('This is closed.');
      if (old) throw new BadRequestException(old.status === 'ASKED' ? 'You have already asked' : 'Your parent has already answered. Talk to them if you want to change it.');
      await tx.activityReply.create({ data: { activityId: id, studentId: s.id, schoolId: ctx.school.id, status: 'ASKED', by: ctx.fullName } });
      await this.log(tx, ctx, 'activity.asked', a, { student: s.fullName });
      await notify(tx, ctx.school.id, (await familiesOf(tx, { id: s.id })).flatMap((f) => f.parents), { title: `${s.fullName} would like to join ${a.name}. Please answer`, link: linkTo(id) });
    });
  }

  /** One answer at a time per activity, so the last place cannot be given out twice. */
  private async lock(tx: Tx, id: string, studentId: string) {
    await tx.$executeRaw`SELECT 1 FROM "Activity" WHERE id = ${id}::uuid FOR UPDATE`;
    const a = await tx.activity.findUnique({ where: { id }, include: SHOW });
    const s = await tx.student.findUnique({ where: { id: studentId }, include: { replies: { where: { activityId: id } } } });
    return { a, s, old: s?.replies[0] };
  }

  // ---- Shared ----

  private basics(a: Row) {
    return { id: a.id, kind: a.kind, name: a.name, details: a.details, place: a.place, timetable: a.timetable, ...dates(a), capacity: a.capacity, askAll: a.askAll, closed: !!a.closedAt, open: isOpen(a), leader: a.leader && { id: a.leader.id, fullName: a.leader.user.fullName }, classes: a.classes.map((c) => ({ id: c.classId, name: c.class.name })) };
  }
  /** A permission request is a matter for parents, so students do not see those. */
  private async family(tx: Tx, ctx: SchoolCtx) {
    const rows = await familyActivities(tx, await tx.student.findMany({ where: myStudents(ctx), orderBy: { fullName: 'asc' } }));
    return ctx.permissions.includes('students.view.children') ? rows : rows.filter((r) => r.a.kind !== 'PERMISSION');
  }
  private async forStaff(tx: Tx, ctx: SchoolCtx, id?: string) {
    const rows = STAFF.some((p) => ctx.permissions.includes(p)) ? await tx.activity.findMany({ where: { AND: [staffActivities(ctx), id ? { id } : {}] }, include: SHOW, orderBy: { id: 'desc' }, take: 300 }) : [];
    const counts = rows.length ? await tx.activityReply.groupBy({ by: ['activityId', 'status'], where: { activityId: { in: rows.map((r) => r.id) } }, _count: true }) : [];
    const sizes = rows.length ? await tx.student.groupBy({ by: ['classId'], where: { status: 'ACTIVE' }, _count: true }) : [];
    const known = new Set(rows.map((r) => r.id));
    return { rows, numbers: (a: Row) => {
      if (!known.has(a.id)) return null;
      const n = (status: string) => counts.find((c) => c.activityId === a.id && c.status === status)?._count ?? 0;
      return { yes: n('YES'), no: n('NO'), asked: n('ASKED'), invited: sizes.filter((x) => !a.classes.length || a.classes.some((c) => c.classId === x.classId)).reduce((sum, x) => sum + x._count, 0) };
    } };
  }

  private async mine(tx: Tx, ctx: SchoolCtx, id: string) {
    const a = await tx.activity.findUnique({ where: { id }, include: SHOW });
    if (!a || !mayRun(ctx, a)) throw new NotFoundException('Not found among the activities you run');
    return a;
  }
  private async check(tx: Tx, ctx: SchoolCtx, dto: Input, before?: Row): Promise<Input> {
    const classes = await tx.schoolClass.findMany({ where: { id: { in: dto.classIds } }, select: { id: true } });
    if (classes.length !== dto.classIds.length) throw new BadRequestException('One of those classes was not found');
    if (!ctx.permissions.includes('activities.manage')) {
      const had = before?.classes.map((c) => c.classId) ?? [];
      const own = new Set([...had, ...(await tx.schoolClass.findMany({ where: teaches(ctx.membershipId), select: { id: true } })).map((c) => c.id)]);
      if (!dto.classIds.length && !(before && !had.length)) throw new BadRequestException({ message: 'Choose at least one of your classes', fields: { classIds: 'Choose at least one' } });
      if (dto.classIds.some((c) => !own.has(c))) throw new ForbiddenException('You can ask only the classes you teach. The office can set up something for others.');
      return { ...dto, leaderId: dto.kind === 'PERMISSION' ? null : before ? before.leaderId : ctx.membershipId };
    }
    const leader = dto.leaderId ? await tx.membership.findUnique({ where: { id: dto.leaderId } }) : null;
    if (dto.leaderId && (!leader || !isStaff(leader.roles) || leader.status === 'DEACTIVATED')) throw new BadRequestException({ message: 'Choose someone who works here', fields: { leaderId: 'Not found' } });
    return dto;
  }
  private asDates = (v: Pick<Input, 'startsOn' | 'endsOn' | 'replyBy'>) => ({ startsOn: v.startsOn ? day(v.startsOn) : null, endsOn: v.endsOn ? day(v.endsOn) : null, replyBy: v.replyBy ? day(v.replyBy) : null });

  private async announce(tx: Tx, ctx: SchoolCtx, a: Row, who: Prisma.StudentWhereInput) {
    const families = await familiesOf(tx, who);
    const link = linkTo(a.id), by = a.replyBy ? ` by ${nice(a.replyBy)}` : '';
    await notify(tx, ctx.school.id, families.flatMap((f) => f.parents), { title: a.askAll ? `Please answer${by}: ${a.name}` : `New ${ACTIVITY_KINDS[a.kind].toLowerCase()}: ${a.name}`, link });
    if (a.kind !== 'PERMISSION') await notify(tx, ctx.school.id, families.map((f) => f.self), { title: `New ${ACTIVITY_KINDS[a.kind].toLowerCase()}: ${a.name}`, link });
  }
  private log = (tx: Tx, ctx: SchoolCtx, action: string, a: { id: string; name: string }, detail: Prisma.InputJsonObject = {}) =>
    audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity: 'Activity', entityId: a.id, detail: { activity: a.name, ...detail } });
}
