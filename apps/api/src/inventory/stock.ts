import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { isLow, type MoveKind } from '@hankra/shared';
import type { SchoolCtx } from '../common/context.js';
import type { Tx } from '../db/db.service.js';
import { holders, notify } from '../notices/notices.js';

export type Move = { itemId: string; kind: MoveKind; /** Plus or minus. For a count: what is really there. */ change: number; departmentId?: string | null; person?: string | null; note?: string | null; orderId?: string };

/** The only place that changes how much there is. The item is locked, so two people giving out the last box cannot both succeed. */
export async function moveStock(tx: Tx, ctx: SchoolCtx, { change, ...m }: Move) {
  await tx.$queryRaw`SELECT id FROM "StockItem" WHERE id = ${m.itemId}::uuid FOR UPDATE`;
  const item = await tx.stockItem.findUnique({ where: { id: m.itemId } });
  if (!item) throw new NotFoundException('Item not found');
  if (!item.isActive) throw new BadRequestException(`${item.name} is no longer in use`);
  const by = m.kind === 'COUNTED' ? change - item.quantity : change, left = item.quantity + by;
  if (left < 0) throw new ConflictException({ message: `There ${item.quantity === 1 ? 'is' : 'are'} only ${item.quantity} ${item.unit} of ${item.name}`, fields: { quantity: `Only ${item.quantity} left` } });
  if (left > 1_000_000_000) throw new BadRequestException('That is too many');
  await tx.stockItem.update({ where: { id: item.id }, data: { quantity: left } });
  await tx.stockMove.create({ data: { ...m, schoolId: ctx.school.id, change: by, left, by: ctx.fullName } });
  // Said once, when it goes from enough to low, not at every box after that.
  if (isLow({ ...item, quantity: left }) && !isLow(item)) await notify(tx, ctx.school.id, (await holders(tx, 'inventory.view')).map((h) => h.id).filter((p) => p !== ctx.membershipId), { title: `Running low: ${item.name}, ${left} ${item.unit} left`, link: `/stock/items/${item.id}` });
  return { item, change: by, left };
}
