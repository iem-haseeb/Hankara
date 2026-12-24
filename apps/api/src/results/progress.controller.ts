import { BadRequestException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import { pdfQuerySchema } from '@hankra/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { pdfFile } from '../common/files.js';
import { zod } from '../common/zod.pipe.js';
import { Db, type Tx } from '../db/db.service.js';
import { transcriptPdf } from '../papers/documents.js';
import { PapersService } from '../papers/papers.service.js';
import { myStudents, today } from '../students/records.js';
import { cardStudents } from './access.js';
import { progressOf, transcriptOf } from './progress.js';

const SEE = ['results.record', 'results.approve', 'students.manage', 'students.view.children', 'students.view.self'] as const;

@Controller('results')
export class ProgressController {
  constructor(private readonly db: Db, private readonly papers: PapersService) {}

  /** For a family: every child, subject by subject. */
  @Get('progress') @Can('students.view.children', 'students.view.self')
  mine(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const out = [];
      for (const s of await tx.student.findMany({ where: { AND: [{ status: 'ACTIVE' }, myStudents(ctx)] }, orderBy: { fullName: 'asc' }, select: { id: true } })) out.push(await progressOf(tx, s.id));
      return out;
    });
  }
  @Get('students/:id/progress') @Can(...SEE)
  progress(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => { await this.check(tx, ctx, id); return progressOf(tx, id); });
  }
  @Get('students/:id/transcript') @Can(...SEE)
  transcript(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => { await this.check(tx, ctx, id); return transcriptOf(tx, id); });
  }
  /** A paper that goes out into the world, so the school can see who made it. */
  @Get('students/:id/transcript/pdf') @Can(...SEE)
  async transcriptPdf(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string, @Query(zod(pdfQuerySchema)) q: z.output<typeof pdfQuerySchema>, @Res({ passthrough: true }) res: Response) {
    const t = await this.db.forSchool(ctx.school.id, async (tx) => {
      await this.check(tx, ctx, id);
      const t = await transcriptOf(tx, id);
      if (!t.years.length) throw new BadRequestException('There is no approved report card yet, so there is nothing to put on a transcript');
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'results.transcript_made', entity: 'Student', entityId: id, detail: { student: t.student.fullName } });
      return t;
    });
    return pdfFile(res, `transcript-${t.student.admissionNo.replace(/[^\w-]+/g, '-')}.pdf`, await transcriptPdf(await this.papers.letterhead(ctx.school.id), t, today()), q.show);
  }
  private async check(tx: Tx, ctx: SchoolCtx, id: string) {
    if (!(await tx.student.count({ where: { AND: [{ id }, cardStudents(ctx)] } }))) throw new NotFoundException('Student not found');
  }
}
