import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { isRight, learningItemSchema, marksSchema } from '@hankra/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import { audit, diff } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db, LONG, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { everyone, familiesOf, forget, notify } from '../notices/notices.js';
import { StorageService } from '../storage/storage.service.js';
import { day, isoOrNull, myStudents, today } from '../students/records.js';
import { checkRoom, CLASS_TEACHERS, familyItems, keepFile, META, READ, STAFF, staffCourses, taught, taughtBy, THIS_YEAR, TO_MARK } from './access.js';

const Id = () => Param('id', ParseUUIDPipe);
const COURSE = { class: { select: { id: true, name: true, teachers: CLASS_TEACHERS } }, subject: { select: { name: true } }, teacher: { select: { user: { select: { fullName: true } } } } } as const;
type ItemInput = z.output<typeof learningItemSchema>;
const KIND = { LESSON: 'New lesson', HOMEWORK: 'Homework', QUIZ: 'Quiz' } as const;
const linkTo = (id: string) => `/learning/items/${id}`;
const questionRows = (questions: ItemInput['questions']) => questions.map((q, position) => ({ ...q, position }));

/** For teachers and school leaders. What families do is in work.controller.ts. */
@Controller('learning')
export class LearningController {
  constructor(private readonly db: Db, private readonly storage: StorageService) {}

  @Get('courses') @Can(...STAFF)
  courses(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rows = await tx.course.findMany({ where: { AND: [{ class: { isActive: true } }, staffCourses(ctx)] }, orderBy: [{ class: { level: 'asc' } }, { subject: { name: 'asc' } }], include: { ...COURSE, _count: { select: { items: { where: { ...THIS_YEAR, publishedAt: { not: null } } } } } } });
      const waiting = await tx.submission.findMany({ where: { ...TO_MARK, item: { ...THIS_YEAR, course: staffCourses(ctx) } }, select: { item: { select: { courseId: true } } } });
      return rows.map((c) => ({ id: c.id, classId: c.class.id, className: c.class.name, subject: c.subject.name, teacher: taughtBy(c.teacher, c.class.teachers), items: c._count.items, toMark: waiting.filter((w) => w.item.courseId === c.id).length }));
    });
  }

  @Get('courses/:id') @Can(...STAFF)
  course(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const c = await this.findCourse(tx, ctx, id);
      const items = await tx.learningItem.findMany({ where: { courseId: id, ...THIS_YEAR }, orderBy: { id: 'desc' }, include: { term: { select: { name: true } }, _count: { select: { files: true } }, work: { select: { submittedAt: true, markedAt: true } }, seen: { select: { membershipId: true } } } });
      const families = [
        ...(await tx.guardianLink.findMany({ where: { student: { classId: c.class.id } }, select: { studentId: true, membershipId: true } })),
        ...(await tx.student.findMany({ where: { classId: c.class.id, accountId: { not: null } }, select: { id: true, accountId: true } })).map((s) => ({ studentId: s.id, membershipId: s.accountId! })),
      ];
      return {
        id, classId: c.class.id, className: c.class.name, subject: c.subject.name, teacher: taughtBy(c.teacher, c.class.teachers), canEdit: await this.canEdit(tx, ctx, id),
        students: await tx.student.count({ where: { classId: c.class.id } }),
        items: items.map((i) => {
          const seen = new Set(i.seen.map((s) => s.membershipId));
          return {
            id: i.id, kind: i.kind, title: i.title, dueOn: isoOrNull(i.dueOn), maxMark: i.maxMark, published: !!i.publishedAt, publishedAt: i.publishedAt, term: i.term.name, files: i._count.files,
            handedIn: i.work.filter((w) => w.submittedAt).length, toMark: i.work.filter((w) => w.submittedAt && !w.markedAt).length, marked: i.work.filter((w) => w.markedAt).length,
            seen: new Set(families.filter((f) => seen.has(f.membershipId)).map((f) => f.studentId)).size,
          };
        }),
      };
    });
  }

  /** Every child in the class against every homework and quiz of the year that gives marks. */
  @Get('courses/:id/marks') @Can(...STAFF)
  gradebook(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const c = await this.findCourse(tx, ctx, id);
      const items = await tx.learningItem.findMany({ where: { courseId: id, ...THIS_YEAR, publishedAt: { not: null }, maxMark: { not: null } }, orderBy: [{ dueOn: 'asc' }, { id: 'asc' }], include: { term: { select: { name: true } }, work: { where: { mark: { not: null } }, select: { studentId: true, mark: true } } } });
      const students = await tx.student.findMany({ where: { classId: c.class.id }, orderBy: { fullName: 'asc' }, select: { id: true, fullName: true } });
      return {
        items: items.map((i) => ({ id: i.id, title: i.title, dueOn: isoOrNull(i.dueOn), maxMark: i.maxMark, term: i.term.name })),
        students: students.map((s) => ({ ...s, marks: items.map((i) => i.work.find((w) => w.studentId === s.id)?.mark ?? null) })),
      };
    });
  }

  @Post('courses/:id/items') @Can('learning.teach')
  create(@CurrentSchool() ctx: SchoolCtx, @Id() courseId: string, @Body(zod(learningItemSchema)) { published, questions, ...dto }: ItemInput) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const c = await tx.course.findFirst({ where: { AND: [{ id: courseId }, taught(ctx)] }, include: COURSE });
      if (!c) throw new NotFoundException('Not one of your courses');
      const term = await tx.term.findFirst({ where: { isCurrent: true } });
      if (!term) throw new BadRequestException('The school has no current term yet. Ask the office to choose one under School set-up.');
      const row = await tx.learningItem.create({ data: { ...dto, dueOn: dto.dueOn ? day(dto.dueOn) : null, courseId, termId: term.id, schoolId: ctx.school.id, authorName: ctx.fullName, publishedAt: published ? new Date() : null, questions: { create: questionRows(questions) } } });
      if (published) await this.announce(tx, ctx, { ...row, course: c });
      if (published) await this.log(tx, ctx, 'learning.published', row.id, this.label(dto.title, c));
      return { id: row.id };
    });
  }

  /** Staff get the class list with each child's work. Families get their own children only, and opening it is noted as seen. */
  @Get('items/:id') @Can(...READ)
  item(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const i = await tx.learningItem.findFirst({
        where: { AND: [{ id, ...THIS_YEAR }, { OR: [{ course: staffCourses(ctx) }, familyItems(ctx)] }] },
        include: { course: { include: COURSE }, files: META, questions: { orderBy: { position: 'asc' } }, work: { include: { files: META, student: { select: { id: true, fullName: true, status: true, classId: true } } } }, seen: { select: { membershipId: true } } },
      });
      if (!i) throw new NotFoundException('Not found');
      const classId = i.course.class.id;
      const work = new Map(i.work.map((w) => [w.studentId, w]));
      const over = !!i.dueOn && isoOrNull(i.dueOn)! < today();
      const show = (studentId: string, own: boolean) => {
        const w = work.get(studentId);
        // Until it is handed in, what a family has prepared is theirs alone.
        const visible = w && (own || w.submittedAt);
        return { text: visible ? w.text : null, answers: visible ? (w.answers as Record<string, string> | null) : null, files: visible ? w.files : [], submittedAt: w?.submittedAt ?? null, submittedBy: w?.submittedBy ?? null, mark: w?.mark ?? null, feedback: w?.feedback ?? null, markedAt: w?.markedAt ?? null, markedBy: w?.markedBy ?? null };
      };
      const staff = !!(await tx.course.count({ where: { AND: [{ id: i.courseId }, staffCourses(ctx)] } }));
      const children = i.publishedAt
        ? await tx.student.findMany({ where: { AND: [myStudents(ctx), { OR: [{ classId }, { work: { some: { itemId: id } } }] }] }, orderBy: { fullName: 'asc' } }) : [];
      if (children.length) await tx.itemSeen.createMany({ skipDuplicates: true, data: [{ itemId: id, membershipId: ctx.membershipId, schoolId: ctx.school.id }] });
      return {
        id, kind: i.kind, title: i.title, body: i.body, dueOn: isoOrNull(i.dueOn), maxMark: i.maxMark, published: !!i.publishedAt, publishedAt: i.publishedAt, authorName: i.authorName, files: i.files,
        course: { id: i.courseId, subject: i.course.subject.name, classId, className: i.course.class.name }, canEdit: await this.canEdit(tx, ctx, i.courseId), over,
        // Families get the right answers only after the last day, or the first child done could tell the rest.
        questions: i.questions.map((q) => ({
          id: q.id, type: q.type, text: q.text, options: q.options, points: q.points, answers: staff || over ? q.answers : null,
          right: staff ? i.work.filter((w) => w.submittedAt && isRight(q, (w.answers as Record<string, string> | null)?.[q.id])).length : null,
        })),
        children: children.map((s) => ({ id: s.id, fullName: s.fullName, ...show(s.id, true), canHandIn: i.kind === 'HOMEWORK' && s.status === 'ACTIVE' && s.classId === classId && !work.get(s.id)?.markedAt,
          canAnswer: i.kind === 'QUIZ' && !over && s.status === 'ACTIVE' && s.classId === classId && !work.get(s.id)?.submittedAt && !work.get(s.id)?.markedAt })),
        students: staff ? await this.classWork(tx, classId, i, show) : null,
      };
    });
  }
  private async classWork<T>(tx: Tx, classId: string, i: { work: { student: { id: string; fullName: string; status: string; classId: string | null } }[]; seen: { membershipId: string }[] }, show: (id: string, own: boolean) => T) {
    const now = await tx.student.findMany({ where: { classId }, orderBy: { fullName: 'asc' }, include: { photo: { select: { id: true } }, guardians: { select: { membershipId: true } } } });
    const seen = new Set(i.seen.map((s) => s.membershipId));
    return [
      ...now.map((s) => ({ id: s.id, fullName: s.fullName, photoId: s.photo?.id ?? null, moved: false, seen: seen.has(s.accountId ?? '') || s.guardians.some((g) => seen.has(g.membershipId)), ...show(s.id, false) })),
      // Work by a child who has since changed class can still be finished.
      ...i.work.filter((w) => w.student.classId !== classId).map((w) => ({ id: w.student.id, fullName: w.student.fullName, photoId: null, moved: true, seen: false, ...show(w.student.id, false) })),
    ];
  }

  @Put('items/:id') @Can('learning.teach') @HttpCode(204)
  async update(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(learningItemSchema)) { published, questions, ...dto }: ItemInput) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const before = await this.mine(tx, ctx, id);
      if (dto.kind !== before.kind) throw new BadRequestException('The kind cannot be changed. Add a new one instead.');
      if (!published && before.publishedAt && before.work.some((w) => w.submittedAt || w.markedAt)) throw new BadRequestException('Work has already been handed in or marked, so this stays visible to families');
      const top = Math.max(-1, ...before.work.map((w) => w.mark ?? -1));
      if (top >= 0 && (dto.maxMark ?? -1) < top) throw new BadRequestException({ message: 'Please check the details you entered', fields: { maxMark: `Someone already has ${top}` } });
      const data = { ...dto, dueOn: dto.dueOn ? day(dto.dueOn) : null };
      await tx.learningItem.update({ where: { id }, data: { ...data, publishedAt: published ? before.publishedAt ?? new Date() : null } });
      const plain = (list: ItemInput['questions']) => JSON.stringify(list.map(({ type, text, options, answers, points }) => [type, text, options, answers, points]));
      const newQuestions = before.kind === 'QUIZ' && plain(before.questions) !== plain(questions);
      if (newQuestions) {
        if (before.work.some((w) => w.submittedAt || w.markedAt)) throw new BadRequestException('Someone has already answered, so the questions stay as they are. You can still change the title, the text and the day.');
        await tx.quizQuestion.deleteMany({ where: { itemId: id } });
        await tx.quizQuestion.createMany({ data: questionRows(questions).map((q) => ({ ...q, itemId: id, schoolId: ctx.school.id })) });
      }
      const label = this.label(before.title, before.course);
      if (published && !before.publishedAt) await this.announce(tx, ctx, { ...before, ...data });
      if (!published && before.publishedAt) await forget(tx, linkTo(id));
      if (published && !before.publishedAt) await this.log(tx, ctx, 'learning.published', id, label);
      else {
        const parts = Object.keys(diff<Omit<ItemInput, 'published' | 'questions'>>({ ...before, dueOn: isoOrNull(before.dueOn) }, dto));
        if (newQuestions) parts.push('questions');
        if (!published && before.publishedAt) parts.push('back to draft');
        if (before.publishedAt && parts.length) await this.log(tx, ctx, 'learning.changed', id, { ...label, parts });
      }
    });
  }
  @Delete('items/:id') @Can('learning.teach') @HttpCode(204)
  async remove(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    const keys = await this.db.forSchool(ctx.school.id, async (tx) => {
      const i = await this.mine(tx, ctx, id);
      if (i.work.some((w) => w.submittedAt || w.markedAt)) throw new BadRequestException('Work has already been handed in or marked, so this cannot be removed');
      const files = { OR: [{ itemId: id }, { submission: { itemId: id } }] };
      const stored = await tx.learningFile.findMany({ where: files, select: { storageKey: true } });
      await tx.learningFile.deleteMany({ where: files });
      await tx.submission.deleteMany({ where: { itemId: id } });
      await tx.itemSeen.deleteMany({ where: { itemId: id } });
      await tx.quizQuestion.deleteMany({ where: { itemId: id } });
      await forget(tx, linkTo(id));
      await tx.learningItem.delete({ where: { id } });
      await this.log(tx, ctx, 'learning.removed', id, this.label(i.title, i.course));
      return stored.flatMap((f) => f.storageKey ?? []);
    });
    for (const k of keys) await this.storage.remove(k);
  }

  @Put('items/:id/marks') @Can('learning.teach') @HttpCode(204)
  async mark(@CurrentSchool() ctx: SchoolCtx, @Id() itemId: string, @Body(zod(marksSchema)) dto: z.output<typeof marksSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const i = await this.mine(tx, ctx, itemId);
      if (i.kind === 'LESSON' || !i.publishedAt) throw new BadRequestException('Only homework and quizzes that families can see are marked');
      const students = new Map((await tx.student.findMany({ where: { OR: [{ classId: i.course.class.id }, { work: { some: { itemId } } }] }, select: { id: true, fullName: true } })).map((s) => [s.id, s.fullName]));
      const changed: string[] = [], marked: string[] = [];
      let saved = 0;
      for (const r of dto.rows) {
        const name = students.get(r.studentId);
        if (!name) throw new BadRequestException('One of those students is not in this class');
        if (r.mark !== null && (i.maxMark === null || r.mark > i.maxMark)) throw new BadRequestException(i.maxMark === null ? 'This homework has no marks. Write a comment instead.' : `${name}: the highest mark is ${i.maxMark}`);
        const old = i.work.find((w) => w.studentId === r.studentId);
        const done = r.mark !== null || !!r.feedback || r.checked;
        if ((old?.mark ?? null) === r.mark && (old?.feedback ?? null) === r.feedback && !!old?.markedAt === done) continue;
        saved++;
        if (done) marked.push(r.studentId);
        if (old && old.mark !== null && old.mark !== r.mark) changed.push(`${name}: ${old.mark} → ${r.mark ?? 'none'}`);
        const data = { mark: r.mark, feedback: r.feedback, markedAt: done ? new Date() : null, markedBy: done ? ctx.fullName : null };
        await tx.submission.upsert({ where: { itemId_studentId: { itemId, studentId: r.studentId } }, update: data, create: { ...data, itemId, studentId: r.studentId, schoolId: ctx.school.id } });
      }
      // A mark given by mistake and taken back leaves nothing behind.
      await tx.submission.deleteMany({ where: { itemId, submittedAt: null, markedAt: null, text: null, files: { none: {} } } });
      for (const f of await familiesOf(tx, { id: { in: marked } })) {
        await notify(tx, ctx.school.id, f.parents, { title: `${f.fullName}: “${i.title}” has been marked`, link: linkTo(itemId) });
        await notify(tx, ctx.school.id, [f.self], { title: `“${i.title}” has been marked`, link: linkTo(itemId) });
      }
      if (saved) await this.log(tx, ctx, 'learning.marked', itemId, { ...this.label(i.title, i.course), students: saved, ...(changed.length ? { changed } : {}) });
    }, LONG);
  }

  /** For a quiz that went wrong, such as a phone that died halfway. The old answers are gone, and the log keeps the old mark. */
  @Delete('items/:id/work/:studentId') @Can('learning.teach') @HttpCode(204)
  async again(@CurrentSchool() ctx: SchoolCtx, @Id() itemId: string, @Param('studentId', ParseUUIDPipe) studentId: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const i = await this.mine(tx, ctx, itemId);
      const w = i.work.find((x) => x.studentId === studentId);
      if (i.kind !== 'QUIZ' || !w) throw new NotFoundException('There is nothing to take back');
      await tx.submission.delete({ where: { id: w.id } });
      const [f] = await familiesOf(tx, { id: studentId });
      await notify(tx, ctx.school.id, everyone([f!]), { title: `${f!.fullName} may take the quiz “${i.title}” again`, link: linkTo(itemId) });
      await this.log(tx, ctx, 'learning.quiz_reset', itemId, { ...this.label(i.title, i.course), student: f!.fullName, mark: w.mark });
    });
  }

  @Post('items/:id/files') @Can('learning.teach')
  async addFile(@CurrentSchool() ctx: SchoolCtx, @Id() itemId: string, @Req() req: Request, @Query('name') name: unknown) {
    await this.db.forSchool(ctx.school.id, async (tx) => { await this.mine(tx, ctx, itemId); await checkRoom(tx, { itemId }); });
    const file = await keepFile(this.storage, ctx.school.id, req.body, name);
    return this.db.forSchool(ctx.school.id, (tx) => tx.learningFile.create({ data: { ...file, itemId }, select: META.select }));
  }

  private async findCourse(tx: Tx, ctx: SchoolCtx, id: string) {
    const c = await tx.course.findFirst({ where: { AND: [{ id }, staffCourses(ctx)] }, include: COURSE });
    if (!c) throw new NotFoundException('Course not found');
    return c;
  }
  private canEdit = async (tx: Tx, ctx: SchoolCtx, id: string) => !!(await tx.course.count({ where: { AND: [{ id }, taught(ctx)] } }));
  /** An item this person may change. */
  private async mine(tx: Tx, ctx: SchoolCtx, id: string) {
    const i = await tx.learningItem.findFirst({ where: { id, ...THIS_YEAR, course: taught(ctx) }, include: { course: { include: COURSE }, work: true, questions: { orderBy: { position: 'asc' } } } });
    if (!i) throw new NotFoundException('Not found in your courses');
    return i;
  }
  private async announce(tx: Tx, ctx: SchoolCtx, i: { id: string; kind: keyof typeof KIND; title: string; dueOn: Date | null; course: { class: { id: string }; subject: { name: string } } }) {
    const due = i.dueOn ? `, due ${i.dueOn.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}` : '';
    await notify(tx, ctx.school.id, everyone(await familiesOf(tx, { classId: i.course.class.id })), { title: `${KIND[i.kind]} in ${i.course.subject.name}: ${i.title}${due}`, link: linkTo(i.id) });
  }
  private label = (title: string, c: { class: { name: string }; subject: { name: string } }) => ({ title, class: c.class.name, subject: c.subject.name });
  private log(tx: Tx, ctx: SchoolCtx, action: string, entityId: string, detail: Prisma.InputJsonObject) {
    return audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity: 'LearningItem', entityId, detail });
  }
}
