import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { billQuerySchema, billSchema, classFeesSchema, copyFeesSchema, discountSchema, discountStudentSchema, feesDueSchema, feeSettingsSchema, money, reminderRulesSchema, takeBackSchema } from '@hankra/shared';
import type { z } from 'zod';
import { audit, diff } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db, LONG, type Tx } from '../db/db.service.js';
import { familiesOf, notifyMany } from '../notices/notices.js';
import { day, iso, isoOrNull, today } from '../students/records.js';
import { lockBilling } from './accounts.js';
import { planBill } from './billing.js';
import { reminderRules } from './reminders.js';

const Id = () => Param('id', ParseUUIDPipe);
const sum = (list: { amount: number }[]) => list.reduce((n, x) => n + x.amount, 0);
const nice = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/** What each class pays, who pays less, and turning that into bills. */
@Controller('fees')
export class FeeSetupController {
  constructor(private readonly db: Db) {}

  // ---- What a class pays ----

  @Get('classes') @Can('fees.view')
  classes(@CurrentSchool() ctx: SchoolCtx, @Query('termId') termId?: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const terms = await tx.term.findMany({ orderBy: { startsOn: 'desc' }, include: { year: true } });
      const now = terms.find((x) => x.isCurrent), over = now && iso(now.endsOn) < today();
      // Once a term is over, the office is working on the next one.
      const t = terms.find((x) => x.id === termId) ?? (over ? terms.findLast((x) => iso(x.startsOn) > today()) : undefined) ?? now ?? terms[0];
      if (!t) return { term: null, terms: [], classes: [] };
      const classes = await tx.schoolClass.findMany({
        where: { OR: [{ isActive: true }, { fees: { some: { termId: t.id } } }] }, orderBy: [{ level: 'asc' }, { name: 'asc' }],
        include: { _count: { select: { students: { where: { status: 'ACTIVE' } } } }, fees: { where: { termId: t.id, takenBackAt: null }, orderBy: [{ position: 'asc' }, { id: 'asc' }], include: { _count: { select: { entries: { where: { cancelledAt: null } } } } } } },
      });
      const waiting = await planBill(tx, t.id);
      return {
        term: { id: t.id, name: t.name, year: t.year.name, startsOn: iso(t.startsOn), dueOn: isoOrNull(t.feesDueOn) },
        terms: terms.map((x) => ({ id: x.id, name: x.name, year: x.year.name, isCurrent: x.isCurrent })),
        classes: classes.map((c) => ({
          id: c.id, name: c.name, students: c._count.students, waiting: waiting.filter((w) => w.classId === c.id).length, setBy: c.fees.at(-1)?.setBy ?? null, setAt: c.fees.at(-1)?.setAt ?? null,
          fees: c.fees.map((f) => ({ id: f.id, kind: f.kind as 'FEES' | 'EXTRA', label: f.label, amount: f.amount, billed: f._count.entries })),
        })),
      };
    }, LONG);
  }

  /** Lines nobody has been billed for can change freely. Billed ones are taken back first, so that no family's account changes in silence. */
  @Put('classes/:id') @Can('fees.setup') @HttpCode(204)
  async setClass(@CurrentSchool() ctx: SchoolCtx, @Id() classId: string, @Body(zod(classFeesSchema)) { termId, fees }: z.output<typeof classFeesSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      await lockBilling(tx, schoolId);
      const c = await this.class(tx, classId), t = await this.term(tx, termId);
      const now = await tx.classFee.findMany({ where: { termId, classId, takenBackAt: null }, include: { _count: { select: { entries: true } } } });
      for (const f of now.filter((x) => x._count.entries)) {
        const to = fees.find((x) => x.id === f.id);
        if (!to || to.kind !== f.kind || to.label !== f.label || to.amount !== f.amount) throw new ConflictException(`“${f.label}” is already on students’ accounts. Take the bill back first, then change it.`);
      }
      const open = new Map(now.filter((x) => !x._count.entries).map((x) => [x.id, x]));
      // Out of the way first, so that two lines can swap names.
      await tx.classFee.deleteMany({ where: { id: { in: [...open.keys()] } } });
      await tx.classFee.createMany({ data: fees.flatMap((f, position) => {
        const old = f.id ? open.get(f.id) : undefined;
        if (f.id && !old) return [];
        const same = old && old.label === f.label && old.amount === f.amount && old.kind === f.kind;
        return [{ ...(old && { id: old.id }), schoolId, termId, classId, kind: f.kind, label: f.label, amount: f.amount, position, setBy: same ? old.setBy : ctx.fullName, setAt: same ? old.setAt : new Date() }];
      }) });
      await audit(tx, { schoolId, actor: ctx, action: 'fees.class_set', entity: 'SchoolClass', entityId: classId, detail: { class: c.name, term: t.text, fees: fees.map((f) => `${f.label} ${money(f.amount)}`) } });
    });
  }

  @Post('classes/copy') @Can('fees.setup') @HttpCode(200)
  copy(@CurrentSchool() ctx: SchoolCtx, @Body(zod(copyFeesSchema)) dto: z.output<typeof copyFeesSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      await lockBilling(tx, schoolId);
      const t = await this.term(tx, dto.termId);
      const from = await tx.classFee.findMany({ where: { termId: dto.fromTermId, takenBackAt: null, ...(dto.fromClassId && { classId: dto.fromClassId }) }, orderBy: { position: 'asc' } });
      const targets = await tx.schoolClass.findMany({ where: { id: { in: dto.classIds } }, include: { fees: { where: { termId: dto.termId, takenBackAt: null }, select: { id: true } } } });
      const done: string[] = [], kept: string[] = [];
      for (const c of targets) {
        const lines = from.filter((f) => f.classId === (dto.fromClassId ?? c.id));
        if (!lines.length || (dto.fromTermId === dto.termId && dto.fromClassId === c.id)) continue;
        // Never on top of what someone already typed.
        if (c.fees.length) { kept.push(c.name); continue; }
        await tx.classFee.createMany({ data: lines.map((f) => ({ schoolId, termId: dto.termId, classId: c.id, kind: f.kind, label: f.label, amount: f.amount, position: f.position, setBy: ctx.fullName })) });
        done.push(c.name);
      }
      if (done.length) await audit(tx, { schoolId, actor: ctx, action: 'fees.class_copied', detail: { classes: done, term: t.text } });
      return { done, kept };
    });
  }

  @Put('terms/:id/due') @Can('fees.setup') @HttpCode(204)
  async due(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(feesDueSchema)) { dueOn }: z.output<typeof feesDueSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const t = await this.term(tx, id);
      await tx.term.update({ where: { id }, data: { feesDueOn: dueOn ? day(dueOn) : null } });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'fees.due_updated', entity: 'Term', entityId: id, detail: { term: t.text, due: [isoOrNull(t.feesDueOn), dueOn] } });
    });
  }

  // ---- Billing ----

  @Get('bill') @Can('fees.view')
  async preview(@CurrentSchool() ctx: SchoolCtx, @Query(zod(billQuerySchema)) q: z.output<typeof billQuerySchema>) {
    return this.db.forSchool(ctx.school.id, (tx) => planBill(tx, q.termId, q.classIds.length ? q.classIds : undefined), LONG);
  }
  @Post('bill') @Can('fees.manage') @HttpCode(200)
  bill(@CurrentSchool() ctx: SchoolCtx, @Body(zod(billSchema)) dto: z.output<typeof billSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      await lockBilling(tx, schoolId);
      const t = await this.term(tx, dto.termId);
      const plan = await planBill(tx, dto.termId, undefined, dto.studentIds), total = plan.reduce((n, p) => n + p.total, 0);
      if (total !== dto.total || plan.length !== dto.studentIds.length) throw new ConflictException({ code: 'CHANGED', message: 'Something changed since you opened this list. Look at the new amounts, then send the bills again.' });
      const base = { schoolId, termId: dto.termId, on: day(today()), recordedBy: ctx.fullName };
      await tx.feeEntry.createMany({ data: plan.flatMap((p) => [
        ...p.lines.map((l) => ({ ...base, studentId: p.id, kind: l.kind, label: l.label, amount: l.amount, classFeeId: l.classFeeId })),
        ...p.discounts.map((x) => ({ ...base, studentId: p.id, kind: 'DISCOUNT' as const, label: x.label, amount: x.amount, discountId: x.discountId })),
      ]) });
      const parents = new Map((await familiesOf(tx, { id: { in: plan.map((p) => p.id) } })).map((f) => [f.id, f.parents]));
      const when = t.feesDueOn && t.feesDueOn > day(today()) ? `, due on ${nice(t.feesDueOn)}` : '';
      await notifyMany(tx, schoolId, plan.map((p) => ({ people: parents.get(p.id) ?? [], title: `${t.name} bill for ${p.fullName}: ${money(p.total)}${when}`, link: `/students/${p.id}?tab=fees` })));
      await audit(tx, { schoolId, actor: ctx, action: 'fees.billed', entity: 'Term', entityId: t.id, detail: { term: t.text, classes: [...new Set(plan.map((p) => p.className))], students: plan.length, total: money(total), discounts: money(plan.reduce((n, p) => n + sum(p.discounts), 0)) } });
      return { students: plan.length, total };
    }, LONG);
  }

  /** Undoes a class's bill for a term. The lines stay on every statement, crossed out, and the prices open up for correction. Payments are not touched. */
  @Post('classes/:id/take-back') @Can('fees.setup') @HttpCode(200)
  takeBack(@CurrentSchool() ctx: SchoolCtx, @Id() classId: string, @Body(zod(takeBackSchema)) { termId, why }: z.output<typeof takeBackSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      await lockBilling(tx, schoolId);
      const c = await this.class(tx, classId), t = await this.term(tx, termId);
      const lines = await tx.classFee.findMany({ where: { termId, classId, takenBackAt: null, entries: { some: {} } }, include: { entries: { select: { studentId: true } } } });
      if (!lines.length) throw new BadRequestException('Nobody in this class has been billed for this term');
      const students = [...new Set(lines.flatMap((l) => l.entries.map((e) => e.studentId)))];
      const cancelled = { cancelledAt: new Date(), cancelledBy: ctx.fullName, cancelledWhy: why };
      await tx.feeEntry.updateMany({ where: { classFeeId: { in: lines.map((l) => l.id) }, cancelledAt: null }, data: cancelled });
      await tx.feeEntry.updateMany({ where: { termId, studentId: { in: students }, discountId: { not: null }, cancelledAt: null }, data: cancelled });
      await tx.classFee.updateMany({ where: { id: { in: lines.map((l) => l.id) } }, data: { takenBackAt: new Date() } });
      await tx.classFee.createMany({ data: lines.map((l) => ({ schoolId, termId, classId, kind: l.kind, label: l.label, amount: l.amount, position: l.position, setBy: ctx.fullName })) });
      await notifyMany(tx, schoolId, (await familiesOf(tx, { id: { in: students } })).map((f) => ({ people: f.parents, title: `The school is correcting the ${t.name} bill for ${f.fullName}`, link: `/students/${f.id}?tab=fees` })));
      await audit(tx, { schoolId, actor: ctx, action: 'fees.taken_back', entity: 'SchoolClass', entityId: classId, detail: { class: c.name, term: t.text, students: students.length, why } });
      return { students: students.length };
    }, LONG);
  }

  // ---- Discounts ----

  @Get('discounts') @Can('fees.view')
  discounts(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rows = await tx.discountRule.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }], include: { students: { include: { student: { include: { class: true } } }, orderBy: { student: { fullName: 'asc' } } } } });
      const given = new Map((await tx.feeEntry.groupBy({ by: ['discountId'], where: { discountId: { not: null }, cancelledAt: null, term: { year: { isCurrent: true } } }, _sum: { amount: true }, _count: true })).map((g) => [g.discountId, g]));
      return rows.map(({ students, schoolId: _, ...r }) => ({
        ...r, given: { amount: given.get(r.id)?._sum.amount ?? 0, times: given.get(r.id)?._count ?? 0 },
        students: students.map((s) => ({ id: s.studentId, fullName: s.student.fullName, className: s.student.class?.name ?? null, note: s.note, givenBy: s.givenBy, givenAt: s.givenAt })),
      }));
    });
  }
  @Post('discounts') @Can('fees.setup')
  addDiscount(@CurrentSchool() ctx: SchoolCtx, @Body(zod(discountSchema)) dto: z.output<typeof discountSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const row = await tx.discountRule.create({ data: { ...dto, schoolId: ctx.school.id, setBy: ctx.fullName }, select: { id: true } });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'fees.discount_added', entity: 'DiscountRule', entityId: row.id, detail: { name: dto.name, off: dto.percent ? `${dto.percent}%` : money(dto.amount!) } });
      return row;
    });
  }
  /** Bills already sent keep the discount they were given. */
  @Put('discounts/:id') @Can('fees.setup') @HttpCode(204)
  async setDiscount(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(discountSchema)) dto: z.output<typeof discountSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const before = await this.rule(tx, id);
      if (before.kind !== dto.kind && (await tx.discountStudent.count({ where: { discountId: id } }))) throw new BadRequestException('Take the students off this discount before changing who gets it');
      await tx.discountRule.update({ where: { id }, data: { ...dto, setBy: ctx.fullName, setAt: new Date() } });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'fees.discount_updated', entity: 'DiscountRule', entityId: id, detail: { discount: before.name, ...diff(before, dto) } });
    });
  }
  @Post('discounts/:id/students') @Can('fees.setup') @HttpCode(204)
  async give(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(discountStudentSchema)) { studentId, note }: z.output<typeof discountStudentSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const r = await this.rule(tx, id), s = await tx.student.findUnique({ where: { id: studentId } });
      if (r.kind !== 'CHOSEN') throw new BadRequestException('This discount is given by itself');
      if (!s) throw new NotFoundException('Student not found');
      const { count } = await tx.discountStudent.createMany({ skipDuplicates: true, data: [{ schoolId, discountId: id, studentId, note, givenBy: ctx.fullName }] });
      if (!count) throw new ConflictException(`${s.fullName} already has this discount`);
      await audit(tx, { schoolId, actor: ctx, action: 'fees.discount_given', entity: 'Student', entityId: studentId, detail: { student: s.fullName, discount: r.name } });
    });
  }
  @Delete('discounts/:id/students/:studentId') @Can('fees.setup') @HttpCode(204)
  async takeOff(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Param('studentId', ParseUUIDPipe) studentId: string) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const x = await tx.discountStudent.findFirst({ where: { discountId: id, studentId }, include: { student: true, discount: true } });
      if (!x) throw new NotFoundException('Not found');
      await tx.discountStudent.deleteMany({ where: { discountId: id, studentId } });
      await audit(tx, { schoolId, actor: ctx, action: 'fees.discount_ended', entity: 'Student', entityId: studentId, detail: { student: x.student.fullName, discount: x.discount.name } });
    });
  }

  // ---- Settings ----

  @Get('settings') @Can('fees.view')
  settings(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const s = await tx.feeSettings.findFirst(), { payHow, ...reminders } = await reminderRules(tx);
      return { payHow, combineDiscounts: s?.combineDiscounts ?? false, reminders, setBy: s?.setBy ?? null, setAt: s?.setAt ?? null };
    });
  }
  @Put('settings') @Can('fees.setup') @HttpCode(204)
  async setSettings(@CurrentSchool() ctx: SchoolCtx, @Body(zod(feeSettingsSchema)) dto: z.output<typeof feeSettingsSchema>) {
    await this.save(ctx, dto, 'fees.settings_updated');
  }
  @Put('reminder-rules') @Can('fees.setup') @HttpCode(204)
  async setReminders(@CurrentSchool() ctx: SchoolCtx, @Body(zod(reminderRulesSchema)) dto: z.output<typeof reminderRulesSchema>) {
    await this.save(ctx, dto, 'fees.reminders_updated');
  }

  // ---- Helpers ----

  private save(ctx: SchoolCtx, data: z.output<typeof feeSettingsSchema> | z.output<typeof reminderRulesSchema>, action: string) {
    const schoolId = ctx.school.id, by = { setBy: ctx.fullName, setAt: new Date() };
    return this.db.forSchool(schoolId, async (tx) => {
      const before = await tx.feeSettings.findFirst();
      const row = await tx.feeSettings.upsert({ where: { schoolId }, create: { schoolId, ...data, ...by }, update: { ...data, ...by } });
      await audit(tx, { schoolId, actor: ctx, action, detail: diff(before ?? { ...row, isOn: false, payHow: null, combineDiscounts: false }, data) });
    });
  }
  private async rule(tx: Tx, id: string) {
    const r = await tx.discountRule.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Discount not found');
    return r;
  }
  private async class(tx: Tx, id: string) {
    const c = await tx.schoolClass.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Class not found');
    return c;
  }
  private async term(tx: Tx, id: string) {
    const t = await tx.term.findUnique({ where: { id }, include: { year: true } });
    if (!t) throw new NotFoundException('Term not found');
    return { ...t, text: `${t.name}, ${t.year.name}` };
  }
}
