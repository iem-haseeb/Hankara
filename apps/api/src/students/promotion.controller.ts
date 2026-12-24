import { BadRequestException, Body, Controller, HttpCode, Post } from '@nestjs/common';
import { promoteSchema } from '@hankra/shared';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db, LONG } from '../db/db.service.js';
import { closeAccounts, day, eventRow, lockStudents, today, type NewEvent } from './records.js';

/** The start of a new school year: every class moves up in one step, and each student's old class stays in their history. */
@Controller('students')
export class PromotionController {
  constructor(private readonly db: Db) {}

  @Post('promote') @Can('students.manage') @HttpCode(200)
  promote(@CurrentSchool() ctx: SchoolCtx, @Body(zod(promoteSchema)) dto: z.output<typeof promoteSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      await lockStudents(tx, schoolId);
      const year = await tx.academicYear.findUnique({ where: { id: dto.yearId } });
      const current = await tx.academicYear.findFirst({ where: { isCurrent: true } });
      if (!year || (current && year.startsOn < current.startsOn)) throw new BadRequestException('Choose the school year they are moving into');
      if (dto.on > today()) throw new BadRequestException({ message: 'The date cannot be in the future', fields: { on: 'The date cannot be in the future' } });
      const classes = new Map((await tx.schoolClass.findMany()).map((c) => [c.id, c]));
      const to = new Map(dto.moves.map((m) => [m.classId, m.toClassId]));
      if (to.size !== dto.moves.length || dto.moves.some((m) => !classes.has(m.classId) || (m.toClassId && !classes.get(m.toClassId)?.isActive))) throw new BadRequestException('Choose classes that are in use, each one once');

      // Everyone is read before anyone is moved, so the order of the classes cannot matter.
      const students = await tx.student.findMany({ where: { status: 'ACTIVE', classId: { in: [...to.keys()] } }, select: { id: true, classId: true } });
      const done = new Set((await tx.studentEvent.findMany({ where: { yearId: year.id, type: { in: ['PROMOTED', 'REPEATED'] } }, select: { studentId: true } })).map((e) => e.studentId));
      const stay = new Set(dto.stay);
      const events: NewEvent[] = [];
      const groups = new Map<string | null, string[]>();
      for (const s of students) {
        if (done.has(s.id)) continue;
        const target = stay.has(s.id) ? s.classId : to.get(s.classId!)!;
        const type = target === s.classId ? 'REPEATED' : target ? 'PROMOTED' : 'GRADUATED';
        events.push({ studentId: s.id, type, on: dto.on, yearId: year.id, fromClassId: s.classId, toClassId: target });
        if (type !== 'REPEATED') groups.set(target, [...(groups.get(target) ?? []), s.id]);
      }
      for (const [classId, ids] of groups)
        await tx.student.updateMany({ where: { id: { in: ids } }, data: classId ? { classId } : { classId: null, status: 'GRADUATED', leftOn: day(dto.on) } });
      await closeAccounts(tx, schoolId, groups.get(null) ?? []);
      await tx.studentEvent.createMany({ data: events.map((e) => eventRow(ctx, e)) });
      // Students registered ahead for this year join the class chosen then, unless something else happened to them since.
      const waiting = await tx.student.findMany({ where: { status: 'ACTIVE', classId: null, events: { some: { type: 'ADMITTED', yearId: year.id, toClass: { isActive: true } } } }, include: { events: { orderBy: { id: 'desc' }, take: 1 } } });
      let joined = 0;
      for (const w of waiting) if (w.events[0]?.type === 'ADMITTED') { await tx.student.update({ where: { id: w.id }, data: { classId: w.events[0].toClassId } }); joined++; }
      const count = (t: string) => events.filter((e) => e.type === t).length;
      const result = { promoted: count('PROMOTED'), repeated: count('REPEATED'), graduated: count('GRADUATED'), alreadyDone: students.length - events.length, joined };
      if (events.length || joined) await audit(tx, { schoolId, actor: ctx, action: 'student.moved_up', entity: 'AcademicYear', entityId: year.id, detail: { year: year.name, movedUp: result.promoted, stayed: result.repeated, graduated: result.graduated } });
      return result;
    }, LONG);
  }
}
