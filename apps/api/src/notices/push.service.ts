import { Injectable } from '@nestjs/common';
import * as webpush from 'web-push';
import { config } from '../config.js';

export type PushMessage = { title: string; body: string; link: string; id: string; icon?: string };
type Device = { endpoint: string; p256dh: string; auth: string; hideDetails: boolean };

/** Hands a notice to the browser maker's push service. The message is encrypted on the way: only the person's own browser can read it. */
@Injectable()
export class PushService {
  readonly key = config.VAPID_PUBLIC_KEY ?? null;
  private readonly vapid = config.VAPID_PUBLIC_KEY ? {
    subject: config.VAPID_CONTACT ?? (config.WEB_ORIGIN.startsWith('https:') ? config.WEB_ORIGIN : 'https://example.com'), publicKey: config.VAPID_PUBLIC_KEY, privateKey: config.VAPID_PRIVATE_KEY!,
  } : null;

  /** `gone` means the browser no longer wants notices, so the device can be forgotten. */
  async send(d: Device, m: PushMessage): Promise<'sent' | 'gone' | 'failed'> {
    if (!this.vapid) return 'failed';
    const body = JSON.stringify(d.hideDetails ? { ...m, body: 'You have a new notice. Open the app to read it.' } : m);
    try {
      await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, body, { vapidDetails: this.vapid, TTL: 86_400, timeout: 10_000 });
      return 'sent';
    } catch (e) {
      const status = e instanceof webpush.WebPushError ? e.statusCode : 0;
      return status === 404 || status === 410 ? 'gone' : 'failed';
    }
  }
}
