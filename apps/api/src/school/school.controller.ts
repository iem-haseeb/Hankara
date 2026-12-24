import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import {
  academicYearSchema, admissionNumberSchema, auditQuerySchema, classSchema, departmentSchema, schoolProfileSchema, subjectSchema, termSchema,
} from '@hankra/shared';
import type { z } from 'zod';
import { audit, diff } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db, type Tx } from '../db/db.service.js';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dates = <T extends { startsOn: Date; endsOn: Date }>(row: T) => ({ ...row, startsOn: iso(row.startsOn), endsOn: iso(row.endsOn) });
const clash = (message: string) => new BadRequestException({ message, fields: { startsOn: message } });

@Controller('school')
export class SchoolController {
  constructor(private readonly db: Db) {}

  @Get() @Can('school.view')
  profile(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, (tx) => tx.school.findUniqueOrThrow({ where: { id: ctx.school.id } }));
  }
  @Put() @Can('school.manage')
  updateProfile(@CurrentSchool() ctx: SchoolCtx, @Body(zod(schoolProfileSchema)) dto: z.output<typeof schoolProfileSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const before = await tx.school.findUniqueOrThrow({ where: { id: ctx.school.id } });
      const after = await tx.school.update({ where: { id: ctx.school.id }, data: dto });
      await this.log(tx, ctx, 'school.updated', 'School', after.id, diff(before, dto));
      return after;
    });
  }

  @Put('admission-numbers') @Can('school.manage') @HttpCode(204)
  async admissionNumbers(@CurrentSchool() ctx: SchoolCtx, @Body(zod(admissionNumberSchema)) dto: z.output<typeof admissionNumberSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const before = await tx.school.findUniqueOrThrow({ where: { id: ctx.school.id } });
      await tx.school.update({ where: { id: ctx.school.id }, data: dto });
      await this.log(tx, ctx, 'school.numbering_updated', 'School', ctx.school.id, diff(before, dto));
    });
  }

  // ---- Academic years and terms ----

  @Get('years') @Can('school.view')
  years(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rows = await tx.academicYear.findMany({ orderBy: { startsOn: 'desc' }, include: { terms: { orderBy: { startsOn: 'asc' } } } });
      return rows.map((y) => ({ ...dates(y), terms: y.terms.map(dates) }));
    });
  }
  @Post('years') @Can('academics.manage')
  addYear(@CurrentSchool() ctx: SchoolCtx, @Body(zod(academicYearSchema)) dto: z.output<typeof academicYearSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      await this.checkYear(tx, ctx, dto);
      const row = await tx.academicYear.create({ data: { schoolId: ctx.school.id, name: dto.name, startsOn: day(dto.startsOn), endsOn: day(dto.endsOn) } });
      await this.log(tx, ctx, 'year.created', 'AcademicYear', row.id, dto);
      return dates(row);
    });
  }
  @Put('years/:id') @Can('academics.manage')
  updateYear(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Body(zod(academicYearSchema)) dto: z.output<typeof academicYearSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      await this.checkYear(tx, ctx, dto, id);
      const before = await tx.academicYear.findUniqueOrThrow({ where: { id }, include: { terms: true } });
      if (before.terms.some((t) => t.startsOn < day(dto.startsOn) || t.endsOn > day(dto.endsOn))) throw clash('These dates would leave a term outside the year');
      const row = await tx.academicYear.update({ where: { id }, data: { name: dto.name, startsOn: day(dto.startsOn), endsOn: day(dto.endsOn) } });
      await this.log(tx, ctx, 'year.updated', 'AcademicYear', id, diff({ name: before.name, startsOn: iso(before.startsOn), endsOn: iso(before.endsOn) }, dto));
      return dates(row);
    });
  }
  @Post('years/:id/terms') @Can('academics.manage')
  addTerm(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) yearId: string, @Body(zod(termSchema)) dto: z.output<typeof termSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      await this.checkTerm(tx, ctx, yearId, dto);
      const row = await tx.term.create({ data: { schoolId: ctx.school.id, yearId, name: dto.name, startsOn: day(dto.startsOn), endsOn: day(dto.endsOn) } });
      await this.log(tx, ctx, 'term.created', 'Term', row.id, dto);
      return dates(row);
    });
  }
  @Put('terms/:id') @Can('academics.manage')
  updateTerm(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Body(zod(termSchema)) dto: z.output<typeof termSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const before = await tx.term.findUniqueOrThrow({ where: { id } });
      await this.checkTerm(tx, ctx, before.yearId, dto, id);
      const row = await tx.term.update({ where: { id }, data: { name: dto.name, startsOn: day(dto.startsOn), endsOn: day(dto.endsOn) } });
      await this.log(tx, ctx, 'term.updated', 'Term', id, diff({ name: before.name, startsOn: iso(before.startsOn), endsOn: iso(before.endsOn) }, dto));
      return dates(row);
    });
  }
  /** Makes a term, and the year it belongs to, the current one. */
  @Post('terms/:id/current') @Can('academics.manage') @HttpCode(204)
  async setCurrentTerm(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      await this.lockSchool(tx, ctx);
      const term = await tx.term.findUniqueOrThrow({ where: { id }, include: { year: true } });
      await tx.term.updateMany({ where: { isCurrent: true }, data: { isCurrent: false } });
      await tx.academicYear.updateMany({ where: { isCurrent: true }, data: { isCurrent: false } });
      await tx.academicYear.update({ where: { id: term.yearId }, data: { isCurrent: true } });
      await tx.term.update({ where: { id }, data: { isCurrent: true } });
      await this.log(tx, ctx, 'term.made_current', 'Term', id, { term: term.name, year: term.year.name });
    });
  }

  // ---- Classes, subjects, departments ----

  @Get('classes') @Can('school.view')
  classes(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rows = await tx.schoolClass.findMany({
        orderBy: [{ level: 'asc' }, { name: 'asc' }],
        include: { teachers: { select: { membership: { select: { user: { select: { fullName: true } } } } } } },
      });
      return rows.map(({ teachers, ...c }) => ({ ...c, teachers: teachers.map((t) => t.membership.user.fullName) }));
    });
  }
  @Post('classes') @Can('academics.manage')
  addClass(@CurrentSchool() ctx: SchoolCtx, @Body(zod(classSchema)) dto: z.output<typeof classSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const row = await tx.schoolClass.create({ data: { ...dto, schoolId: ctx.school.id } });
      await this.log(tx, ctx, 'class.created', 'SchoolClass', row.id, dto);
      return row;
    });
  }
  @Put('classes/:id') @Can('academics.manage')
  updateClass(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Body(zod(classSchema)) dto: z.output<typeof classSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const before = await tx.schoolClass.findUniqueOrThrow({ where: { id } });
      const row = await tx.schoolClass.update({ where: { id }, data: dto });
      await this.log(tx, ctx, 'class.updated', 'SchoolClass', id, { name: before.name, ...diff(before, dto) });
      return row;
    });
  }

  @Get('subjects') @Can('school.view')
  subjects(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, (tx) => tx.subject.findMany({ orderBy: { name: 'asc' } }));
  }
  @Post('subjects') @Can('academics.manage')
  addSubject(@CurrentSchool() ctx: SchoolCtx, @Body(zod(subjectSchema)) dto: z.output<typeof subjectSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const row = await tx.subject.create({ data: { ...dto, schoolId: ctx.school.id } });
      await this.log(tx, ctx, 'subject.created', 'Subject', row.id, dto);
      return row;
    });
  }
  @Put('subjects/:id') @Can('academics.manage')
  updateSubject(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Body(zod(subjectSchema)) dto: z.output<typeof subjectSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const before = await tx.subject.findUniqueOrThrow({ where: { id } });
      const row = await tx.subject.update({ where: { id }, data: dto });
      await this.log(tx, ctx, 'subject.updated', 'Subject', id, { name: before.name, ...diff(before, dto) });
      return row;
    });
  }

  @Get('departments') @Can('school.view')
  departments(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, (tx) => tx.department.findMany({ orderBy: { name: 'asc' } }));
  }
  @Post('departments') @Can('academics.manage')
  addDepartment(@CurrentSchool() ctx: SchoolCtx, @Body(zod(departmentSchema)) dto: z.output<typeof departmentSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const row = await tx.department.create({ data: { ...dto, schoolId: ctx.school.id } });
      await this.log(tx, ctx, 'department.created', 'Department', row.id, dto);
      return row;
    });
  }
  @Put('departments/:id') @Can('academics.manage')
  updateDepartment(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Body(zod(departmentSchema)) dto: z.output<typeof departmentSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const before = await tx.department.findUniqueOrThrow({ where: { id } });
      const row = await tx.department.update({ where: { id }, data: dto });
      await this.log(tx, ctx, 'department.updated', 'Department', id, { name: before.name, ...diff(before, dto) });
      return row;
    });
  }

  // ---- Activity log ----

  @Get('audit') @Can('audit.view')
  auditLog(@CurrentSchool() ctx: SchoolCtx, @Query(zod(auditQuerySchema)) q: z.output<typeof auditQuerySchema>) {
    // Ids are UUIDv7, which sort by time, so the last id doubles as the page cursor.
    return this.db.forSchool(ctx.school.id, (tx) =>
      tx.auditLog.findMany({
        where: { id: q.before ? { lt: q.before } : undefined, action: q.action ? { startsWith: q.action } : undefined },
        orderBy: { id: 'desc' }, take: 50,
        select: { id: true, actorName: true, action: true, entity: true, detail: true, ip: true, createdAt: true },
      }));
  }

  // ---- Helpers ----

  private log(tx: Tx, ctx: SchoolCtx, action: string, entity: string, entityId: string, detail: object) {
    return audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity, entityId, detail: { ...detail } });
  }
  /** Date checks read, then write. Taking turns per school stops two requests both passing the check. */
  private lockSchool(tx: Tx, ctx: SchoolCtx) {
    return tx.$queryRaw`SELECT id FROM "School" WHERE id = ${ctx.school.id}::uuid FOR UPDATE`;
  }
  private async checkYear(tx: Tx, ctx: SchoolCtx, dto: { startsOn: string; endsOn: string }, except?: string) {
    await this.lockSchool(tx, ctx);
    const other = await tx.academicYear.findFirst({ where: { id: { not: except }, startsOn: { lte: day(dto.endsOn) }, endsOn: { gte: day(dto.startsOn) } } });
    if (other) throw clash(`These dates overlap ${other.name}`);
  }
  private async checkTerm(tx: Tx, ctx: SchoolCtx, yearId: string, dto: { startsOn: string; endsOn: string }, except?: string) {
    await this.lockSchool(tx, ctx);
    const year = await tx.academicYear.findUniqueOrThrow({ where: { id: yearId } });
    if (day(dto.startsOn) < year.startsOn || day(dto.endsOn) > year.endsOn) throw clash(`The term must fall within ${year.name}`);
    const other = await tx.term.findFirst({ where: { yearId, id: { not: except }, startsOn: { lte: day(dto.endsOn) }, endsOn: { gte: day(dto.startsOn) } } });
    if (other) throw clash(`These dates overlap ${other.name}`);
  }
}
