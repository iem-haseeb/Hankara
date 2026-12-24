import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { noticeSettingsSchema } from '@hankra/shared';
import { z } from 'zod';
import { SignedIn } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db } from '../db/db.service.js';

const readSchema = z.object({ id: z.uuid().optional() });
const KEEP_MS = 120 * 86_400_000;

/** Each person's own notices, and nobody else's. */
@Controller('notices')
export class NoticesController {
  constructor(private readonly db: Db) {}

  @Get() @SignedIn()
  list(@CurrentSchool() { school, membershipId }: SchoolCtx) {
    return this.db.forSchool(school.id, async (tx) => ({
      unread: await tx.notification.count({ where: { membershipId, readAt: null } }),
      items: await tx.notification.findMany({ where: { membershipId }, orderBy: { id: 'desc' }, take: 50, select: { id: true, title: true, link: true, readAt: true, createdAt: true } }),
    }));
  }
  /** One notice, or all of them. Old ones are cleared away at the same time. */
  @Post('read') @SignedIn() @HttpCode(204)
  async read(@CurrentSchool() { school, membershipId }: SchoolCtx, @Body(zod(readSchema)) { id }: z.output<typeof readSchema>) {
    await this.db.forSchool(school.id, async (tx) => {
      await tx.notification.updateMany({ where: { membershipId, readAt: null, ...(id ? { id } : {}) }, data: { readAt: new Date() } });
      await tx.notification.deleteMany({ where: { membershipId, createdAt: { lt: new Date(Date.now() - KEEP_MS) } } });
    });
  }
  @Get('settings') @SignedIn()
  settings(@CurrentSchool() { school, membershipId }: SchoolCtx) {
    return this.db.forSchool(school.id, (tx) => tx.membership.findUniqueOrThrow({ where: { id: membershipId }, select: { feeEmails: true } }));
  }
  @Put('settings') @SignedIn() @HttpCode(204)
  async change(@CurrentSchool() { school, membershipId }: SchoolCtx, @Body(zod(noticeSettingsSchema)) data: z.output<typeof noticeSettingsSchema>) {
    await this.db.forSchool(school.id, (tx) => tx.membership.update({ where: { id: membershipId }, data }));
  }
}
