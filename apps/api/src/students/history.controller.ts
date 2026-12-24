import { Controller, Get, NotFoundException, Param, ParseUUIDPipe } from '@nestjs/common';
import { noCounts, type IssuedCard } from '@hankra/shared';
import { attendanceStudents, countsBy, rulesOf, summary } from '../attendance/rules.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { Db } from '../db/db.service.js';
import { cardStudents } from '../results/access.js';
import { iso, today, visibleStudents } from './records.js';

/** One student's time here, year by year: the class, attendance and the average on each approved report card. */
@Controller('students')
export class HistoryController {
  constructor(private readonly db: Db) {}

  @Get(':id/years') @Can('students.view.all', 'students.view.assigned', 'students.view.children', 'students.view.self')
  years(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const s = await tx.student.findFirst({ where: { AND: [{ id }, visibleStudents(ctx)] }, include: { class: true, events: { orderBy: [{ on: 'asc' }, { id: 'asc' }], include: { fromClass: true, toClass: true } } } });
      if (!s) throw new NotFoundException('Student not found');
      const seesDays = !!(await tx.student.count({ where: { AND: [{ id }, attendanceStudents(ctx)] } })), seesCards = !!(await tx.student.count({ where: { AND: [{ id }, cardStudents(ctx)] } }));
      const years = await tx.academicYear.findMany({ orderBy: { startsOn: 'asc' }, include: { terms: { orderBy: { startsOn: 'asc' } } } });
      const cards = new Map((await tx.reportCard.findMany({ where: { studentId: id, issuedAt: { not: null } } })).map((c) => [c.termId, c]));
      const inRegister = new Map((await tx.register.findMany({ where: { marks: { some: { studentId: id } } }, orderBy: { date: 'asc' }, select: { termId: true, class: { select: { name: true } } } })).map((r) => [r.termId, r.class.name]));
      const rules = await rulesOf(tx);
      const out = [];
      for (const y of years) {
        const own = s.events.filter((e) => e.yearId === y.id || (!e.yearId && e.on >= y.startsOn && e.on <= y.endsOn));
        const placed = own.findLast((e) => e.toClass)?.toClass?.name ?? own.findLast((e) => e.fromClass)?.fromClass?.name;
        const terms = [];
        for (const t of y.terms) {
          const card = cards.get(t.id), className = (card?.issued as IssuedCard | undefined)?.className ?? inRegister.get(t.id);
          if (!className) continue;
          const a = seesDays ? summary((await countsBy(tx, { studentId: id, register: { termId: t.id } })).get(id) ?? noCounts(), rules) : null;
          terms.push({ id: t.id, name: t.name, className, attendance: a?.marked ? { here: a.here, marked: a.marked, rate: a.rate, low: a.low } : null, card: card && seesCards ? { id: card.id, average: (card.issued as IssuedCard).average } : null });
        }
        const className = (y.isCurrent && s.status === 'ACTIVE' ? s.class?.name : undefined) ?? terms.at(-1)?.className ?? placed ?? null;
        if (className || own.length || terms.length) out.push({ id: y.id, name: y.name, current: y.isCurrent, upcoming: iso(y.startsOn) > today(), className, terms });
      }
      return out.reverse();
    });
  }
}
