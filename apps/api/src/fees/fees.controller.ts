import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { cancelEntrySchema, chargeSchema, FEE_KINDS, feeTerms, money, paymentSchema, receiptName, type Receipt } from '@hankra/shared';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db, type Tx } from '../db/db.service.js';
import { familiesOf, notify } from '../notices/notices.js';
import { AT_SCHOOL, day, iso } from '../students/records.js';
import { agesOf, balanceOf, feeStudents, show } from './accounts.js';
import { receiptOf } from './papers.controller.js';

const Id = () => Param('id', ParseUUIDPipe);
/** Each student's fee statement: what was charged, what was paid, and what is still owed. */
@Controller('fees')
export class FeesController {
  constructor(private readonly db: Db) {}

  @Get('students/:id') @Can('fees.view', 'students.view.children')
  statement(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const s = await this.student(tx, ctx, id);
      const staff = ctx.permissions.includes('fees.view');
      const rows = await tx.feeEntry.findMany({ where: { studentId: id }, orderBy: [{ on: 'asc' }, { id: 'asc' }] });
      const terms = await tx.term.findMany({ orderBy: { startsOn: 'asc' }, include: { year: true } });
      const due = new Map(terms.map((t) => [t.id, iso(t.feesDueOn ?? t.startsOn)]));
      return {
        id: s.id, fullName: s.fullName, balance: balanceOf(rows), ages: (await agesOf(tx, [id])).get(id)!, payHow: (await tx.feeSettings.findFirst({ select: { payHow: true } }))?.payHow ?? null,
        terms: feeTerms(terms.map((t) => ({ id: t.id, name: t.name, year: t.year.name, current: t.isCurrent })), rows.map((r) => show(r, staff))).map((t) => ({ ...t, dueOn: due.get(t.id)! })),
        discounts: staff ? (await tx.discountStudent.findMany({ where: { studentId: id }, include: { discount: true } })).map((d) => d.discount.name) : [],
        can: { record: ctx.permissions.includes('fees.manage'), setup: ctx.permissions.includes('fees.setup'), approve: ctx.permissions.includes('fees.approve') },
      };
    });
  }

  /** A parent's children, each with what is left to pay. */
  @Get('mine') @Can('students.view.children')
  mine(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const children = await tx.student.findMany({ where: { guardians: { some: { membershipId: ctx.membershipId, ...AT_SCHOOL } } }, orderBy: { fullName: 'asc' }, include: { class: true, fees: true } });
      const ages = await agesOf(tx, children.map((c) => c.id));
      return { payHow: (await tx.feeSettings.findFirst({ select: { payHow: true } }))?.payHow ?? null, children: children.map((c) => ({ id: c.id, fullName: c.fullName, className: c.class?.name ?? null, balance: balanceOf(c.fees), ages: ages.get(c.id)! })) };
    });
  }

  @Post('students/:id/charges') @Can('fees.manage')
  charge(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(chargeSchema)) dto: z.output<typeof chargeSchema>) {
    if (dto.kind === 'DISCOUNT' && !ctx.permissions.includes('fees.setup')) throw new BadRequestException('Only the Administrator or the Proprietor can give a discount. Ask one of them to enter it.');
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      const s = await this.student(tx, ctx, id);
      const term = await this.term(tx, dto.termId);
      const row = await tx.feeEntry.create({ data: { ...dto, on: day(dto.on), schoolId, studentId: id, recordedBy: ctx.fullName }, select: { id: true } });
      await audit(tx, { schoolId, actor: ctx, action: 'fees.charged', entity: 'Student', entityId: id, detail: { student: s.fullName, what: `${FEE_KINDS[dto.kind].label}: ${dto.label}`, amount: money(dto.amount), term } });
      return row;
    });
  }

  @Post('students/:id/payments') @Can('fees.manage')
  pay(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(paymentSchema)) { confirmDuplicate, ...dto }: z.output<typeof paymentSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      const s = await this.student(tx, ctx, id);
      const term = await this.term(tx, dto.termId);
      // One at a time per school, so receipt numbers have no gaps and a double click cannot slip past the check below.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`receipts:${schoolId}`}, 0))`;
      if (!confirmDuplicate) {
        const same = await tx.feeEntry.findFirst({ where: { kind: 'PAYMENT', cancelledAt: null, OR: [
          ...(dto.reference ? [{ method: dto.method, reference: { equals: dto.reference, mode: 'insensitive' as const } }] : []), { studentId: id, amount: dto.amount, on: day(dto.on), method: dto.method },
        ] }, include: { student: true } });
        if (same) throw new ConflictException({ code: 'POSSIBLE_DUPLICATE', message: `This looks like receipt ${receiptName(same.receiptNo!)}: ${money(same.amount)} for ${same.student.fullName} on ${iso(same.on)}. Is this a different payment?` });
      }
      const receiptNo = ((await tx.feeEntry.aggregate({ _max: { receiptNo: true } }))._max.receiptNo ?? 0) + 1;
      const row = await tx.feeEntry.create({ data: { ...dto, kind: 'PAYMENT', label: 'Payment', on: day(dto.on), schoolId, studentId: id, receiptNo, recordedBy: ctx.fullName }, select: { id: true, receiptNo: true } });
      for (const f of await familiesOf(tx, { id })) await notify(tx, schoolId, f.parents, { title: `${money(dto.amount)} received for ${f.fullName}. Receipt ${receiptName(receiptNo)}`, link: `/fees/receipts/${row.id}` });
      await audit(tx, { schoolId, actor: ctx, action: 'fees.paid', entity: 'Student', entityId: id, detail: { student: s.fullName, amount: money(dto.amount), receipt: receiptName(receiptNo), term } });
      return row;
    });
  }

  /** The line stays on the statement, crossed out, with the reason. Money that was received can only be cancelled by whoever may approve that. */
  @Post('entries/:id/cancel') @Can('fees.setup', 'fees.approve') @HttpCode(204)
  async cancel(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(cancelEntrySchema)) { why }: z.output<typeof cancelEntrySchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const e = await tx.feeEntry.findUnique({ where: { id }, include: { student: true } });
      if (!e) throw new NotFoundException('Not found');
      if (e.kind === 'PAYMENT' ? !ctx.permissions.includes('fees.approve') : !ctx.permissions.includes('fees.setup')) throw new ForbiddenException('Only the Proprietor can cancel a payment');
      const { count } = await tx.feeEntry.updateMany({ where: { id, cancelledAt: null }, data: { cancelledAt: new Date(), cancelledBy: ctx.fullName, cancelledWhy: why } });
      if (!count) throw new ConflictException('This was already cancelled');
      if (e.receiptNo) for (const f of await familiesOf(tx, { id: e.studentId })) await notify(tx, schoolId, f.parents, { title: `Receipt ${receiptName(e.receiptNo)} for ${f.fullName} was cancelled. Ask the school office if you have questions.`, link: `/fees/receipts/${id}` });
      await audit(tx, { schoolId, actor: ctx, action: 'fees.cancelled', entity: 'Student', entityId: e.studentId, detail: { student: e.student.fullName, what: e.receiptNo ? `Receipt ${receiptName(e.receiptNo)}` : e.label, amount: money(e.amount), why } });
    });
  }

  @Get('receipts/:id') @Can('fees.view', 'students.view.children')
  receipt(@CurrentSchool() ctx: SchoolCtx, @Id() id: string): Promise<Receipt> {
    return this.db.forSchool(ctx.school.id, (tx) => receiptOf(tx, ctx, id));
  }

  // ---- Helpers ----

  private async student(tx: Tx, ctx: SchoolCtx, id: string) {
    const s = await tx.student.findFirst({ where: { AND: [{ id }, feeStudents(ctx)] } });
    if (!s) throw new NotFoundException('Student not found');
    return s;
  }
  private async term(tx: Tx, id: string) {
    const t = await tx.term.findUnique({ where: { id }, include: { year: true } });
    if (!t) throw new BadRequestException({ message: 'Choose a term', fields: { termId: 'Choose a term' } });
    return `${t.name}, ${t.year.name}`;
  }
}
