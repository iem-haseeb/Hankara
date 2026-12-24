import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { bankSchema, cardSchema, classReportQuerySchema, COMMENT_KINDS, courseRulesSchema, CURRICULA, gradingSchema, pdfQuerySchema, schemeFor, scoresSchema, sendBackSchema, termBodySchema, termQuerySchema, totalScore, type IssuedCard, type Scheme } from '@hankra/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { audit, diff } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { pdfFile, xlsxFile } from '../common/files.js';
import { zod } from '../common/zod.pipe.js';
import { Db, LONG, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { everyone, familiesOf, forget, notify } from '../notices/notices.js';
import { cardsPdf, classReportPdf } from '../papers/documents.js';
import { PapersService } from '../papers/papers.service.js';
import { myStudents } from '../students/records.js';
import { CLASS_TEACHERS, taughtBy } from '../learning/access.js';
import { writeXlsx } from '../students/spreadsheet.js';
import { classPerformance, classReportSheets } from './class-performance.js';
import { approves, cardStudents, classResults, gradingOf, inClass, makeCards, markedCourses, records, reportClasses, termFor, type TermRow } from './access.js';

const STAFF = ['results.record', 'results.approve'] as const;
const term = (t: TermRow) => ({ id: t.id, name: t.name, year: t.year.name });
const COURSE = { include: { subject: true, class: { include: { teachers: CLASS_TEACHERS } }, teacher: { include: { user: { select: { fullName: true } } } } } } as const;
type Course = Prisma.CourseGetPayload<typeof COURSE>;
const isEmpty = (r: { classScore: number | null; examScore: number | null; rating: string | null; comment: string | null }) => r.classScore === null && r.examScore === null && !r.rating && !r.comment;

const pick = ({ classWeight, bands }: Scheme): Scheme => ({ classWeight, bands });
@Controller('results')
export class ResultsController {
  constructor(private readonly db: Db, private readonly papers: PapersService) {}

  // ---- Grading and the comments bank ----

  @Get('grading') @Can(...STAFF)
  grading(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => ({ ...(await gradingOf(tx)), confirmed: !!(await tx.gradingRules.count()) }));
  }
  /** Published cards keep the grades they were approved with. */
  @Put('grading') @Can('results.approve') @HttpCode(204)
  async setGrading(@CurrentSchool() ctx: SchoolCtx, @Body(zod(gradingSchema)) dto: z.output<typeof gradingSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const before = await gradingOf(tx);
      await tx.gradingRules.upsert({ where: { schoolId }, update: dto, create: { ...dto, schoolId } });
      const grades = (b: { grade: string; from: number }[]) => b.map((x) => `${x.grade} from ${x.from}`).join(', ');
      const plain = (g: z.output<typeof gradingSchema>) => ({ classWeight: g.classWeight, showPosition: g.showPosition, showAverage: g.showAverage, grades: grades(g.bands), ratings: g.ratings.join(', '), ...Object.fromEntries(CURRICULA.map((k) => [k, g.curricula[k] ? `Class work ${g.curricula[k].classWeight}%. ${grades(g.curricula[k].bands)}` : 'The school’s own rules'])) });
      await audit(tx, { schoolId, actor: ctx, action: 'results.grading_updated', entity: 'School', entityId: schoolId, detail: diff(plain(before), plain(dto)) });
    });
  }
  /** Which curriculum each subject in each class follows. */
  @Get('curricula') @Can('results.approve')
  courseRules(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => (await tx.schoolClass.findMany({ where: { isActive: true, courses: { some: {} } }, orderBy: [{ level: 'asc' }, { name: 'asc' }], include: { courses: { where: { subject: { gradeType: 'SCORE' } }, orderBy: { subject: { name: 'asc' } }, include: { subject: true } } } }))
      .map((c) => ({ id: c.id, name: c.name, courses: c.courses.map((k) => ({ id: k.id, subject: k.subject.name, curriculum: k.curriculum })) })));
  }
  @Put('curricula') @Can('results.approve') @HttpCode(204)
  async setCourseRules(@CurrentSchool() ctx: SchoolCtx, @Body(zod(courseRulesSchema)) { courses }: z.output<typeof courseRulesSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const before = new Map((await tx.course.findMany({ where: { id: { in: courses.map((k) => k.id) } }, include: { subject: true, class: true } })).map((k) => [k.id, k]));
      if (before.size !== courses.length) throw new NotFoundException('One of these subjects was not found');
      const changed = courses.filter((k) => before.get(k.id)!.curriculum !== k.curriculum);
      for (const curriculum of [...CURRICULA, null]) { const ids = changed.filter((k) => k.curriculum === curriculum).map((k) => k.id); if (ids.length) await tx.course.updateMany({ where: { id: { in: ids } }, data: { curriculum } }); }
      if (changed.length) await audit(tx, { schoolId, actor: ctx, action: 'results.curricula_set', entity: 'School', entityId: schoolId, detail: { subjects: changed.map((k) => `${before.get(k.id)!.class.name} ${before.get(k.id)!.subject.name}: ${k.curriculum ?? 'school rules'}`) } });
    });
  }
  @Get('comments') @Can(...STAFF)
  bank(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, (tx) => tx.bankComment.findMany({ orderBy: [{ kind: 'asc' }, { text: 'asc' }], select: { id: true, kind: true, text: true } }));
  }
  @Post('comments') @Can('results.approve')
  addComment(@CurrentSchool() ctx: SchoolCtx, @Body(zod(bankSchema)) dto: z.output<typeof bankSchema>) {
    return this.db.forSchool(ctx.school.id, (tx) => tx.bankComment.create({ data: { ...dto, schoolId: ctx.school.id }, select: { id: true, kind: true, text: true } }));
  }
  @Delete('comments/:id') @Can('results.approve') @HttpCode(204)
  async removeComment(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.forSchool(ctx.school.id, (tx) => tx.bankComment.delete({ where: { id } }));
  }

  // ---- Where everything stands ----

  @Get() @Can(...STAFF)
  overview(@CurrentSchool() ctx: SchoolCtx, @Query(zod(termQuerySchema)) q: z.output<typeof termQuerySchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const t = await termFor(tx, q.termId);
      if (!t) return { term: null, classes: [] };
      const courses = await tx.course.findMany({ where: { AND: [markedCourses(ctx), { class: { isActive: true } }] }, ...COURSE, orderBy: { subject: { name: 'asc' } } });
      const ids = [...new Set(courses.map((c) => c.classId))];
      const classes = await tx.schoolClass.findMany({ where: { OR: [{ id: { in: ids } }, { AND: [{ isActive: true }, reportClasses(ctx)] }] }, orderBy: [{ level: 'asc' }, { name: 'asc' }], include: { teachers: true, classReports: { where: { termId: t.id } }, _count: { select: { students: { where: { status: 'ACTIVE' } } } } } });
      const sheets = new Map((await tx.resultSheet.findMany({ where: { termId: t.id } })).map((s) => [s.courseId, s]));
      const entered = new Map((await tx.result.groupBy({ by: ['courseId'], where: { termId: t.id }, _count: { _all: true } })).map((r) => [r.courseId, r._count._all]));
      const written = new Map((await tx.reportCard.groupBy({ by: ['classId'], where: { termId: t.id, teacherRemark: { not: null } }, _count: { _all: true } })).map((r) => [r.classId, r._count._all]));
      const issued = new Map((await tx.reportCard.groupBy({ by: ['classId'], where: { termId: t.id, issuedAt: { not: null } }, _count: { _all: true, seenAt: true } })).map((r) => [r.classId, { cards: r._count._all, opened: r._count.seenAt }]));
      return { term: term(t), classes: classes.map((c) => ({
        issued: issued.get(c.id) ?? null, mine: c.teachers.some((x) => x.membershipId === ctx.membershipId),
        id: c.id, name: c.name, students: c._count.students, written: written.get(c.id) ?? 0, ...this.stage(c.classReports[0]), looksAfter: approves(ctx) || c.teachers.some((x) => x.membershipId === ctx.membershipId),
        courses: courses.filter((k) => k.classId === c.id).map((k) => ({ id: k.id, subject: k.subject.name, teacher: taughtBy(k.teacher, k.class.teachers), mine: k.teacherId === ctx.membershipId, entered: entered.get(k.id) ?? 0, handedIn: !!sheets.get(k.id)?.handedInAt, sentBack: sheets.get(k.id)?.sentBack ?? null })),
      })) };
    });
  }

  // ---- One subject ----

  @Get('courses/:id') @Can(...STAFF)
  sheet(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Query(zod(termQuerySchema)) q: z.output<typeof termQuerySchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const c = await this.course(tx, ctx, id);
      const t = await this.term(tx, q.termId);
      const grading = await gradingOf(tx);
      const sheet = await tx.resultSheet.findUnique({ where: { termId_courseId: { termId: t.id, courseId: id } } });
      const report = await tx.classReport.findUnique({ where: { termId_classId: { termId: t.id, classId: c.classId } } });
      const students = await tx.student.findMany({ where: inClass(t, c.classId), orderBy: { fullName: 'asc' }, select: { id: true, fullName: true, photo: { select: { id: true } }, results: { where: { termId: t.id, courseId: id } } } });
      const work = await tx.submission.findMany({ where: { mark: { not: null }, item: { courseId: id, termId: t.id, maxMark: { not: null } }, studentId: { in: students.map((s) => s.id) } }, select: { studentId: true, mark: true, item: { select: { maxMark: true } } } });
      const locked = !!sheet?.handedInAt || !!report?.submittedAt || !!report?.publishedAt;
      return {
        id, term: term(t), classId: c.classId, className: c.class.name, subject: c.subject.name, gradeType: c.subject.gradeType, teacher: taughtBy(c.teacher, c.class.teachers), curriculum: c.curriculum && grading.curricula[c.curriculum] ? c.curriculum : null, grading: { ...grading, ...pick(schemeFor(grading, c.curriculum)) },
        handedInAt: sheet?.handedInAt ?? null, handedInBy: sheet?.handedInBy ?? null, sentBack: sheet?.sentBack ?? null, ...this.stage(report),
        canEnter: this.mayEnter(ctx, c) && !locked, canReopen: !!sheet?.handedInAt && !report?.submittedAt && !report?.publishedAt && (approves(ctx) || this.mayEnter(ctx, c)),
        students: students.map((s) => {
          const r = s.results[0], own = work.filter((w) => w.studentId === s.id), max = own.reduce((n, w) => n + w.item.maxMark!, 0);
          return { id: s.id, fullName: s.fullName, photoId: s.photo?.id ?? null, classScore: r?.classScore ?? null, examScore: r?.examScore ?? null, rating: r?.rating ?? null, comment: r?.comment ?? null,
            /** Average of homework and quiz marks this term, out of 100. */
            fromWork: max ? Math.min(100, Math.round((own.reduce((n, w) => n + w.mark!, 0) / max) * 1000) / 10) : null, pieces: own.length };
        }),
      };
    });
  }

  @Put('courses/:id') @Can('results.record') @HttpCode(204)
  async save(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) courseId: string, @Body(zod(scoresSchema)) dto: z.output<typeof scoresSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const { c, t } = await this.openSheet(tx, ctx, courseId, dto.termId);
      const allowed = new Set((await tx.student.findMany({ where: { AND: [{ id: { in: dto.rows.map((r) => r.studentId) } }, inClass(t, c.classId)] }, select: { id: true } })).map((s) => s.id));
      if (dto.rows.some((r) => !allowed.has(r.studentId))) throw new BadRequestException('One of these students is not in this class. Refresh the page.');
      const { ratings } = await gradingOf(tx);
      const scored = c.subject.gradeType === 'SCORE';
      const before = new Map((await tx.result.findMany({ where: { termId: t.id, courseId } })).map((r) => [r.studentId, r]));
      const rows = dto.rows.map((r) => (scored ? { ...r, rating: null } : { ...r, classScore: null, examScore: null }));
      if (rows.some((r) => r.rating && !ratings.includes(r.rating) && before.get(r.studentId)?.rating !== r.rating)) throw new BadRequestException('Choose one of the school’s ratings');
      const same = (r: (typeof rows)[number]) => { const b = before.get(r.studentId); return b ? b.classScore === r.classScore && b.examScore === r.examScore && b.rating === r.rating && b.comment === r.comment : isEmpty(r); };
      const changed = rows.filter((r) => !same(r));
      if (!changed.length) return;
      await tx.result.deleteMany({ where: { termId: t.id, courseId, studentId: { in: changed.map((r) => r.studentId) } } });
      await tx.result.createMany({ data: changed.filter((r) => !isEmpty(r)).map((r) => ({ ...r, schoolId, termId: t.id, courseId, updatedBy: ctx.fullName })) });
      const names = new Map((await tx.student.findMany({ where: { id: { in: changed.map((r) => r.studentId) } }, select: { id: true, fullName: true } })).map((s) => [s.id, s.fullName]));
      const text = (r?: { classScore: number | null; examScore: number | null; rating: string | null }) => (!r ? 'none' : scored ? `${r.classScore ?? '-'}/${r.examScore ?? '-'}` : (r.rating ?? 'none'));
      // First entries are only counted. Changes to a mark that was already there are spelled out.
      const edits = changed.filter((r) => before.has(r.studentId) && text(before.get(r.studentId)) !== text(r)).map((r) => `${names.get(r.studentId)}: ${text(before.get(r.studentId))} to ${text(r)}`);
      await audit(tx, { schoolId, actor: ctx, action: 'results.marks_saved', entity: 'Course', entityId: courseId, detail: { class: c.class.name, subject: c.subject.name, term: t.name, new: changed.filter((r) => !before.has(r.studentId)).length, ...(edits.length ? { changes: edits } : {}) } });
    });
  }

  /** Finished: the class teacher can count on these marks. */
  @Post('courses/:id/hand-in') @Can('results.record') @HttpCode(204)
  async handIn(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) courseId: string, @Body(zod(termBodySchema)) { termId }: z.output<typeof termBodySchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const { c, t } = await this.openSheet(tx, ctx, courseId, termId);
      const { classWeight } = schemeFor(await gradingOf(tx), c.curriculum);
      const rows = await tx.result.findMany({ where: { termId, courseId } });
      if (!rows.length) throw new BadRequestException('Enter and save the marks first. A subject without marks is left off the reports.');
      const done = rows.filter((r) => (c.subject.gradeType === 'SCORE' ? totalScore(r, classWeight) !== null : !!r.rating)).length;
      const data = { handedInAt: new Date(), handedInBy: ctx.fullName, sentBack: null };
      await tx.resultSheet.upsert({ where: { termId_courseId: { termId, courseId } }, update: data, create: { ...data, schoolId, termId, courseId } });
      await audit(tx, { schoolId, actor: ctx, action: 'results.handed_in', entity: 'Course', entityId: courseId, detail: { class: c.class.name, subject: c.subject.name, term: t.name, complete: done } });
    });
  }
  /** Opens a subject again: the teacher's own second thoughts, or the class teacher or Headteacher asking for a change. */
  @Post('courses/:id/send-back') @Can(...STAFF) @HttpCode(204)
  async sheetBack(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) courseId: string, @Body(zod(sendBackSchema)) { termId, note }: z.output<typeof sendBackSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const c = await this.course(tx, ctx, courseId);
      const report = await tx.classReport.findUnique({ where: { termId_classId: { termId, classId: c.classId } } });
      if (report?.publishedAt) throw new BadRequestException('These reports are published. Take them back first.');
      if (report?.submittedAt && !approves(ctx)) throw new BadRequestException('The Headteacher has these reports now. Ask for the class to be sent back.');
      const { count } = await tx.resultSheet.updateMany({ where: { termId, courseId, handedInAt: { not: null } }, data: { handedInAt: null, handedInBy: null, sentBack: note } });
      if (!count) throw new BadRequestException('This subject has not been handed in');
      // The class cannot stay finished with a subject open.
      await tx.classReport.updateMany({ where: { termId, classId: c.classId }, data: { submittedAt: null, submittedBy: null } });
      await notify(tx, schoolId, [c.teacherId, ...(c.teacherId ? [] : c.class.teachers.map((x) => x.membershipId))].filter((m) => m !== ctx.membershipId), { title: `${c.subject.name} marks for ${c.class.name} need another look: ${note}`, link: `/results/courses/${courseId}` });
      await audit(tx, { schoolId, actor: ctx, action: 'results.sent_back', entity: 'Course', entityId: courseId, detail: { class: c.class.name, subject: c.subject.name, note } });
    });
  }

  // ---- One class ----

  @Get('classes/:id') @Can(...STAFF)
  oneClass(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Query(zod(termQuerySchema)) q: z.output<typeof termQuerySchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      await this.reportClass(tx, ctx, id);
      const t = await this.term(tx, q.termId);
      const r = await classResults(tx, t, id);
      const report = await tx.classReport.findUnique({ where: { termId_classId: { termId: t.id, classId: id } } });
      const sheets = new Map((await tx.resultSheet.findMany({ where: { termId: t.id, course: { classId: id } } })).map((s) => [s.courseId, s]));
      const open = !report?.publishedAt;
      return {
        id, name: r.class.name, term: term(t), teachers: r.teachers, grading: r.grading, ...this.stage(report), submittedBy: report?.submittedBy ?? null, publishedBy: report?.publishedBy ?? null,
        can: { comment: records(ctx) && open && (approves(ctx) || !report?.submittedAt), headRemark: approves(ctx) && open, submit: records(ctx) && open && !report?.submittedAt, approve: approves(ctx) },
        subjects: r.class.courses.map((k) => {
          const used = r.courses.some((x) => x.id === k.id);
          const totals = r.rows.flatMap((x) => { const n = x.subjects.find((s) => s.courseId === k.id)?.total; return n === null || n === undefined ? [] : [n]; });
          return { id: k.id, name: k.subject.name, teacher: k.teacher?.user.fullName ?? (r.teachers.length === 1 ? r.teachers[0]! : null), gradeType: k.subject.gradeType, used, handedIn: !!sheets.get(k.id)?.handedInAt, count: totals.length,
            average: totals.length ? Math.round((totals.reduce((n, x) => n + x, 0) / totals.length) * 10) / 10 : null, highest: totals.length ? Math.max(...totals) : null, lowest: totals.length ? Math.min(...totals) : null };
        }),
        students: r.rows.map((x) => ({
          id: x.student.id, fullName: x.student.fullName, photoId: x.student.photo?.id ?? null, average: x.average, place: x.place, attendance: x.attendance, cardId: x.card?.issuedAt ? x.card.id : null, seenAt: x.card?.seenAt ?? null,
          subjects: x.subjects.map((s) => ({ courseId: s.courseId, total: s.total, grade: s.grade, remark: s.remark })),
          comments: Object.fromEntries(COMMENT_KINDS.map((k) => [k, x.card?.[k] ?? null])),
        })),
      };
    }, LONG);
  }
  /** The cards of a whole class, to check before publishing and to print. */
  @Get('classes/:id/cards') @Can(...STAFF)
  classCards(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Query(zod(termQuerySchema)) q: z.output<typeof termQuerySchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      await this.reportClass(tx, ctx, id);
      const t = await this.term(tx, q.termId);
      const issued = await tx.reportCard.findMany({ where: { termId: t.id, classId: id, issuedAt: { not: null } }, orderBy: { student: { fullName: 'asc' } } });
      if (issued.length) return { draft: false, cards: issued.map((c) => c.issued as IssuedCard) };
      return { draft: true, cards: (await makeCards(tx, t, id, '')).map((c) => c.card) };
    }, LONG);
  }

  @Put('classes/:id/students/:studentId') @Can('results.record', 'results.approve') @HttpCode(204)
  async comment(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) classId: string, @Param('studentId', ParseUUIDPipe) studentId: string, @Body(zod(cardSchema)) { termId, ...dto }: z.output<typeof cardSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      await this.reportClass(tx, ctx, classId);
      const t = await this.term(tx, termId);
      const report = await tx.classReport.findUnique({ where: { termId_classId: { termId, classId } } });
      if (report?.publishedAt) throw new BadRequestException('These reports are published. Take them back first.');
      if (report?.submittedAt && !approves(ctx)) throw new BadRequestException('The Headteacher has these reports now');
      if (!records(ctx) && COMMENT_KINDS.some((k) => k !== 'headRemark' && dto[k] !== undefined)) throw new ForbiddenException('Only teachers write these comments');
      if (dto.headRemark !== undefined && !approves(ctx)) throw new ForbiddenException('Only the Headteacher writes this remark');
      if (!(await tx.student.count({ where: { AND: [{ id: studentId }, inClass(t, classId)] } }))) throw new NotFoundException('Student not found');
      await tx.reportCard.upsert({ where: { termId_studentId: { termId, studentId } }, update: { ...dto, classId }, create: { ...dto, schoolId, termId, classId, studentId } });
    });
  }

  @Post('classes/:id/submit') @Can('results.record') @HttpCode(204)
  async submit(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) classId: string, @Body(zod(termBodySchema)) { termId }: z.output<typeof termBodySchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const c = await this.lockReport(tx, ctx, classId, termId);
      if (c.report.submittedAt) throw new ConflictException('These reports were already sent');
      const marked = await tx.course.findMany({ where: { classId, results: { some: { termId } } }, orderBy: { subject: { name: 'asc' } }, include: { subject: true, resultSheets: { where: { termId } } } });
      if (!marked.length) throw new BadRequestException('No marks have been entered for this class yet');
      const open = marked.filter((k) => !k.resultSheets[0]?.handedInAt).map((k) => k.subject.name);
      if (open.length) throw new BadRequestException(`Still open: ${open.join(', ')}. Each subject must be handed in first.`);
      await tx.classReport.update({ where: { termId_classId: { termId, classId } }, data: { submittedAt: new Date(), submittedBy: ctx.fullName, sentBack: null } });
      const heads = await tx.membership.findMany({ where: { roles: { has: 'HEADTEACHER' }, status: 'ACTIVE', id: { not: ctx.membershipId } }, select: { id: true } });
      await notify(tx, schoolId, heads.map((h) => h.id), { title: `${c.name} reports are ready for your approval`, link: `/results/classes/${classId}` });
      await audit(tx, { schoolId, actor: ctx, action: 'results.class_sent', entity: 'SchoolClass', entityId: classId, detail: { class: c.name, subjects: marked.map((k) => k.subject.name) } });
    });
  }
  @Post('classes/:id/send-back') @Can('results.approve') @HttpCode(204)
  async classBack(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) classId: string, @Body(zod(sendBackSchema)) { termId, note }: z.output<typeof sendBackSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const c = await this.lockReport(tx, ctx, classId, termId);
      if (!c.report.submittedAt) throw new ConflictException('These reports are not waiting for approval');
      await tx.classReport.update({ where: { termId_classId: { termId, classId } }, data: { submittedAt: null, submittedBy: null, sentBack: note } });
      await notify(tx, schoolId, c.teachers.map((x) => x.membershipId), { title: `${c.name} reports came back: ${note}`, link: `/results/classes/${classId}` });
      await audit(tx, { schoolId, actor: ctx, action: 'results.class_sent_back', entity: 'SchoolClass', entityId: classId, detail: { class: c.name, note } });
    });
  }
  /** Approves the class. From here families see the cards, and the cards no longer change. */
  @Post('classes/:id/publish') @Can('results.approve')
  publish(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) classId: string, @Body(zod(termBodySchema)) { termId }: z.output<typeof termBodySchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      const c = await this.lockReport(tx, ctx, classId, termId);
      if (!c.report.submittedAt) throw new ConflictException('The class teacher has not sent these reports yet');
      const t = await this.term(tx, termId);
      const now = new Date();
      const cards = (await makeCards(tx, t, classId, ctx.fullName)).filter(({ card }) => card.subjects.some((s) => s.classScore !== null || s.examScore !== null || s.remark || s.comment));
      const ids = new Map<string, string>();
      for (const { studentId, card } of cards) {
        const data = { classId, issued: card, issuedAt: now };
        ids.set(studentId, (await tx.reportCard.upsert({ where: { termId_studentId: { termId, studentId } }, update: data, create: { ...data, schoolId, termId, studentId }, select: { id: true } })).id);
      }
      await tx.classReport.update({ where: { termId_classId: { termId, classId } }, data: { publishedAt: now, publishedBy: ctx.fullName, sentBack: null } });
      for (const f of await familiesOf(tx, { id: { in: [...ids.keys()] } })) await notify(tx, schoolId, everyone([f]), { title: `${f.fullName}’s report card for ${t.name} is ready`, link: `/results/cards/${ids.get(f.id)}` });
      await audit(tx, { schoolId, actor: ctx, action: 'results.published', entity: 'SchoolClass', entityId: classId, detail: { class: c.name, term: t.name, cards: cards.length } });
      return { cards: cards.length };
    }, LONG);
  }
  /** Takes published cards back so a mistake can be put right. Families stop seeing them at once. */
  @Post('classes/:id/withdraw') @Can('results.approve') @HttpCode(204)
  async withdraw(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) classId: string, @Body(zod(sendBackSchema)) { termId, note }: z.output<typeof sendBackSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const c = await this.lockReport(tx, ctx, classId, termId, true);
      const cards = await tx.reportCard.findMany({ where: { termId, classId, issuedAt: { not: null } }, select: { id: true } });
      for (const { id } of cards) await forget(tx, `/results/cards/${id}`);
      await tx.$executeRaw`UPDATE "ReportCard" SET "issued" = NULL, "issuedAt" = NULL WHERE "termId" = ${termId}::uuid AND "classId" = ${classId}::uuid`;
      await tx.classReport.update({ where: { termId_classId: { termId, classId } }, data: { publishedAt: null, publishedBy: null, submittedAt: null, submittedBy: null, sentBack: note } });
      await notify(tx, schoolId, c.teachers.map((x) => x.membershipId).filter((m) => m !== ctx.membershipId), { title: `${c.name} reports were taken back: ${note}`, link: `/results/classes/${classId}` });
      await audit(tx, { schoolId, actor: ctx, action: 'results.withdrawn', entity: 'SchoolClass', entityId: classId, detail: { class: c.name, cards: cards.length, note } });
    });
  }

  // ---- Cards ----

  @Get('cards') @Can(...STAFF, 'students.view.children', 'students.view.self')
  cards(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rows = await tx.reportCard.findMany({ where: { issuedAt: { not: null }, student: myStudents(ctx) }, include: { student: { select: { id: true, fullName: true } } }, orderBy: [{ term: { startsOn: 'desc' } }, { student: { fullName: 'asc' } }] });
      return rows.map((r) => this.brief(r));
    });
  }
  @Get('students/:id/cards') @Can(...STAFF, 'students.manage', 'students.view.children', 'students.view.self')
  studentCards(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) studentId: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const s = await tx.student.findFirst({ where: { AND: [{ id: studentId }, cardStudents(ctx)] }, include: { reportCards: { where: { issuedAt: { not: null } }, orderBy: { term: { startsOn: 'desc' } } } } });
      if (!s) throw new NotFoundException('Student not found');
      return s.reportCards.map((r) => this.brief({ ...r, student: s }));
    });
  }
  @Get('cards/:id/pdf') @Can(...STAFF, 'students.manage', 'students.view.children', 'students.view.self')
  async cardPdf(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Query(zod(pdfQuerySchema)) q: z.output<typeof pdfQuerySchema>, @Res({ passthrough: true }) res: Response) {
    const c = await this.card(ctx, id);
    return pdfFile(res, `report-card-${c.student.admissionNo.replace(/[^\w-]+/g, '-')}.pdf`, await cardsPdf(await this.papers.letterhead(ctx.school.id), [c], 'Report card'), q.show);
  }
  /** One sheet with the whole class: every subject, average and place, and how each subject went. For staff only. */
  @Get('classes/:id/report') @Can(...STAFF)
  async classReportFile(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Query(zod(classReportQuerySchema)) q: z.output<typeof classReportQuerySchema>, @Res({ passthrough: true }) res: Response) {
    const d = await this.db.forSchool(ctx.school.id, async (tx) => {
      await this.reportClass(tx, ctx, id);
      const t = await this.term(tx, q.termId), r = await classResults(tx, t, id);
      if (!r.courses.length || !r.rows.length) throw new BadRequestException('There are no marks for this class in this term yet');
      const report = await tx.classReport.findUnique({ where: { termId_classId: { termId: t.id, classId: id } } });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'results.class_report_made', entity: 'SchoolClass', entityId: id, detail: { class: r.class.name, term: t.name } });
      return classPerformance(r, { term: `${t.name}, ${t.year.name}`, approved: !!report?.publishedAt });
    });
    const file = `class-report-${d.className.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    if (q.format === 'xlsx') return xlsxFile(res, `${file}.xlsx`, writeXlsx(classReportSheets(d)));
    return pdfFile(res, `${file}.pdf`, await classReportPdf(await this.papers.letterhead(ctx.school.id), d, new Date().toISOString().slice(0, 10)), true);
  }
  /** Every approved card of a class in one file. Drafts are never put on paper. */
  @Get('classes/:id/cards/pdf') @Can(...STAFF)
  async classCardsPdf(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Query(zod(pdfQuerySchema)) q: z.output<typeof pdfQuerySchema>, @Res({ passthrough: true }) res: Response) {
    const { draft, cards } = await this.classCards(ctx, id, { termId: q.termId });
    if (draft || !cards.length) throw new BadRequestException('These report cards are not approved yet');
    return pdfFile(res, `report-cards-${cards[0]!.className.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`, await cardsPdf(await this.papers.letterhead(ctx.school.id), cards, `Report cards, ${cards[0]!.className}`), q.show);
  }

  @Get('cards/:id') @Can(...STAFF, 'students.manage', 'students.view.children', 'students.view.self')
  card(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const c = await tx.reportCard.findFirst({ where: { id, issuedAt: { not: null }, student: cardStudents(ctx) } });
      if (!c) throw new NotFoundException('This report card is not available. The school may be correcting it.');
      // The school sees whether a family has opened it.
      if (!c.seenAt && ctx.permissions.includes('students.view.children') && (await tx.guardianLink.count({ where: { studentId: c.studentId, membershipId: ctx.membershipId } }))) await tx.reportCard.updateMany({ where: { id, seenAt: null }, data: { seenAt: new Date() } });
      return c.issued as IssuedCard;
    });
  }

  // ---- Helpers ----

  private brief(r: { id: string; issued: unknown; issuedAt: Date | null; seenAt: Date | null; student: { id: string; fullName: string } }) {
    const card = r.issued as IssuedCard;
    return { id: r.id, studentId: r.student.id, fullName: r.student.fullName, className: card.className, term: card.term, year: card.year, average: card.average, issuedAt: r.issuedAt, isNew: !r.seenAt };
  }
  private stage(r?: { submittedAt: Date | null; publishedAt: Date | null; sentBack: string | null } | null) {
    return { stage: r?.publishedAt ? 'PUBLISHED' as const : r?.submittedAt ? 'SENT' as const : 'OPEN' as const, returned: r?.sentBack ?? null };
  }
  private async term(tx: Tx, id?: string) {
    const t = await termFor(tx, id);
    if (!t) throw new BadRequestException('Add a school term first');
    return t;
  }
  private readonly mayEnter = (ctx: SchoolCtx, c: Course) => records(ctx) && (approves(ctx) || c.teacherId === ctx.membershipId || c.class.teachers.some((t) => t.membershipId === ctx.membershipId));
  private async course(tx: Tx, ctx: SchoolCtx, id: string) {
    const c = await tx.course.findFirst({ where: { AND: [{ id }, markedCourses(ctx)] }, ...COURSE });
    if (!c) throw new NotFoundException('Subject not found');
    return c;
  }
  private async openSheet(tx: Tx, ctx: SchoolCtx, id: string, termId: string) {
    const c = await this.course(tx, ctx, id);
    // Waits for anyone handing in or publishing the same class.
    await tx.$queryRaw`SELECT id FROM "SchoolClass" WHERE id = ${c.classId}::uuid FOR UPDATE`;
    const t = await this.term(tx, termId);
    const sheet = await tx.resultSheet.findUnique({ where: { termId_courseId: { termId, courseId: id } } });
    const report = await tx.classReport.findUnique({ where: { termId_classId: { termId, classId: c.classId } } });
    if (report?.publishedAt) throw new ConflictException('These reports are published, so the marks are closed');
    if (sheet?.handedInAt || report?.submittedAt) throw new ConflictException('These marks were handed in. Open them again first.');
    return { c, t };
  }
  private async reportClass(tx: Tx, ctx: SchoolCtx, id: string) {
    const c = await tx.schoolClass.findFirst({ where: { AND: [{ id }, reportClasses(ctx)] }, include: { teachers: true } });
    if (!c) throw new NotFoundException('Class not found');
    return c;
  }
  private async lockReport(tx: Tx, ctx: SchoolCtx, classId: string, termId: string, published = false) {
    const c = await this.reportClass(tx, ctx, classId);
    await this.term(tx, termId);
    await tx.$queryRaw`SELECT id FROM "SchoolClass" WHERE id = ${classId}::uuid FOR UPDATE`;
    const report = await tx.classReport.upsert({ where: { termId_classId: { termId, classId } }, update: {}, create: { schoolId: ctx.school.id, termId, classId } });
    if (!!report.publishedAt !== published) throw new ConflictException(published ? 'These reports are not published' : 'These reports are already published');
    return { ...c, report };
  }
}
