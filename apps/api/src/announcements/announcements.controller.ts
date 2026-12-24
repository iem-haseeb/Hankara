import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { announcementChangeSchema, announcementSchema, AUDIENCES, isStaff } from '@hankra/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { Can, SignedIn } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db, LONG, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { checkRoom, keepFile, META } from '../learning/access.js';
import { everyone, familiesOf, forget, notify } from '../notices/notices.js';
import { StorageService } from '../storage/storage.service.js';
import { day, iso, isoOrNull, today } from '../students/records.js';
import { addressedTo, forMe } from './access.js';

const Id = () => Param('id', ParseUUIDPipe);
const SHOW = { classes: { select: { classId: true, class: { select: { name: true, level: true } } } }, students: { select: { studentId: true, student: { select: { fullName: true } } } }, _count: { select: { files: true, seen: true } } } as const satisfies Prisma.AnnouncementInclude;
type Row = Prisma.AnnouncementGetPayload<{ include: typeof SHOW }>;
const linkTo = (id: string) => `/announcements/${id}`;

/** News from the school to families and staff. Who has opened it is kept, so the office can see who still has to be reached. */
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly db: Db, private readonly storage: StorageService) {}

  @Get() @SignedIn()
  list(@CurrentSchool() ctx: SchoolCtx) {
    const sends = ctx.permissions.includes('announcements.send');
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rows = await tx.announcement.findMany({ where: forMe(ctx), orderBy: { id: 'desc' }, take: 100, include: { ...SHOW, seen: { where: { membershipId: ctx.membershipId } } } });
      const mine = sends ? new Set((await tx.announcement.findMany({ where: { AND: [addressedTo(ctx), { id: { in: rows.map((r) => r.id) } }] }, select: { id: true } })).map((r) => r.id)) : null;
      return rows.map(({ seen, ...a }) => ({ ...this.show(a, sends), isNew: !seen.length && a.sentById !== ctx.userId && !a.withdrawnAt && !this.over(a) && (!mine || mine.has(a.id)) }));
    });
  }
  /** Opening it is what counts as read. */
  @Get(':id') @SignedIn()
  one(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    const sends = ctx.permissions.includes('announcements.send');
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const a = await tx.announcement.findFirst({ where: { AND: [{ id }, forMe(ctx)] }, include: { ...SHOW, files: META } });
      if (!a) throw new NotFoundException('This announcement was not found. The school may have taken it back.');
      if (a.sentById !== ctx.userId && (await tx.announcement.count({ where: { AND: [{ id }, addressedTo(ctx)] } }))) await tx.announcementSeen.createMany({ skipDuplicates: true, data: [{ schoolId: ctx.school.id, announcementId: id, membershipId: ctx.membershipId }] });
      return { ...this.show(a, sends), body: a.body, files: a.files, canChange: sends && !a.withdrawnAt };
    });
  }
  /** Who it is for now, and who has opened it. */
  @Get(':id/readers') @Can('announcements.send')
  readers(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const a = await tx.announcement.findUnique({ where: { id }, include: { classes: true, students: true, seen: true } });
      if (!a) throw new NotFoundException('Announcement not found');
      const { people, children } = await this.reach(tx, { ...a, classIds: a.classes.map((c) => c.classId), studentIds: a.students.map((s) => s.studentId) });
      const seen = new Map(a.seen.map((s) => [s.membershipId, s.at]));
      const rows = await tx.membership.findMany({ where: { id: { in: people }, userId: { not: a.sentById } }, include: { user: { select: { fullName: true } } }, orderBy: { user: { fullName: 'asc' } } });
      return rows.map((m) => ({ id: m.id, fullName: m.user.fullName, staff: isStaff(m.roles), children: children.get(m.id) ?? [], at: seen.get(m.id) ?? null }));
    }, LONG);
  }

  @Post() @Can('announcements.send')
  send(@CurrentSchool() ctx: SchoolCtx, @Body(zod(announcementSchema)) { classIds, studentIds, expiresOn, email, ...dto }: z.output<typeof announcementSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      if ((await tx.schoolClass.count({ where: { id: { in: classIds }, isActive: true } })) !== classIds.length) throw new BadRequestException('One of these classes was not found');
      if ((await tx.student.count({ where: { id: { in: studentIds }, status: 'ACTIVE' } })) !== studentIds.length) throw new BadRequestException('One of these students was not found, or has left');
      const { people } = await this.reach(tx, { ...dto, classIds, studentIds }), to = people.filter((p) => p !== ctx.membershipId);
      if (!to.length) throw new BadRequestException('Nobody would get this: none of these families has an account yet');
      const a = await tx.announcement.create({ data: { ...dto, schoolId, expiresOn: expiresOn ? day(expiresOn) : null, sentById: ctx.userId, sentBy: ctx.fullName } });
      await tx.announcementClass.createMany({ data: classIds.map((classId) => ({ schoolId, announcementId: a.id, classId })) });
      await tx.announcementStudent.createMany({ data: studentIds.map((studentId) => ({ schoolId, announcementId: a.id, studentId })) });
      await this.tell(tx, ctx, a, to, email);
      await this.log(tx, ctx, 'announcement.sent', a.id, { title: a.title, to: AUDIENCES[a.audience], people: to.length });
      return { id: a.id, people: to.length };
    }, LONG);
  }
  @Post(':id/files') @Can('announcements.send')
  async addFile(@CurrentSchool() ctx: SchoolCtx, @Id() announcementId: string, @Req() req: Request, @Query('name') name: unknown) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => { await this.live(tx, announcementId); await checkRoom(tx, { announcementId }); });
    const file = await keepFile(this.storage, schoolId, req.body, name);
    return this.db.forSchool(schoolId, (tx) => tx.learningFile.create({ data: { ...file, announcementId }, select: META.select }));
  }
  @Put(':id') @Can('announcements.send') @HttpCode(204)
  async change(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(announcementChangeSchema)) { tell, expiresOn, ...dto }: z.output<typeof announcementChangeSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const a = await this.live(tx, id);
      await tx.announcement.update({ where: { id }, data: { ...dto, expiresOn: expiresOn ? day(expiresOn) : null, changedAt: new Date() } });
      if (tell) {
        const { people } = await this.reach(tx, { ...a, classIds: a.classes.map((c) => c.classId), studentIds: a.students.map((s) => s.studentId) });
        await notify(tx, ctx.school.id, people.filter((p) => p !== ctx.membershipId), { title: `Changed: ${dto.title}`, link: linkTo(id) });
      }
      await this.log(tx, ctx, 'announcement.changed', id, { title: dto.title });
    }, LONG);
  }
  @Post(':id/withdraw') @Can('announcements.send') @HttpCode(204)
  async withdraw(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const a = await this.live(tx, id);
      await tx.announcement.update({ where: { id }, data: { withdrawnAt: new Date() } });
      await forget(tx, linkTo(id));
      await this.log(tx, ctx, 'announcement.withdrawn', id, { title: a.title });
    });
  }

  // ---- Helpers ----

  /** Everyone an announcement is for, and which children it reaches each parent through. Must say the same as `addressedTo`. */
  private async reach(tx: Tx, a: { audience: Row['audience']; staffToo: boolean; classIds: string[]; studentIds: string[] }) {
    const families = a.audience === 'STUDENTS' ? (await familiesOf(tx, { id: { in: a.studentIds } })).map((f) => ({ ...f, self: null })) : await familiesOf(tx, { status: 'ACTIVE', ...(a.audience === 'CLASSES' && { classId: { in: a.classIds } }) });
    const staff = a.staffToo ? (await tx.membership.findMany({ where: { status: 'ACTIVE' }, select: { id: true, roles: true } })).filter((m) => isStaff(m.roles)).map((m) => m.id) : [];
    const children = new Map<string, string[]>();
    for (const f of families) for (const p of f.parents) children.set(p, [...(children.get(p) ?? []), f.fullName]);
    return { people: [...new Set([...everyone(families), ...staff])], children };
  }
  private tell(tx: Tx, ctx: SchoolCtx, a: { id: string; title: string; body: string }, people: string[], email: boolean) {
    return notify(tx, ctx.school.id, people, { title: a.title, link: linkTo(a.id), ...(email && { email: { subject: a.title, lines: a.body.split(/\n+/).map((l) => l.trim()).filter(Boolean), button: 'Open the announcement' } }) });
  }
  private over = (a: { expiresOn: Date | null }) => !!a.expiresOn && iso(a.expiresOn) < today();
  private show(a: Row, sends: boolean) {
    return { id: a.id, title: a.title, start: a.body.replace(/\s+/g, ' ').replace(/^(.{150}\S*) .*$/, '$1…'), audience: a.audience, staffToo: a.staffToo, sentBy: a.sentBy, createdAt: a.createdAt, changedAt: a.changedAt, withdrawnAt: a.withdrawnAt, expiresOn: isoOrNull(a.expiresOn), over: this.over(a), fileCount: a._count.files,
      // Which other families got it is not for parents to see.
      ...(sends && { seen: a._count.seen, classes: a.classes.sort((x, y) => x.class.level - y.class.level).map((c) => c.class.name), students: a.students.map((s) => s.student.fullName) }) };
  }
  private async live(tx: Tx, id: string) {
    const a = await tx.announcement.findUnique({ where: { id }, include: { classes: true, students: true } });
    if (!a) throw new NotFoundException('Announcement not found');
    if (a.withdrawnAt) throw new BadRequestException('This announcement was taken back');
    return a;
  }
  private log = (tx: Tx, ctx: SchoolCtx, action: string, entityId: string, detail: Prisma.InputJsonObject) => audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity: 'Announcement', entityId, detail });
}
