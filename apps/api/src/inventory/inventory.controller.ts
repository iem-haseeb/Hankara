import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { isLow, MOVE_KINDS, movesQuerySchema, orderName, STOCK_KINDS, stockItemSchema, stockMoveSchema, stockQuerySchema, supplierSchema } from '@hankra/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { pdfFile, xlsxFile } from '../common/files.js';
import { zod } from '../common/zod.pipe.js';
import { Db, LONG, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { stockPdf } from '../papers/documents.js';
import { PapersService } from '../papers/papers.service.js';
import { day, iso, today } from '../students/records.js';
import { writeXlsx } from '../students/spreadsheet.js';
import { moveStock } from './stock.js';

const Id = () => Param('id', ParseUUIDPipe);
const MOVE = { item: { select: { name: true, unit: true } }, department: { select: { name: true } }, order: { select: { id: true, number: true } } } as const satisfies Prisma.StockMoveInclude;
const showMove = (m: Prisma.StockMoveGetPayload<{ include: typeof MOVE }>) => ({ id: m.id, itemId: m.itemId, item: m.item.name, unit: m.item.unit, kind: m.kind, change: m.change, left: m.left, department: m.department?.name ?? null, person: m.person, note: m.note, order: m.order, by: m.by, at: m.at });

/** What the school keeps in its store, and every time some of it came in or went out. */
@Controller('inventory')
export class InventoryController {
  constructor(private readonly db: Db, private readonly papers: PapersService) {}

  @Get('items') @Can('inventory.view')
  async items(@CurrentSchool() ctx: SchoolCtx, @Query(zod(stockQuerySchema)) { format }: z.output<typeof stockQuerySchema>, @Res({ passthrough: true }) res: Response) {
    const rows = await this.db.forSchool(ctx.school.id, (tx) => tx.stockItem.findMany({ where: format === 'json' ? {} : { isActive: true }, orderBy: [{ name: 'asc' }], omit: { schoolId: true } }));
    if (format === 'json') return rows;
    if (format === 'pdf') return pdfFile(res, `stock-${today()}.pdf`, await stockPdf(await this.papers.letterhead(ctx.school.id), rows, today()), true);
    return xlsxFile(res, `stock-${today()}.xlsx`, writeXlsx([{ name: 'Stock', columns: [{ label: 'Item', width: 32 }, { label: 'Kind', width: 16 }, { label: 'Where', width: 24 }, { label: 'In stock' }, { label: 'Counted in' }, { label: 'Low at' }, { label: 'Running low' }], rows: rows.map((r) => [r.name, STOCK_KINDS[r.kind], r.place ?? '', r.quantity, r.unit, r.lowAt, isLow(r) ? 'Yes' : '']) }]));
  }
  @Get('items/:id') @Can('inventory.view')
  item(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const i = await tx.stockItem.findUnique({ where: { id }, omit: { schoolId: true }, include: { moves: { orderBy: { id: 'desc' }, take: 100, include: MOVE } } });
      if (!i) throw new NotFoundException('Item not found');
      const coming = await tx.purchaseLine.findMany({ where: { itemId: id, order: { status: 'ORDERED' } }, include: { order: { select: { id: true, number: true } } } });
      return { ...i, moves: i.moves.map(showMove), coming: coming.map((l) => ({ ...l.order, quantity: l.quantity - l.received })).filter((l) => l.quantity > 0) };
    });
  }
  @Post('items') @Can('inventory.manage')
  addItem(@CurrentSchool() ctx: SchoolCtx, @Body(zod(stockItemSchema)) dto: z.output<typeof stockItemSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      await this.free(tx, 'item', dto.name);
      const i = await tx.stockItem.create({ data: { ...dto, schoolId: ctx.school.id }, select: { id: true } });
      await this.log(tx, ctx, 'stock.item_saved', i.id, { item: dto.name });
      return i;
    });
  }
  /** The number in stock is not changed here, only by a move that says why. */
  @Put('items/:id') @Can('inventory.manage') @HttpCode(204)
  async changeItem(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(stockItemSchema)) dto: z.output<typeof stockItemSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      await this.free(tx, 'item', dto.name, id);
      await tx.stockItem.update({ where: { id }, data: dto });
      await this.log(tx, ctx, 'stock.item_saved', id, { item: dto.name, inUse: dto.isActive });
    });
  }
  @Post('items/:id/moves') @Can('inventory.manage') @HttpCode(200)
  move(@CurrentSchool() ctx: SchoolCtx, @Id() itemId: string, @Body(zod(stockMoveSchema)) { quantity, departmentId, ...dto }: z.output<typeof stockMoveSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      if (departmentId && !(await tx.department.count({ where: { id: departmentId } }))) throw new BadRequestException('Choose a department');
      const m = await moveStock(tx, ctx, { ...dto, departmentId, itemId, change: dto.kind === 'COUNTED' ? quantity : quantity * MOVE_KINDS[dto.kind].sign });
      await this.log(tx, ctx, 'stock.moved', itemId, { item: m.item.name, what: MOVE_KINDS[dto.kind].label, change: m.change, left: m.left });
      return { left: m.left };
    });
  }
  @Get('moves') @Can('inventory.view')
  async moves(@CurrentSchool() ctx: SchoolCtx, @Query(zod(movesQuerySchema)) q: z.output<typeof movesQuerySchema>, @Res({ passthrough: true }) res: Response) {
    if (q.format === 'pdf') throw new BadRequestException('Take this list as an Excel file');
    const rows = await this.db.forSchool(ctx.school.id, async (tx) => (await tx.stockMove.findMany({ where: { at: { gte: day(q.from), lt: new Date(day(q.to).getTime() + 86_400_000) }, ...(q.itemId && { itemId: q.itemId }) }, orderBy: { id: 'desc' }, take: q.format === 'json' ? 500 : 20_000, include: MOVE })).map(showMove), LONG);
    if (q.format === 'json') return rows;
    return xlsxFile(res, `stock-moves-${q.from}-to-${q.to}.xlsx`, writeXlsx([{ name: 'In and out', columns: [{ label: 'Date' }, { label: 'Item', width: 30 }, { label: 'What', width: 14 }, { label: 'Change' }, { label: 'Left' }, { label: 'Counted in' }, { label: 'Department', width: 20 }, { label: 'Person', width: 22 }, { label: 'Order' }, { label: 'Note', width: 36 }, { label: 'Recorded by', width: 24 }],
      rows: rows.map((m) => [iso(m.at), m.item, MOVE_KINDS[m.kind].label, m.change, m.left, m.unit, m.department ?? '', m.person ?? '', m.order ? orderName(m.order.number) : '', m.note ?? '', m.by]) }]));
  }

  // ---- Suppliers ----

  @Get('suppliers') @Can('inventory.view')
  suppliers(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => (await tx.supplier.findMany({ orderBy: { name: 'asc' }, omit: { schoolId: true }, include: { _count: { select: { orders: true } } } })).map(({ _count, ...s }) => ({ ...s, orders: _count.orders })));
  }
  @Post('suppliers') @Can('inventory.manage')
  addSupplier(@CurrentSchool() ctx: SchoolCtx, @Body(zod(supplierSchema)) dto: z.output<typeof supplierSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      await this.free(tx, 'supplier', dto.name);
      const s = await tx.supplier.create({ data: { ...dto, schoolId: ctx.school.id }, select: { id: true } });
      await this.log(tx, ctx, 'stock.supplier_saved', s.id, { supplier: dto.name });
      return s;
    });
  }
  @Put('suppliers/:id') @Can('inventory.manage') @HttpCode(204)
  async changeSupplier(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(supplierSchema)) dto: z.output<typeof supplierSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      await this.free(tx, 'supplier', dto.name, id);
      await tx.supplier.update({ where: { id }, data: dto });
      await this.log(tx, ctx, 'stock.supplier_saved', id, { supplier: dto.name, inUse: dto.isActive });
    });
  }

  private async free(tx: Tx, what: 'item' | 'supplier', name: string, id?: string) {
    const where = { name: { equals: name, mode: 'insensitive' as const }, ...(id && { id: { not: id } }) };
    if (what === 'item' ? await tx.stockItem.count({ where }) : await tx.supplier.count({ where })) throw new ConflictException({ message: 'That already exists', fields: { name: 'This name is already in the list' } });
  }
  private log = (tx: Tx, ctx: SchoolCtx, action: string, entityId: string, detail: Prisma.InputJsonObject) => audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity: 'StockItem', entityId, detail });
}
