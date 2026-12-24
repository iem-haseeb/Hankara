import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { isQuiet } from '@hankra/shared';
import { BrandingService } from '../branding/branding.service.js';
import { config } from '../config.js';
import { Db, LONG } from '../db/db.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { runReminders } from '../fees/reminders.js';
import { MailService } from '../mail/mail.service.js';
import type { NoticeEmail } from './notices.js';
import { warnOpenTrips } from '../transport/rides.js';
import { PushService } from './push.service.js';

const EVERY = 10_000, BATCH = 50, TRIES = 5, DAY = 86_400_000;

/**
 * Sends what waits in the notices table to phones and by email, and starts the day's fee reminders.
 * During quiet hours only urgent notices leave: a bus, or a child's safety. Several API processes may run this: each row is claimed by one of them.
 */
@Injectable()
export class OutboxService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Outbox');
  private timer?: NodeJS.Timeout;
  private busy = false;
  constructor(private readonly db: Db, private readonly push: PushService, private readonly mail: MailService, private readonly branding: BrandingService) {}

  onApplicationBootstrap() {
    if (config.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), EVERY);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    if (this.busy) return;
    this.busy = true;
    const quiet = isQuiet(now);
    try {
      const schools = await this.db.run({ platform: true }, (tx) => tx.school.findMany({ select: { id: true } }));
      for (const { id } of schools) {
        try {
          await this.db.forSchool(id, (tx) => warnOpenTrips(tx, id, now));
          if (!quiet) await this.db.forSchool(id, (tx) => runReminders(tx, id, now), LONG);
          while ((await this.deliver(id, now, quiet)) === BATCH) { /* until the queue is empty */ }
        } catch (e) {
          this.log.error(`Could not send notices for one school: ${e instanceof Error ? e.message : e}`);
        }
      }
    } catch (e) {
      this.log.error(`Could not look for notices to send: ${e instanceof Error ? e.message : e}`);
    } finally {
      this.busy = false;
    }
  }

  private async deliver(schoolId: string, now: Date, urgentOnly: boolean) {
    // Claimed for five minutes, longer after every failure. If this process dies, another picks the rows up again.
    const rows = await this.db.forSchool(schoolId, async (tx) => {
      const claimed = await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Notification" SET "tries" = "tries" + 1, "sendAfter" = ${now}::timestamptz + ("tries" + 1) * interval '5 minutes'
        WHERE "id" IN (SELECT "id" FROM "Notification" WHERE "schoolId" = ${schoolId}::uuid AND "sendAfter" <= ${now} AND ("urgent" OR NOT ${urgentOnly}::boolean) ORDER BY "id" LIMIT ${BATCH} FOR UPDATE SKIP LOCKED) RETURNING "id"`;
      if (!claimed.length) return [];
      const list = await tx.notification.findMany({ where: { id: { in: claimed.map((c) => c.id) } }, include: { membership: { include: { user: { include: { pushDevices: true } } } } } });
      return list;
    });
    if (!rows.length) return 0;
    const brand = await this.branding.forSchool(schoolId);
    const gone = new Set<string>();
    const done = await Promise.all(rows.map(async (n) => {
      const { membership: m } = n, { user } = m, email = n.email as NoticeEmail | null;
      if (m.status !== 'ACTIVE') return n.id;
      // A notice already read, or a day old, needs no buzz.
      const devices = n.readAt || now.getTime() - n.createdAt.getTime() > DAY ? [] : user.pushDevices;
      const pushed = await Promise.all(devices.map(async (d) => { const r = await this.push.send(d, { title: brand.schoolName ?? brand.appName, body: n.title, link: n.link, id: n.id, icon: brand.iconUrl ?? undefined }); if (r === 'gone') gone.add(d.id); return r !== 'failed'; }));
      const mailed = !email || (await this.mail.notice(user.email, brand, { subject: email.subject, lines: [`Hello ${user.fullName},`, ...email.lines], button: { label: email.button, url: brand.baseUrl + n.link } }));
      return (mailed && pushed.every(Boolean)) || n.tries >= TRIES ? n.id : null;
    }));
    await this.db.forSchool(schoolId, async (tx) => {
      await tx.notification.updateMany({ where: { id: { in: done.filter((x) => x !== null) } }, data: { sendAfter: null, email: Prisma.DbNull } });
      if (gone.size) await tx.pushDevice.deleteMany({ where: { id: { in: [...gone] } } });
    });
    return rows.length;
  }
}
