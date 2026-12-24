import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query, Res } from '@nestjs/common';
import { AGES, arrearsQuerySchema, bulkChargeSchema, FEE_KINDS, METHODS, money, PAY_METHODS, paymentsQuerySchema, receiptName, remindSchema, type Age } from '@hankra/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { pdfFile, xlsxFile } from '../common/files.js';
import { zod } from '../common/zod.pipe.js';
import { Db, LONG, type Tx } from '../db/db.service.js';
import { arrearsPdf, nice, paymentsPdf, type ArrearsRow, type PaymentRow } from '../papers/documents.js';
import { PapersService } from '../papers/papers.service.js';
import { day, iso, today } from '../students/records.js';
import { writeXlsx } from '../students/spreadsheet.js';
import { isHelper } from './billing.js';
import { agesOf, lockBilling, owing } from './accounts.js';
import { remind } from './reminders.js';

type Arrears = z.output<typeof arrearsQuerySchema>;
type Payments = z.output<typeof paymentsQuerySchema>;
const cedis = (n: number) => (n / 100).toFixed(2);

/** The whole school's money: what came in, what is still owed, and asking for it. */
@Controller('fees')
export class FeeMoneyController {
  constructor(private readonly db: Db, private readonly papers: PapersService) {}

  @Get('overview') @Can('fees.view')
  overview(@CurrentSchool() ctx: SchoolCtx, @Query(zod(paymentsQuerySchema)) q: Payments) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const paid = await tx.feeEntry.groupBy({ by: ['on', 'method'], where: { kind: 'PAYMENT', cancelledAt: null, on: { gte: day(q.from), lte: day(q.to) } }, _sum: { amount: true }, _count: true });
      const sum = (f: (p: (typeof paid)[number]) => boolean) => paid.filter(f).reduce((n, p) => n + (p._sum.amount ?? 0), 0);
      const days = new Map<string, number>();
      for (const p of paid) days.set(iso(p.on), (days.get(iso(p.on)) ?? 0) + (p._sum.amount ?? 0));
      const rows = await this.owing(tx, ctx.school.id), totals = Object.fromEntries(Object.keys(AGES).map((a) => [a, rows.reduce((n, r) => n + r.ages[a as Age], 0)])) as Record<Age, number>;
      const classes = new Map<string, { name: string; level: number; owed: number; late: number; students: number }>();
      for (const r of rows) { const k = r.className ?? 'Left the school', c = classes.get(k) ?? { name: k, level: r.level, owed: 0, late: 0, students: 0 }; c.owed += r.ages.owed; c.late += r.ages.late; c.students++; classes.set(k, c); }
      return {
        collected: sum(() => true), payments: paid.reduce((n, p) => n + p._count, 0), byMethod: METHODS.map((m) => ({ method: m, amount: sum((p) => p.method === m) })), byDay: [...days].map(([on, amount]) => ({ on, amount })).sort((a, b) => a.on.localeCompare(b.on)),
        owed: rows.reduce((n, r) => n + r.ages.owed, 0), late: rows.reduce((n, r) => n + r.ages.late, 0), students: rows.length, ages: totals, byClass: [...classes.values()].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)),
      };
    }, LONG);
  }

  @Get('arrears') @Can('fees.view')
  async arrears(@CurrentSchool() ctx: SchoolCtx, @Query(zod(arrearsQuerySchema)) q: Arrears, @Res({ passthrough: true }) res: Response) {
    const head = q.format === 'pdf' ? await this.papers.letterhead(ctx.school.id) : null;
    const { rows, what } = await this.db.forSchool(ctx.school.id, async (tx) => {
      const c = q.classId ? await tx.schoolClass.findUnique({ where: { id: q.classId } }) : null;
      const rows = (await this.owing(tx, ctx.school.id, q.classId)).filter((r) => !q.late || r.ages.late > 0);
      if (q.format !== 'json') await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'fees.list_downloaded', detail: { list: 'Fees still to pay', class: c?.name ?? 'All classes', students: rows.length } });
      return { rows, what: `${c?.name ?? 'All classes'}, ${q.late ? 'late only' : 'everything owed'}` };
    }, LONG);
    if (q.format === 'json') return rows;
    if (head) return pdfFile(res, `fees-to-pay-${today()}.pdf`, await arrearsPdf(head, rows, what, q.paper === 'landscape', today()), true);
    const ages = Object.keys(AGES) as Age[];
    return xlsxFile(res, `fees-to-pay-${today()}.xlsx`, writeXlsx([{ name: 'Fees still to pay', columns: [{ label: 'Admission no.', width: 16 }, { label: 'Student', width: 28 }, { label: 'Class', width: 16 }, ...ages.map((a) => ({ label: `${AGES[a]} (GH₵)`, width: 20 })), { label: 'Total owed (GH₵)', width: 18 }, { label: 'Late since' }, { label: 'Last paid' }, { label: 'Who to call', width: 26 }, { label: 'Phone', width: 18 }],
      rows: rows.map((r) => [r.admissionNo, r.fullName, r.left ? 'Has left' : r.className ?? '', ...ages.map((a) => cedis(r.ages[a])), cedis(r.ages.owed), r.ages.since ?? '', r.lastPaid ?? '', r.contact?.fullName ?? '', r.contact?.phone ?? '']) }]));
  }

  @Get('payments') @Can('fees.view')
  async payments(@CurrentSchool() ctx: SchoolCtx, @Query(zod(paymentsQuerySchema)) q: Payments, @Res({ passthrough: true }) res: Response) {
    const head = q.format === 'pdf' ? await this.papers.letterhead(ctx.school.id) : null, range = q.from === q.to ? nice(q.from) : `${nice(q.from)} to ${nice(q.to)}`;
    const rows = await this.db.forSchool(ctx.school.id, async (tx) => {
      const list = await tx.feeEntry.findMany({ where: { kind: 'PAYMENT', on: { gte: day(q.from), lte: day(q.to) }, ...(q.method && { method: q.method }) }, orderBy: { receiptNo: 'desc' }, take: 5000, include: { student: { include: { class: true } } } });
      if (q.format !== 'json') await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'fees.list_downloaded', detail: { list: 'Payments received', days: range } });
      return list.map((e): PaymentRow & { id: string; studentId: string } => ({ id: e.id, studentId: e.studentId, receiptNo: e.receiptNo!, on: iso(e.on), fullName: e.student.fullName, className: e.student.class?.name ?? null, method: e.method!, reference: e.reference, payer: e.payer, by: e.recordedBy, amount: e.amount, cancelled: !!e.cancelledAt }));
    }, LONG);
    if (q.format === 'json') return rows;
    if (head) return pdfFile(res, `payments-${q.from}-to-${q.to}.pdf`, await paymentsPdf(head, rows, range, q.paper === 'landscape'), true);
    return xlsxFile(res, `payments-${q.from}-to-${q.to}.xlsx`, writeXlsx([{ name: 'Payments', columns: [{ label: 'Receipt' }, { label: 'Date' }, { label: 'Student', width: 28 }, { label: 'Class', width: 16 }, { label: 'How', width: 16 }, { label: 'Reference', width: 20 }, { label: 'Payer', width: 24 }, { label: 'Recorded by', width: 24 }, { label: 'Amount (GH₵)', width: 16 }, { label: 'Cancelled' }],
      rows: rows.map((r) => [receiptName(r.receiptNo), r.on, r.fullName, r.className ?? '', PAY_METHODS[r.method], r.reference ?? '', r.payer ?? '', r.by, cedis(r.amount), r.cancelled ? 'Yes' : '']) }]));
  }

  /** One charge for many students, such as a penalty for paying late. Someone who already has the same charge this term is left out. */
  @Post('charges') @Can('fees.manage') @HttpCode(200)
  charge(@CurrentSchool() ctx: SchoolCtx, @Body(zod(bulkChargeSchema)) dto: z.output<typeof bulkChargeSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      await lockBilling(tx, schoolId);
      const t = await tx.term.findUnique({ where: { id: dto.termId }, include: { year: true } });
      if (!t) throw new BadRequestException('Choose a term');
      const have = { kind: dto.kind, termId: dto.termId, label: { equals: dto.label, mode: 'insensitive' as const }, cancelledAt: null };
      const students = await tx.student.findMany({ where: { id: { in: dto.studentIds }, fees: { none: have } }, select: { id: true } });
      await tx.feeEntry.createMany({ data: students.map((s) => ({ schoolId, studentId: s.id, termId: dto.termId, kind: dto.kind, label: dto.label, amount: dto.amount, on: day(today()), recordedBy: ctx.fullName })) });
      if (students.length) await audit(tx, { schoolId, actor: ctx, action: 'fees.charged_many', detail: { what: `${FEE_KINDS[dto.kind].label}: ${dto.label}`, amount: money(dto.amount), students: students.length, term: `${t.name}, ${t.year.name}` } });
      return { added: students.length, already: dto.studentIds.length - students.length };
    }, LONG);
  }

  // ---- Reminders ----

  @Post('remind') @Can('fees.manage') @HttpCode(200)
  remind(@CurrentSchool() ctx: SchoolCtx, @Body(zod(remindSchema)) { studentIds }: z.output<typeof remindSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      const found = (await tx.student.findMany({ where: { id: { in: studentIds } }, select: { id: true } })).map((s) => s.id);
      const due = [...(await agesOf(tx, found))].filter(([, a]) => a.owed > 0).map(([studentId, a]) => ({ studentId, key: `hand:${today()}`, a }));
      const out = await remind(tx, schoolId, due, ctx.fullName);
      if (out.sent) await audit(tx, { schoolId, actor: ctx, action: 'fees.reminded', detail: { students: out.sent } });
      return out;
    }, LONG);
  }
  @Get('reminders') @Can('fees.view')
  reminders(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => (await tx.feeReminder.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { student: { include: { class: true } } } }))
      .map((r) => ({ id: r.id, at: r.createdAt, amount: r.amount, people: r.people, sentBy: r.sentBy, student: { id: r.studentId, fullName: r.student.fullName, className: r.student.class?.name ?? null } })));
  }

  // ---- Helpers ----

  private async owing(tx: Tx, schoolId: string, classId?: string): Promise<(ArrearsRow & { id: string; level: number })[]> {
    const list = (await owing(tx, schoolId)).map((o) => o.id);
    const students = await tx.student.findMany({
      where: { id: { in: list }, ...(classId && { classId }) }, orderBy: { fullName: 'asc' },
      include: { class: true, contacts: { orderBy: { position: 'asc' }, include: { contact: true } } },
    });
    const ids = students.map((s) => s.id), ages = await agesOf(tx, ids);
    const last = new Map((await tx.feeEntry.groupBy({ by: ['studentId'], where: { studentId: { in: ids }, kind: 'PAYMENT', cancelledAt: null }, _max: { on: true } })).map((x) => [x.studentId, x._max.on]));
    return students.map((s) => {
      const c = s.contacts.find((x) => !isHelper(x.relationship))?.contact, on = last.get(s.id);
      return { id: s.id, fullName: s.fullName, admissionNo: s.admissionNo, className: s.class?.name ?? null, level: s.class?.level ?? 999, left: s.status !== 'ACTIVE', ages: ages.get(s.id)!, lastPaid: on ? iso(on) : null, contact: c ? { fullName: c.fullName, phone: c.phone } : null };
    }).sort((a, b) => b.ages.late - a.ages.late || b.ages.owed - a.ages.owed);
  }
}
