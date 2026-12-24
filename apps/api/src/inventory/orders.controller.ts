import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { money, movesQuerySchema, orderAnswerSchema, orderName, orderSchema, ORDER_STATUS, orderTotal, receiveSchema, whySchema } from '@hankra/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { pdfFile, xlsxFile } from '../common/files.js';
import { zod } from '../common/zod.pipe.js';
import { Db, LONG, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { holders, notify } from '../notices/notices.js';
import { orderPdf } from '../papers/documents.js';
import { PapersService } from '../papers/papers.service.js';
import { day } from '../students/records.js';
import { writeXlsx } from '../students/spreadsheet.js';
import { moveStock } from './stock.js';

const Id = () => Param('id', ParseUUIDPipe);
const SHOW = { supplier: true, lines: { orderBy: { id: 'asc' }, include: { item: { select: { name: true, unit: true } } } } } as const satisfies Prisma.PurchaseOrderInclude;
const linkTo = (id: string) => `/stock/orders/${id}`;
const show = (o: Prisma.PurchaseOrderGetPayload<{ include: typeof SHOW }>) => ({
  id: o.id, number: o.number, status: o.status, note: o.note, askedBy: o.askedBy, createdAt: o.createdAt.toISOString(), decidedBy: o.decidedBy, decidedAt: o.decidedAt, decision: o.decision, closedBy: o.closedBy, closedAt: o.closedAt,
  supplier: { id: o.supplierId, name: o.supplier.name, phone: o.supplier.phone, email: o.supplier.email, address: o.supplier.address }, total: orderTotal(o.lines),
  lines: o.lines.map((l) => ({ itemId: l.itemId, name: l.item.name, unit: l.item.unit, quantity: l.quantity, received: l.received, price: l.price })),
});

/** Buying for the store: asked for, approved, then taken in as it arrives, which adds it to the stock. */
@Controller('inventory/orders')
export class OrdersController {
  constructor(private readonly db: Db, private readonly papers: PapersService) {}

  @Get() @Can('inventory.view')
  list(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => (await tx.purchaseOrder.findMany({ orderBy: { number: 'desc' }, take: 300, include: SHOW })).map(show));
  }
  /** What was bought in a period: one row for each item on each order. */
  @Get('report') @Can('inventory.view')
  async report(@CurrentSchool() ctx: SchoolCtx, @Query(zod(movesQuerySchema)) q: z.output<typeof movesQuerySchema>, @Res({ passthrough: true }) res: Response) {
    const rows = await this.db.forSchool(ctx.school.id, async (tx) => (await tx.purchaseOrder.findMany({ where: { createdAt: { gte: day(q.from), lt: new Date(day(q.to).getTime() + 86_400_000) } }, orderBy: { number: 'asc' }, take: 5000, include: SHOW })).map(show), LONG);
    return xlsxFile(res, `orders-${q.from}-to-${q.to}.xlsx`, writeXlsx([{ name: 'Orders', columns: [{ label: 'Order' }, { label: 'Asked on' }, { label: 'Supplier', width: 28 }, { label: 'Status', width: 20 }, { label: 'Item', width: 30 }, { label: 'Ordered' }, { label: 'Came' }, { label: 'Counted in' }, { label: 'Price for one', width: 14 }, { label: 'Total', width: 14 }, { label: 'Asked by', width: 24 }, { label: 'Answered by', width: 24 }],
      rows: rows.flatMap((o) => o.lines.map((l) => [orderName(o.number), o.createdAt.slice(0, 10), o.supplier.name, ORDER_STATUS[o.status], l.name, l.quantity, l.received, l.unit, l.price / 100, (l.price * l.quantity) / 100, o.askedBy, o.decidedBy ?? ''])) }]));
  }
  @Get(':id') @Can('inventory.view')
  one(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const o = await this.find(tx, id), own = o.askedById === ctx.userId, approver = ctx.permissions.includes('inventory.approve'), manages = ctx.permissions.includes('inventory.manage');
      const may = approver && o.status === 'WAITING' && (!own || (await this.alone(tx, ctx)));
      return { ...show(o), canAnswer: may, needsOther: approver && o.status === 'WAITING' && !may, canReceive: manages && o.status === 'ORDERED', canCancel: o.status === 'WAITING' ? own || approver : o.status === 'ORDERED' && approver };
    });
  }
  @Get(':id/pdf') @Can('inventory.view')
  async pdf(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Res({ passthrough: true }) res: Response) {
    const o = await this.db.forSchool(ctx.school.id, async (tx) => show(await this.find(tx, id)));
    return pdfFile(res, `order-${orderName(o.number)}.pdf`, await orderPdf(await this.papers.letterhead(ctx.school.id), o), true);
  }

  @Post() @Can('inventory.manage')
  create(@CurrentSchool() ctx: SchoolCtx, @Body(zod(orderSchema)) dto: z.output<typeof orderSchema>) {
    const schoolId = ctx.school.id;
    return this.db.forSchool(schoolId, async (tx) => {
      const s = await tx.supplier.findFirst({ where: { id: dto.supplierId, isActive: true } });
      if (!s) throw new BadRequestException({ message: 'Choose a supplier', fields: { supplierId: 'Choose one from the list' } });
      if ((await tx.stockItem.count({ where: { id: { in: dto.lines.map((l) => l.itemId) }, isActive: true } })) !== dto.lines.length) throw new BadRequestException('One of these items was not found, or is no longer in use');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`orders:${schoolId}`}, 0))`;
      const number = ((await tx.purchaseOrder.aggregate({ _max: { number: true } }))._max.number ?? 0) + 1, total = money(orderTotal(dto.lines));
      const o = await tx.purchaseOrder.create({ data: { schoolId, number, supplierId: s.id, note: dto.note, askedById: ctx.userId, askedBy: ctx.fullName } });
      await tx.purchaseLine.createMany({ data: dto.lines.map((l) => ({ ...l, schoolId, orderId: o.id })) });
      await notify(tx, schoolId, (await holders(tx, 'inventory.approve')).map((h) => h.id).filter((p) => p !== ctx.membershipId), { title: `${orderName(number)} waits for your approval: ${total} from ${s.name}`, link: linkTo(o.id) });
      await this.log(tx, ctx, 'order.requested', o.id, { order: orderName(number), supplier: s.name, total });
      return { id: o.id, number };
    });
  }
  @Put(':id/answer') @Can('inventory.approve') @HttpCode(204)
  async answer(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(orderAnswerSchema)) { approve, decision }: z.output<typeof orderAnswerSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const o = await this.lock(tx, id);
      if (o.status !== 'WAITING') throw new ConflictException(o.decidedBy ? `${o.decidedBy} has already answered this` : 'This order was cancelled');
      if (o.askedById === ctx.userId && !(await this.alone(tx, ctx))) throw new ForbiddenException('Someone else has to approve an order you asked for');
      await tx.purchaseOrder.update({ where: { id }, data: { status: approve ? 'ORDERED' : 'DECLINED', decision, decidedBy: ctx.fullName, decidedAt: new Date() } });
      await this.tellAsker(tx, ctx, o, approve ? 'Approved' : 'Declined');
      await this.log(tx, ctx, approve ? 'order.approved' : 'order.declined', id, { order: orderName(o.number), supplier: o.supplier.name, total: money(orderTotal(o.lines)), ...(o.askedById === ctx.userId && { ownRequest: true }) });
    });
  }
  /** What came today. The order stays open until everything is in, or the rest is cancelled. */
  @Post(':id/receive') @Can('inventory.manage') @HttpCode(200)
  receive(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(receiveSchema)) { lines, note }: z.output<typeof receiveSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const o = await this.lock(tx, id);
      if (o.status !== 'ORDERED') throw new ConflictException(o.status === 'WAITING' ? 'This order has to be approved first' : `This order is ${ORDER_STATUS[o.status].toLowerCase()}`);
      const came = new Map(lines.map((l) => [l.itemId, l.quantity]));
      if (came.size !== lines.length || lines.some((l) => !o.lines.some((x) => x.itemId === l.itemId))) throw new BadRequestException('One of these items is not on the order');
      // Always in the same sequence, so two people taking in goods cannot block each other.
      for (const l of [...o.lines].sort((a, b) => a.itemId.localeCompare(b.itemId))) {
        const n = came.get(l.itemId) ?? 0;
        if (!n) continue;
        if (l.received + n > l.quantity) throw new BadRequestException(`Only ${l.quantity - l.received} ${l.item.unit} of ${l.item.name} are still to come. Record anything extra on the item itself.`);
        await tx.purchaseLine.update({ where: { id: l.id }, data: { received: { increment: n } } });
        await moveStock(tx, ctx, { itemId: l.itemId, kind: 'RECEIVED', change: n, orderId: id, person: o.supplier.name, note });
      }
      const all = o.lines.every((l) => l.received + (came.get(l.itemId) ?? 0) === l.quantity);
      if (all) { await tx.purchaseOrder.update({ where: { id }, data: { status: 'RECEIVED', closedBy: ctx.fullName, closedAt: new Date() } }); await this.tellAsker(tx, ctx, o, 'Everything has come'); }
      await this.log(tx, ctx, 'order.received', id, { order: orderName(o.number), supplier: o.supplier.name, everything: all });
      return { all };
    });
  }
  /** What has already come stays in the stock. */
  @Post(':id/cancel') @Can('inventory.manage', 'inventory.approve') @HttpCode(204)
  async cancel(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(whySchema)) { why }: z.output<typeof whySchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const o = await this.lock(tx, id), approver = ctx.permissions.includes('inventory.approve');
      if (o.status !== 'WAITING' && o.status !== 'ORDERED') throw new ConflictException(`This order is ${ORDER_STATUS[o.status].toLowerCase()}`);
      if (!approver && (o.askedById !== ctx.userId || o.status !== 'WAITING')) throw new ForbiddenException('Only someone who approves orders can cancel this one');
      await tx.purchaseOrder.update({ where: { id }, data: { status: 'CANCELLED', decision: why, closedBy: ctx.fullName, closedAt: new Date() } });
      await this.tellAsker(tx, ctx, o, 'Cancelled');
      await this.log(tx, ctx, 'order.cancelled', id, { order: orderName(o.number), supplier: o.supplier.name });
    });
  }

  // ---- Helpers ----

  private async tellAsker(tx: Tx, ctx: SchoolCtx, o: { id: string; number: number; askedById: string; supplier: { name: string } }, what: string) {
    const link = linkTo(o.id), asked = await tx.membership.findUnique({ where: { schoolId_userId: { schoolId: ctx.school.id, userId: o.askedById } }, select: { id: true } });
    await tx.notification.updateMany({ where: { link, readAt: null }, data: { readAt: new Date(), sendAfter: null } });
    await notify(tx, ctx.school.id, [asked?.id ?? null].filter((p) => p !== ctx.membershipId), { title: `${what}: ${orderName(o.number)} from ${o.supplier.name}`, link });
  }
  private async alone(tx: Tx, ctx: SchoolCtx) {
    return !(await holders(tx, 'inventory.approve')).some((h) => h.userId !== ctx.userId);
  }
  private async find(tx: Tx, id: string) {
    const o = await tx.purchaseOrder.findUnique({ where: { id }, include: SHOW });
    if (!o) throw new NotFoundException('Order not found');
    return o;
  }
  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id}::uuid FOR UPDATE`;
    return this.find(tx, id);
  }
  private log = (tx: Tx, ctx: SchoolCtx, action: string, entityId: string, detail: Prisma.InputJsonObject) => audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity: 'PurchaseOrder', entityId, detail });
}
