import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import { expenseCategorySchema, METHODS, money, PAY_METHODS, spendingQuerySchema, USUAL_EXPENSES, voucherAnswerSchema, voucherName, voucherPaidSchema, voucherSchema, VOUCHER_STATUS, whySchema, type Voucher } from '@hankra/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { pdfFile, xlsxFile } from '../common/files.js';
import { zod } from '../common/zod.pipe.js';
import { Db, LONG, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { checkRoom, keepFile, META } from '../learning/access.js';
import { holders, notify } from '../notices/notices.js';
import { nice, spendingPdf, voucherPdf, type Spending } from '../papers/documents.js';
import { PapersService } from '../papers/papers.service.js';
import { StorageService } from '../storage/storage.service.js';
import { day, iso, isoOrNull, today } from '../students/records.js';
import { writeXlsx } from '../students/spreadsheet.js';
import { VOUCHERS } from './access.js';

const Id = () => Param('id', ParseUUIDPipe);
const SHOW = { category: { select: { id: true, name: true } }, _count: { select: { files: true } } } as const satisfies Prisma.VoucherInclude;
type Row = Prisma.VoucherGetPayload<{ include: typeof SHOW }>;
type Range = z.output<typeof spendingQuerySchema>;
const linkTo = (id: string) => `/spending/${id}`;
const show = (v: Row): Voucher => ({
  id: v.id, number: v.number, payee: v.payee, payeeDetails: v.payeeDetails, purpose: v.purpose, category: v.category, amount: v.amount, neededOn: isoOrNull(v.neededOn), status: v.status, requestedBy: v.requestedBy, createdAt: v.createdAt.toISOString(),
  decidedBy: v.decidedBy, decidedAt: v.decidedAt?.toISOString() ?? null, decision: v.decision, paidOn: isoOrNull(v.paidOn), method: v.method, reference: v.reference, paidBy: v.paidBy, cancelledBy: v.cancelledBy, cancelledAt: v.cancelledAt?.toISOString() ?? null, cancelledWhy: v.cancelledWhy, files: v._count.files,
});

/** Money going out. Someone asks, someone else approves, and it counts as spent on the day it is paid. */
@Controller('vouchers')
export class VouchersController {
  constructor(private readonly db: Db, private readonly storage: StorageService, private readonly papers: PapersService) {}

  // ---- Kinds of spending ----

  @Get('categories') @Can(...VOUCHERS)
  categories(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, (tx) => tx.expenseCategory.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, isActive: true } }));
  }
  @Post('categories') @Can('vouchers.pay')
  addCategory(@CurrentSchool() ctx: SchoolCtx, @Body(zod(expenseCategorySchema)) dto: z.output<typeof expenseCategorySchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      await this.freeName(tx, dto.name);
      const c = await tx.expenseCategory.create({ data: { ...dto, schoolId: ctx.school.id }, select: { id: true } });
      await this.log(tx, ctx, 'spending.kind_saved', c.id, { name: dto.name });
      return c;
    });
  }
  @Post('categories/usual') @Can('vouchers.pay') @HttpCode(204)
  async usual(@CurrentSchool() ctx: SchoolCtx) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const have = (await tx.expenseCategory.findMany()).map((c) => c.name.toLowerCase());
      const names = USUAL_EXPENSES.filter((n) => !have.includes(n.toLowerCase()));
      await tx.expenseCategory.createMany({ data: names.map((name) => ({ name, schoolId: ctx.school.id })), skipDuplicates: true });
      if (names.length) await this.log(tx, ctx, 'spending.kind_saved', undefined, { name: names.join(', ') });
    });
  }
  @Put('categories/:id') @Can('vouchers.pay') @HttpCode(204)
  async changeCategory(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(expenseCategorySchema)) dto: z.output<typeof expenseCategorySchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      await this.freeName(tx, dto.name, id);
      await tx.expenseCategory.update({ where: { id }, data: dto });
      await this.log(tx, ctx, 'spending.kind_saved', id, { name: dto.name, inUse: dto.isActive });
    });
  }

  // ---- The figures ----

  @Get('overview') @Can(...VOUCHERS)
  overview(@CurrentSchool() ctx: SchoolCtx, @Query(zod(spendingQuerySchema)) q: Range) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const { rows, ...d } = await this.spent(tx, q), days = new Map<string, number>();
      for (const v of rows) days.set(v.paidOn!, (days.get(v.paidOn!) ?? 0) + v.amount);
      const open = async (status: 'WAITING' | 'APPROVED') => { const x = await tx.voucher.aggregate({ where: { status }, _sum: { amount: true }, _count: true }); return { count: x._count, amount: x._sum.amount ?? 0 }; };
      return {
        ...d, byDay: [...days].map(([on, amount]) => ({ on, amount })).sort((a, b) => a.on.localeCompare(b.on)), waiting: await open('WAITING'), toPay: await open('APPROVED'),
        received: ctx.permissions.includes('fees.view') ? (await tx.feeEntry.aggregate({ where: { kind: 'PAYMENT', cancelledAt: null, on: { gte: day(q.from), lte: day(q.to) } }, _sum: { amount: true } }))._sum.amount ?? 0 : null,
      };
    }, LONG);
  }
  /** What was paid between two days, on screen, in Excel or as a PDF. */
  @Get('report') @Can(...VOUCHERS)
  async report(@CurrentSchool() ctx: SchoolCtx, @Query(zod(spendingQuerySchema)) q: Range, @Res({ passthrough: true }) res: Response) {
    const range = q.from === q.to ? nice(q.from) : `${nice(q.from)} to ${nice(q.to)}`;
    const d = await this.db.forSchool(ctx.school.id, async (tx) => {
      if (q.format !== 'json') await this.log(tx, ctx, 'spending.downloaded', undefined, { days: range });
      return this.spent(tx, q);
    }, LONG);
    if (q.format === 'json') return d;
    if (q.format === 'pdf') return pdfFile(res, `money-spent-${q.from}-to-${q.to}.pdf`, await spendingPdf(await this.papers.letterhead(ctx.school.id), d, range, q.paper === 'landscape'), true);
    const cedis = (n: number) => n / 100;
    return xlsxFile(res, `money-spent-${q.from}-to-${q.to}.xlsx`, writeXlsx([
      { name: 'Payments', columns: [{ label: 'Voucher' }, { label: 'Paid on' }, { label: 'Paid to', width: 28 }, { label: 'For', width: 40 }, { label: 'Kind', width: 26 }, { label: 'How', width: 16 }, { label: 'Reference', width: 20 }, { label: 'Amount (GH₵)', width: 16 }, { label: 'Asked for by', width: 24 }, { label: 'Approved by', width: 24 }, { label: 'Recorded by', width: 24 }],
        rows: d.rows.map((v) => [voucherName(v.number), v.paidOn!, v.payee, v.purpose, v.category.name, PAY_METHODS[v.method!], v.reference ?? '', cedis(v.amount), v.requestedBy, v.decidedBy ?? '', v.paidBy ?? '']) },
      { name: 'By kind', columns: [{ label: 'Kind of spending', width: 32 }, { label: 'Payments' }, { label: 'Amount (GH₵)', width: 16 }], rows: [...d.byCategory.map((c) => [c.name, c.count, cedis(c.amount)]), ['Total', d.count, cedis(d.total)]] },
    ]));
  }

  // ---- Vouchers ----

  @Get() @Can(...VOUCHERS)
  list(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const open = await tx.voucher.findMany({ where: { status: { in: ['WAITING', 'APPROVED'] } }, orderBy: { number: 'asc' }, include: SHOW });
      const done = await tx.voucher.findMany({ where: { status: { notIn: ['WAITING', 'APPROVED'] } }, orderBy: { number: 'desc' }, take: 300, include: SHOW });
      return [...open, ...done].map(show);
    });
  }
  @Get(':id') @Can(...VOUCHERS)
  one(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const v = await this.find(tx, id), can = (p: 'vouchers.approve' | 'vouchers.pay') => ctx.permissions.includes(p), own = v.requestedById === ctx.userId;
      const alone = can('vouchers.approve') && own && (await this.alone(tx, ctx));
      return {
        ...show(v), attached: await tx.learningFile.findMany({ where: { voucherId: id }, ...META }), mine: own,
        canChange: own && v.status === 'WAITING', canAnswer: can('vouchers.approve') && v.status === 'WAITING' && (!own || alone), needsOther: can('vouchers.approve') && v.status === 'WAITING' && own && !alone, ownApproval: alone && v.status === 'WAITING',
        canPay: can('vouchers.pay') && v.status === 'APPROVED', canAttach: this.mayAttach(ctx, v), canCancel: v.status === 'WAITING' ? own || can('vouchers.approve') : (v.status === 'APPROVED' || v.status === 'PAID') && can('vouchers.approve'),
      };
    });
  }
  @Get(':id/pdf') @Can(...VOUCHERS)
  async pdf(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Res({ passthrough: true }) res: Response) {
    const v = await this.db.forSchool(ctx.school.id, async (tx) => show(await this.find(tx, id)));
    return pdfFile(res, `voucher-${voucherName(v.number)}.pdf`, await voucherPdf(await this.papers.letterhead(ctx.school.id), v, today()), true);
  }

  @Post() @Can('vouchers.create')
  create(@CurrentSchool() ctx: SchoolCtx, @Body(zod(voucherSchema)) { neededOn, ...dto }: z.output<typeof voucherSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      const c = await this.kind(tx, dto.categoryId);
      // One at a time per school, so the numbers have no gaps.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`vouchers:${schoolId}`}, 0))`;
      const number = ((await tx.voucher.aggregate({ _max: { number: true } }))._max.number ?? 0) + 1;
      const v = await tx.voucher.create({ data: { ...dto, schoolId, number, neededOn: neededOn ? day(neededOn) : null, requestedById: ctx.userId, requestedBy: ctx.fullName } });
      await notify(tx, schoolId, (await holders(tx, 'vouchers.approve')).filter((h) => h.id !== ctx.membershipId).map((h) => h.id), { title: `${voucherName(number)} waits for your approval: ${money(dto.amount)} to ${dto.payee}`, link: linkTo(v.id) });
      await this.log(tx, ctx, 'voucher.requested', v.id, { voucher: voucherName(number), amount: money(dto.amount), payee: dto.payee, kind: c.name });
      return { id: v.id, number };
    });
  }
  /** Only by the person who asked, and only until someone has answered. */
  @Put(':id') @Can('vouchers.create') @HttpCode(204)
  async change(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(voucherSchema)) { neededOn, ...dto }: z.output<typeof voucherSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const v = await this.lock(tx, id);
      if (v.requestedById !== ctx.userId) throw new ForbiddenException('Only the person who asked can change it');
      if (v.status !== 'WAITING') throw new ConflictException(`This voucher is ${VOUCHER_STATUS[v.status].toLowerCase()} and can no longer be changed`);
      if (dto.categoryId !== v.categoryId) await this.kind(tx, dto.categoryId);
      await tx.voucher.update({ where: { id }, data: { ...dto, neededOn: neededOn ? day(neededOn) : null } });
      await this.log(tx, ctx, 'voucher.changed', id, { voucher: voucherName(v.number), amount: money(dto.amount), before: money(v.amount), payee: dto.payee });
    });
  }
  /** The bill goes with the request. The receipt comes after paying. */
  @Post(':id/files') @Can('vouchers.create', 'vouchers.pay')
  async addFile(@CurrentSchool() ctx: SchoolCtx, @Id() voucherId: string, @Req() req: Request, @Query('name') name: unknown) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      if (!this.mayAttach(ctx, await this.find(tx, voucherId))) throw new BadRequestException('Files can no longer be added to this voucher');
      await checkRoom(tx, { voucherId });
    });
    const file = await keepFile(this.storage, schoolId, req.body, name);
    return this.db.forSchool(schoolId, (tx) => tx.learningFile.create({ data: { ...file, voucherId }, select: META.select }));
  }

  @Put(':id/answer') @Can('vouchers.approve') @HttpCode(204)
  async answer(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(voucherAnswerSchema)) { approve, decision }: z.output<typeof voucherAnswerSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const v = await this.lock(tx, id);
      if (v.status !== 'WAITING') throw new ConflictException(v.decidedBy ? `${v.decidedBy} has already answered this` : 'This voucher was cancelled');
      if (v.requestedById === ctx.userId && !(await this.alone(tx, ctx))) throw new ForbiddenException('Someone else has to approve a voucher you asked for');
      await tx.voucher.update({ where: { id }, data: { status: approve ? 'APPROVED' : 'DECLINED', decision, decidedAt: new Date(), decidedById: ctx.userId, decidedBy: ctx.fullName } });
      await this.settled(tx, id);
      const asked = await this.requester(tx, schoolId, v.requestedById), name = `${voucherName(v.number)}, ${money(v.amount)} to ${v.payee}`;
      await notify(tx, schoolId, [asked].filter((p) => p !== ctx.membershipId), { title: `${approve ? 'Approved' : 'Declined'}: ${name}`, link: linkTo(id) });
      if (approve) await notify(tx, schoolId, (await holders(tx, 'vouchers.pay')).map((h) => h.id).filter((p) => p !== ctx.membershipId && p !== asked), { title: `Ready to pay: ${name}`, link: linkTo(id) });
      await this.log(tx, ctx, approve ? 'voucher.approved' : 'voucher.declined', id, { voucher: voucherName(v.number), amount: money(v.amount), payee: v.payee, ...(v.requestedById === ctx.userId && { ownRequest: true }) });
    });
  }
  @Put(':id/paid') @Can('vouchers.pay') @HttpCode(204)
  async paid(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(voucherPaidSchema)) { confirmDuplicate, paidOn, ...dto }: z.output<typeof voucherPaidSchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`vouchers:${schoolId}`}, 0))`;
      const v = await this.lock(tx, id);
      if (v.status !== 'APPROVED') throw new ConflictException(v.status === 'WAITING' ? 'This voucher has to be approved first' : `This voucher is ${VOUCHER_STATUS[v.status].toLowerCase()}`);
      if (paidOn < iso(v.createdAt)) throw new BadRequestException({ message: 'It cannot have been paid before it was asked for', fields: { paidOn: 'This is before the voucher was made' } });
      if (dto.reference && !confirmDuplicate) {
        const same = await tx.voucher.findFirst({ where: { status: 'PAID', method: dto.method, reference: { equals: dto.reference, mode: 'insensitive' } } });
        if (same) throw new ConflictException({ code: 'POSSIBLE_DUPLICATE', message: `This reference is already on ${voucherName(same.number)}: ${money(same.amount)} to ${same.payee} on ${nice(iso(same.paidOn!))}. Is this a different payment?` });
      }
      await tx.voucher.update({ where: { id }, data: { ...dto, paidOn: day(paidOn), status: 'PAID', paidBy: ctx.fullName, paidAt: new Date() } });
      await this.settled(tx, id);
      await notify(tx, schoolId, [await this.requester(tx, schoolId, v.requestedById)].filter((p) => p !== ctx.membershipId), { title: `Paid: ${voucherName(v.number)}, ${money(v.amount)} to ${v.payee}`, link: linkTo(id) });
      await this.log(tx, ctx, 'voucher.paid', id, { voucher: voucherName(v.number), amount: money(v.amount), payee: v.payee, how: PAY_METHODS[dto.method] });
    });
  }
  /** Nothing is ever removed. A cancelled voucher keeps its number and says who cancelled it, and why. */
  @Post(':id/cancel') @Can('vouchers.create', 'vouchers.approve') @HttpCode(204)
  async cancel(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(whySchema)) { why }: z.output<typeof whySchema>) {
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => {
      const v = await this.lock(tx, id), approver = ctx.permissions.includes('vouchers.approve');
      if (v.status === 'CANCELLED' || v.status === 'DECLINED') throw new ConflictException(`This voucher is already ${v.status.toLowerCase()}`);
      if (!approver && (v.requestedById !== ctx.userId || v.status !== 'WAITING')) throw new ForbiddenException('Only someone who approves vouchers can cancel this one');
      await tx.voucher.update({ where: { id }, data: { status: 'CANCELLED', cancelledBy: ctx.fullName, cancelledAt: new Date(), cancelledWhy: why } });
      await this.settled(tx, id);
      await notify(tx, schoolId, [await this.requester(tx, schoolId, v.requestedById)].filter((p) => p !== ctx.membershipId), { title: `Cancelled: ${voucherName(v.number)}, ${money(v.amount)} to ${v.payee}`, link: linkTo(id) });
      await this.log(tx, ctx, 'voucher.cancelled', id, { voucher: voucherName(v.number), amount: money(v.amount), wasPaid: v.status === 'PAID' });
    });
  }

  // ---- Helpers ----

  private async spent(tx: Tx, q: Range): Promise<Spending> {
    const rows = (await tx.voucher.findMany({ where: { status: 'PAID', paidOn: { gte: day(q.from), lte: day(q.to) }, ...(q.categoryId && { categoryId: q.categoryId }) }, orderBy: [{ paidOn: 'asc' }, { number: 'asc' }], include: SHOW })).map(show);
    const kinds = new Map<string, { name: string; amount: number; count: number }>();
    for (const v of rows) { const k = kinds.get(v.category.id) ?? { name: v.category.name, amount: 0, count: 0 }; k.amount += v.amount; k.count++; kinds.set(v.category.id, k); }
    return { rows, count: rows.length, total: rows.reduce((n, v) => n + v.amount, 0), byCategory: [...kinds.values()].sort((a, b) => b.amount - a.amount), byMethod: METHODS.map((method) => ({ method, amount: rows.filter((v) => v.method === method).reduce((n, v) => n + v.amount, 0) })) };
  }
  private mayAttach = (ctx: SchoolCtx, v: { requestedById: string; status: string }) => (v.status === 'WAITING' ? v.requestedById === ctx.userId : (v.status === 'APPROVED' || v.status === 'PAID') && ctx.permissions.includes('vouchers.pay'));
  /** In a school with one approver, that person may approve their own. The activity log says so. */
  private async alone(tx: Tx, ctx: SchoolCtx) {
    return !(await holders(tx, 'vouchers.approve')).some((h) => h.userId !== ctx.userId);
  }
  /** Nobody else needs to act on it any more. */
  private settled = (tx: Tx, id: string) => tx.notification.updateMany({ where: { link: linkTo(id), readAt: null }, data: { readAt: new Date(), sendAfter: null } });
  private requester = async (tx: Tx, schoolId: string, userId: string) => (await tx.membership.findUnique({ where: { schoolId_userId: { schoolId, userId } }, select: { id: true } }))?.id ?? null;
  private async kind(tx: Tx, id: string) {
    const c = await tx.expenseCategory.findFirst({ where: { id, isActive: true } });
    if (!c) throw new BadRequestException({ message: 'Choose what kind of spending this is', fields: { categoryId: 'Choose one from the list' } });
    return c;
  }
  private async freeName(tx: Tx, name: string, id?: string) {
    if (await tx.expenseCategory.count({ where: { name: { equals: name, mode: 'insensitive' }, ...(id && { id: { not: id } }) } })) throw new ConflictException('That already exists');
  }
  private async find(tx: Tx, id: string) {
    const v = await tx.voucher.findUnique({ where: { id }, include: SHOW });
    if (!v) throw new NotFoundException('Voucher not found');
    return v;
  }
  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "Voucher" WHERE id = ${id}::uuid FOR UPDATE`;
    return this.find(tx, id);
  }
  private log = (tx: Tx, ctx: SchoolCtx, action: string, entityId: string | undefined, detail: Prisma.InputJsonObject) => audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity: 'Voucher', entityId, detail });
}
