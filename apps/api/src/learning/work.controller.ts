import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import { handInSchema, isRight, quizAnswersSchema } from '@hankra/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { runs } from '../activities/access.js';
import { audit } from '../audit/audit.js';
import { Can, SignedIn } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { sendFile } from '../common/files.js';
import { zod } from '../common/zod.pipe.js';
import { Db, type Tx } from '../db/db.service.js';
import { StorageService } from '../storage/storage.service.js';
import { familiesOf, notify } from '../notices/notices.js';
import { day, isoOrNull, myStudents, today, visibleStudents } from '../students/records.js';
import { checkRoom, FAMILY, keepFile, META, READ, readableFiles, staffCourses, taught, THIS_YEAR } from './access.js';

/** One child's homework and quizzes, done by the student or a parent, and the files on both sides. */
@Controller('learning')
export class WorkController {
  constructor(private readonly db: Db, private readonly storage: StorageService) {}

  /** For families: everything for this child. For staff: only the courses they may open. */
  @Get('students/:id') @Can(...READ)
  student(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const s = await tx.student.findFirst({ where: { AND: [{ id }, visibleStudents(ctx)] }, include: { class: true } });
      if (!s) throw new NotFoundException('Student not found');
      const family = (await tx.student.count({ where: { AND: [{ id }, myStudents(ctx)] } })) > 0;
      const items = await tx.learningItem.findMany({
        where: { AND: [{ ...THIS_YEAR, publishedAt: { not: null } }, { OR: [{ course: { classId: s.classId ?? undefined }, ...(s.classId ? {} : { id: { in: [] } }) }, { work: { some: { studentId: id } } }] }, family ? {} : { course: staffCourses(ctx) }] },
        orderBy: { publishedAt: 'desc' }, include: { course: { include: { subject: true } }, work: { where: { studentId: id } }, seen: { where: { membershipId: ctx.membershipId } }, _count: { select: { files: true } } },
      });
      return {
        id: s.id, fullName: s.fullName, className: s.class?.name ?? null, family,
        items: items.map(({ work: [w], ...i }) => ({
          id: i.id, kind: i.kind, title: i.title, subject: i.course.subject.name, publishedAt: i.publishedAt, dueOn: isoOrNull(i.dueOn), maxMark: i.maxMark, files: i._count.files, isNew: family && !i.seen.length,
          submittedAt: w?.submittedAt ?? null, mark: w?.mark ?? null, feedback: w?.feedback ?? null, markedAt: w?.markedAt ?? null,
        })),
      };
    });
  }

  @Put('items/:id/work/:studentId') @Can(...FAMILY) @HttpCode(204)
  async handIn(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) itemId: string, @Param('studentId', ParseUUIDPipe) studentId: string, @Body(zod(handInSchema)) { text }: z.output<typeof handInSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const { item, student } = await this.open(tx, ctx, itemId, studentId);
      const work = await tx.submission.findUnique({ where: { itemId_studentId: { itemId, studentId } }, include: { _count: { select: { files: true } } } });
      if (!text && !work?._count.files) throw new BadRequestException({ message: 'Write something or add a file first', fields: { text: 'Nothing to hand in yet' } });
      const data = { text, submittedAt: new Date(), submittedBy: ctx.fullName };
      await tx.submission.upsert({ where: { itemId_studentId: { itemId, studentId } }, update: data, create: { ...data, itemId, studentId, schoolId: ctx.school.id } });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'learning.handed_in', entity: 'LearningItem', entityId: itemId, detail: { student: student.fullName, title: item.title } });
    });
  }

  /** One try, marked at once. The last day is checked here, not only on the screen. */
  @Put('items/:id/work/:studentId/answers') @Can(...FAMILY) @HttpCode(200)
  answer(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) itemId: string, @Param('studentId', ParseUUIDPipe) studentId: string, @Body(zod(quizAnswersSchema)) { answers }: z.output<typeof quizAnswersSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const { item, student } = await this.open(tx, ctx, itemId, studentId, 'QUIZ');
      if (item.dueOn! < day(today())) throw new BadRequestException('This quiz has closed');
      const questions = await tx.quizQuestion.findMany({ where: { itemId } });
      if (Object.keys(answers).some((id) => !questions.some((q) => q.id === id))) throw new BadRequestException('The teacher has just changed this quiz. Load the page again.');
      const mark = questions.reduce((n, q) => n + (isRight(q, answers[q.id]) ? q.points : 0), 0);
      const now = new Date();
      await tx.submission.createMany({ skipDuplicates: true, data: [{ itemId, studentId, schoolId: ctx.school.id }] });
      // Only the first of two quick clicks, or two phones, finds it still unanswered.
      const { count } = await tx.submission.updateMany({ where: { itemId, studentId, submittedAt: null, markedAt: null }, data: { answers, submittedAt: now, submittedBy: ctx.fullName, mark, markedAt: now, markedBy: 'Marked automatically' } });
      if (!count) throw new BadRequestException('This quiz has already been answered');
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'learning.quiz_taken', entity: 'LearningItem', entityId: itemId, detail: { student: student.fullName, title: item.title } });
      const [f] = await familiesOf(tx, { id: studentId });
      await notify(tx, ctx.school.id, f!.parents.filter((p) => p !== ctx.membershipId), { title: `${student.fullName} finished the quiz “${item.title}”: ${mark} out of ${item.maxMark}`, link: `/learning/items/${itemId}` });
      return { mark, maxMark: item.maxMark };
    });
  }

  /** The file is kept with the child's work, but the teacher sees it only once the work is handed in. */
  @Post('items/:id/work/:studentId/files') @Can(...FAMILY)
  async addFile(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) itemId: string, @Param('studentId', ParseUUIDPipe) studentId: string, @Req() req: Request, @Query('name') name: unknown) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => { await this.open(tx, ctx, itemId, studentId); await checkRoom(tx, { submission: { itemId, studentId } }); });
    const file = await keepFile(this.storage, schoolId, req.body, name);
    return this.db.forSchool(schoolId, async (tx) => {
      const { id: submissionId } = await tx.submission.upsert({ where: { itemId_studentId: { itemId, studentId } }, update: {}, create: { itemId, studentId, schoolId } });
      return tx.learningFile.create({ data: { ...file, submissionId }, select: META.select });
    });
  }

  /** Open to anyone signed in, because announcements can be for everyone. What they may read is decided by `readableFiles`. */
  @Get('files/:id') @SignedIn()
  async file(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.db.forSchool(ctx.school.id, (tx) => tx.learningFile.findFirst({ where: { AND: [{ id }, readableFiles(ctx)] } }));
    if (!f) throw new NotFoundException('File not found');
    sendFile(res, f, f.storageKey ? await this.storage.get(f.storageKey) : Buffer.from(f.bytes!));
  }
  @Delete('files/:id') @Can('learning.teach', ...FAMILY, 'activities.manage', 'activities.run', 'announcements.send', 'vouchers.create') @HttpCode(204)
  async removeFile(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    const key = await this.db.forSchool(ctx.school.id, async (tx) => {
      const f = await tx.learningFile.findFirst({ where: { AND: [{ id }, readableFiles(ctx)] }, select: { id: true, storageKey: true, itemId: true, activityId: true, studentId: true, announcementId: true, request: { select: { sentById: true, status: true } }, voucher: { select: { requestedById: true, status: true } }, submission: { select: { id: true, itemId: true, studentId: true, text: true } } } });
      if (!f) throw new NotFoundException('File not found');
      // Teachers remove what they gave out. Families remove what they handed in, until it is marked.
      if (f.submission) await this.open(tx, ctx, f.submission.itemId, f.submission.studentId);
      else if (f.request) { if (f.request.sentById !== ctx.userId || f.request.status !== 'WAITING') throw new BadRequestException('The school has this file now, so it stays'); }
      else if (f.announcementId) { if (!ctx.permissions.includes('announcements.send')) throw new BadRequestException('You cannot remove this file'); }
      else if (f.voucher) { if (f.voucher.requestedById !== ctx.userId || f.voucher.status !== 'WAITING') throw new BadRequestException('This file belongs to the voucher now, so it stays'); }
      else if (f.activityId) {
        const may = f.studentId ? await tx.student.count({ where: { id: f.studentId, guardians: { some: { membershipId: ctx.membershipId } } } }) && await tx.activity.count({ where: { id: f.activityId, closedAt: null } }) : await tx.activity.count({ where: { AND: [{ id: f.activityId }, runs(ctx)] } });
        if (!may) throw new BadRequestException('You cannot remove this file');
      } else if (!(await tx.learningItem.count({ where: { id: f.itemId!, course: taught(ctx) } }))) throw new NotFoundException('File not found');
      await tx.learningFile.delete({ where: { id }, select: { id: true } });
      if (f.submission && !f.submission.text && !(await tx.learningFile.count({ where: { submissionId: f.submission.id } }))) await tx.submission.update({ where: { id: f.submission.id }, data: { submittedAt: null, submittedBy: null } });
      return f.storageKey;
    });
    if (key) await this.storage.remove(key);
  }

  /** Homework, or a quiz, this person may still do for this child. */
  private async open(tx: Tx, ctx: SchoolCtx, itemId: string, studentId: string, kind: 'HOMEWORK' | 'QUIZ' = 'HOMEWORK') {
    const student = await tx.student.findFirst({ where: { AND: [{ id: studentId, status: 'ACTIVE' }, myStudents(ctx)] } });
    const item = student?.classId ? await tx.learningItem.findFirst({ where: { id: itemId, ...THIS_YEAR, kind, publishedAt: { not: null }, course: { classId: student.classId } }, include: { work: { where: { studentId } } } }) : null;
    if (!student || !item) throw new NotFoundException('Homework not found');
    if (item.work[0]?.markedAt) throw new BadRequestException(kind === 'QUIZ' ? 'This quiz has already been answered' : 'The teacher has already marked this, so it can no longer be changed');
    return { student, item };
  }
}
