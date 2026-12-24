import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { pushOffSchema, pushSchema } from '@hankra/shared';
import type { z } from 'zod';
import { SignedIn } from '../common/access.js';
import { CurrentCtx, type Ctx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db } from '../db/db.service.js';
import { PushService } from './push.service.js';

const MOST = 10;

/** Which of a person's browsers get their notices. */
@Controller('push')
export class PushController {
  constructor(private readonly db: Db, private readonly push: PushService) {}

  /** The browser needs this key to subscribe. Null when the server has not been set up for it. */
  @Get() @SignedIn()
  key() {
    return { key: this.push.key };
  }
  /** Sent again each time the app opens, so the device always belongs to whoever is signed in on it. */
  @Post() @SignedIn() @HttpCode(204)
  async on(@CurrentCtx() ctx: Ctx, @Body(zod(pushSchema)) { endpoint, keys, hideDetails }: z.output<typeof pushSchema>) {
    const data = { userId: ctx.userId, sessionId: ctx.sessionId, ...keys, hideDetails };
    await this.db.run({}, async (tx) => {
      await tx.pushDevice.upsert({ where: { endpoint }, create: { endpoint, ...data }, update: data });
      const old = await tx.pushDevice.findMany({ where: { userId: ctx.userId }, orderBy: { createdAt: 'desc' }, skip: MOST, select: { id: true } });
      if (old.length) await tx.pushDevice.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
    });
  }
  @Post('off') @SignedIn() @HttpCode(204)
  async off(@CurrentCtx() ctx: Ctx, @Body(zod(pushOffSchema)) { endpoint }: z.output<typeof pushOffSchema>) {
    await this.db.run({}, (tx) => tx.pushDevice.deleteMany({ where: { endpoint, userId: ctx.userId } }));
  }
  /** Asked for by the person, for their own device, so it goes out at any hour. */
  @Post('test') @SignedIn() @HttpCode(200)
  async test(@CurrentCtx() ctx: Ctx, @Body(zod(pushOffSchema)) { endpoint }: z.output<typeof pushOffSchema>) {
    const d = await this.db.run({}, (tx) => tx.pushDevice.findFirst({ where: { endpoint, userId: ctx.userId } }));
    return { sent: !!d && (await this.push.send({ ...d, hideDetails: false }, { title: ctx.school?.name ?? 'Hankra', body: 'Notices work on this device.', link: '/notices', id: 'test' })) === 'sent' };
  }
}
