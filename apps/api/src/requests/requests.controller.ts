import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { REQUEST_KINDS, requestAnswerSchema, requestSchema } from '@hankra/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { checkRoom, keepFile, META } from '../learning/access.js';
import { notify } from '../notices/notices.js';
import { StorageService } from '../storage/storage.service.js';
import { day, isoOrNull } from '../students/records.js';
import { answerable, mayAnswer } from './access.js';

const Id = () => Param('id', ParseUUIDPipe);
const SHOW = { files: META, student: { select: { id: true, fullName: true, photo: { select: { id: true } }, class: { select: { name: true, teachers: { select: { membershipId: true } } } } } } } as const satisfies Prisma.FamilyRequestInclude;
type Row = Prisma.FamilyRequestGetPayload<{ include: typeof SHOW }>;
const linkTo = (id: string) => `/requests/${id}`;

/** What parents ask the school: a day off, leaving early, someone else at the gate. Both sides see when the other has read it. */
@Controller('requests')
export class RequestsController {
  constructor(private readonly db: Db, private readonly storage: StorageService) {}

  @Get() @Can('requests.answer', 'students.view.children')
  list(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const get = (where: Prisma.FamilyRequestWhereInput, take = 100) => tx.familyRequest.findMany({ where, include: SHOW, orderBy: { id: 'desc' }, take });
      const staff = mayAnswer(ctx);
      return {
        mine: ctx.permissions.includes('students.view.children') ? (await get({ sentById: ctx.userId })).map((r) => this.show(r)) : null,
        waiting: staff ? (await get({ AND: [answerable(ctx), { status: 'WAITING', sentById: { not: ctx.userId } }] }, 200)).map((r) => this.show(r)).reverse() : null,
        done: staff ? (await get({ AND: [answerable(ctx), { status: { in: ['APPROVED', 'DECLINED'] }, sentById: { not: ctx.userId } }] })).map((r) => this.show(r)) : null,
      };
    });
  }
  /** Opening it is what counts as read. */
  @Get(':id') @Can('requests.answer', 'students.view.children')
  one(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const r = await this.find(tx, ctx, id), own = r.sentById === ctx.userId;
      if (!own && !r.seenAt) await tx.familyRequest.updateMany({ where: { id, seenAt: null }, data: { seenAt: new Date(), seenBy: ctx.fullName } });
      if (own && r.answeredAt && !r.answerSeenAt) await tx.familyRequest.update({ where: { id }, data: { answerSeenAt: new Date() } });
      return { ...this.show(own ? r : { ...r, seenAt: r.seenAt ?? new Date(), seenBy: r.seenBy ?? ctx.fullName }), mine: own, canAnswer: !own && r.status === 'WAITING' };
    });
  }

  @Post() @Can('students.view.children')
  create(@CurrentSchool() ctx: SchoolCtx, @Body(zod(requestSchema)) { startsOn, endsOn, ...dto }: z.output<typeof requestSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      const s = await tx.student.findFirst({ where: { id: dto.studentId, status: 'ACTIVE', guardians: { some: { membershipId: ctx.membershipId } } }, include: { class: { include: { teachers: true } } } });
      if (!s) throw new NotFoundException('Student not found');
      const r = await tx.familyRequest.create({ data: { ...dto, schoolId, startsOn: startsOn ? day(startsOn) : null, endsOn: endsOn ? day(endsOn) : null, sentById: ctx.userId, sentBy: ctx.fullName } });
      const office = await tx.membership.findMany({ where: { status: 'ACTIVE', roles: { has: 'ADMINISTRATOR' } }, select: { id: true } });
      await notify(tx, schoolId, [...new Set([...(s.class?.teachers.map((t) => t.membershipId) ?? []), ...office.map((o) => o.id)])].filter((m) => m !== ctx.membershipId), { title: `${REQUEST_KINDS[dto.kind].label}: ${ctx.fullName} asks about ${s.fullName}`, link: linkTo(r.id) });
      await this.log(tx, ctx, 'request.sent', r.id, { student: s.fullName, about: REQUEST_KINDS[dto.kind].label });
      return { id: r.id };
    });
  }
  @Post(':id/files') @Can('students.view.children')
  async addFile(@CurrentSchool() ctx: SchoolCtx, @Id() requestId: string, @Req() req: Request, @Query('name') name: unknown) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => { await this.mine(tx, ctx, requestId); await checkRoom(tx, { requestId }); });
    const file = await keepFile(this.storage, schoolId, req.body, name);
    return this.db.forSchool(schoolId, (tx) => tx.learningFile.create({ data: { ...file, requestId }, select: META.select }));
  }
  @Post(':id/withdraw') @Can('students.view.children') @HttpCode(204)
  async withdraw(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const r = await this.mine(tx, ctx, id);
      await tx.familyRequest.update({ where: { id }, data: { status: 'WITHDRAWN' } });
      await tx.notification.deleteMany({ where: { link: linkTo(id), readAt: null } });
      await this.log(tx, ctx, 'request.withdrawn', id, { student: r.student.fullName });
    });
  }

  @Put(':id/answer') @Can('requests.answer') @HttpCode(204)
  async answer(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(requestAnswerSchema)) { approve, answer }: z.output<typeof requestAnswerSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "FamilyRequest" WHERE id = ${id}::uuid FOR UPDATE`;
      const r = await this.find(tx, ctx, id);
      if (r.sentById === ctx.userId) throw new ForbiddenException('Someone else has to answer your own request');
      if (r.status !== 'WAITING') throw new ConflictException(r.status === 'WITHDRAWN' ? 'The family has taken this back' : `${r.answeredBy} has already answered this`);
      const now = new Date();
      await tx.familyRequest.update({ where: { id }, data: { status: approve ? 'APPROVED' : 'DECLINED', answer, answeredAt: now, answeredBy: ctx.fullName, ...(r.seenAt ? {} : { seenAt: now, seenBy: ctx.fullName }) } });
      // The register then says excused by itself.
      if (approve && r.kind === 'ABSENCE' && r.startsOn && r.endsOn && !(await tx.absenceNote.count({ where: { studentId: r.studentId, startsOn: { lte: r.endsOn }, endsOn: { gte: r.startsOn } } })))
        await tx.absenceNote.create({ data: { schoolId, studentId: r.studentId, startsOn: r.startsOn, endsOn: r.endsOn, reason: `Approved by ${ctx.fullName}`, createdById: r.sentById, createdBy: r.sentBy } });
      const sender = await tx.membership.findUnique({ where: { schoolId_userId: { schoolId, userId: r.sentById } }, select: { id: true } });
      // Nobody else needs to open it any more.
      await tx.notification.updateMany({ where: { link: linkTo(id), readAt: null }, data: { readAt: now, sendAfter: null } });
      await notify(tx, schoolId, [sender?.id ?? null], { title: `${approve ? 'Approved' : 'Declined'}: ${REQUEST_KINDS[r.kind].label.toLowerCase()} for ${r.student.fullName}`, link: linkTo(id) });
      await this.log(tx, ctx, approve ? 'request.approved' : 'request.declined', id, { student: r.student.fullName, about: REQUEST_KINDS[r.kind].label });
    });
  }

  private show(r: Row) {
    return { id: r.id, kind: r.kind, details: r.details, startsOn: isoOrNull(r.startsOn), endsOn: isoOrNull(r.endsOn), atTime: r.atTime, status: r.status, sentBy: r.sentBy, createdAt: r.createdAt, seenAt: r.seenAt, seenBy: r.seenBy, answeredAt: r.answeredAt, answeredBy: r.answeredBy, answer: r.answer, answerSeenAt: r.answerSeenAt, files: r.files,
      student: { id: r.student.id, fullName: r.student.fullName, className: r.student.class?.name ?? null, photoId: r.student.photo?.id ?? null } };
  }
  private async find(tx: Tx, ctx: SchoolCtx, id: string) {
    const r = await tx.familyRequest.findFirst({ where: { AND: [{ id }, { OR: [{ sentById: ctx.userId }, answerable(ctx)] }] }, include: SHOW });
    if (!r) throw new NotFoundException('Request not found');
    return r;
  }
  private async mine(tx: Tx, ctx: SchoolCtx, id: string) {
    await tx.$queryRaw`SELECT id FROM "FamilyRequest" WHERE id = ${id}::uuid FOR UPDATE`;
    const r = await tx.familyRequest.findFirst({ where: { id, sentById: ctx.userId }, include: SHOW });
    if (!r) throw new NotFoundException('Request not found');
    if (r.status !== 'WAITING') throw new BadRequestException('The school has already answered this');
    return r;
  }
  private log = (tx: Tx, ctx: SchoolCtx, action: string, entityId: string, detail: Prisma.InputJsonObject) => audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity: 'FamilyRequest', entityId, detail });
}
