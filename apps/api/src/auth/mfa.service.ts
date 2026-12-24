import { BadRequestException, HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import { toDataURL } from 'qrcode';
import { BrandingService } from '../branding/branding.service.js';
import { decrypt, encrypt, keyedHash, newRecoveryCode, normaliseRecoveryCode, sha256 } from '../common/crypto.js';
import { Db, type Tx } from '../db/db.service.js';
import type { MfaMethod } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';

const PERIOD = 30;
const EMAIL_CODE_MS = 10 * 60_000;
const RESEND_MS = 60_000;
const MAX_TRIES = 5;
export const totp = (secret: string, label = 'account', issuer = 'Hankra') =>
  new TOTP({ issuer, label, algorithm: 'SHA1', digits: 6, period: PERIOD, secret: Secret.fromBase32(secret) });

type Person = { userId: string; email: string; fullName: string; school: { id: string } | null };

@Injectable()
export class MfaService {
  constructor(private readonly db: Db, private readonly mail: MailService, private readonly branding: BrandingService) {}

  /** The new secret waits to one side: whatever is protecting the account now stays until the new one is proven. */
  async beginApp(p: Person) {
    const secret = new Secret({ size: 20 }).base32;
    await this.db.identity.user.update({ where: { id: p.userId }, data: { mfaPendingSecret: encrypt(secret) } });
    const { appName } = await this.branding.forSchool(p.school?.id);
    // A colon separates the parts of the label, so it cannot be used inside them.
    const uri = totp(secret, p.email, appName.replace(/:/g, ' ')).toString();
    return { secret, qr: await toDataURL(uri, { margin: 1, width: 220 }) };
  }

  async sendEmailCode(p: Person) {
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const now = Date.now();
    const data = { codeHash: keyedHash(`${p.userId}:${code}`), attempts: 0, sentAt: new Date(now), expiresAt: new Date(now + EMAIL_CODE_MS) };
    // Conditional update, so parallel requests cannot send a flood of emails.
    const { count } = await this.db.identity.emailCode.updateMany({ where: { userId: p.userId, sentAt: { lt: new Date(now - RESEND_MS) } }, data });
    if (!count) {
      const { count: created } = await this.db.identity.emailCode.createMany({ data: { userId: p.userId, ...data }, skipDuplicates: true });
      if (!created) throw new HttpException('Too many requests. A code was sent less than a minute ago.', 429);
    }
    if (!(await this.mail.signInCode(p.email, p.fullName, code, await this.branding.forSchool(p.school?.id)))) {
      await this.db.identity.emailCode.deleteMany({ where: { userId: p.userId } });
      throw new ServiceUnavailableException('The email could not be sent. Please try again.');
    }
  }

  private async takeEmailCode(userId: string, code: string): Promise<boolean> {
    const { count } = await this.db.identity.emailCode.deleteMany({
      where: { userId, codeHash: keyedHash(`${userId}:${code}`), expiresAt: { gt: new Date() }, attempts: { lt: MAX_TRIES } },
    });
    if (!count) await this.db.identity.emailCode.updateMany({ where: { userId }, data: { attempts: { increment: 1 } } });
    return count > 0;
  }

  /** Checks a code for a method being turned on. Returns the secret to keep, if there is one. */
  async confirmNew(userId: string, method: MfaMethod, code: string): Promise<{ secret: string | null; step: number | null } | null> {
    const digits = code.replace(/\s/g, '');
    if (method === 'EMAIL') return (await this.takeEmailCode(userId, digits)) ? { secret: null, step: null } : null;
    const { mfaPendingSecret } = await this.db.identity.user.findUniqueOrThrow({ where: { id: userId } });
    if (!mfaPendingSecret) throw new BadRequestException('Start again and scan the QR code');
    const step = this.stepOf(mfaPendingSecret, digits);
    return step === null ? null : { secret: mfaPendingSecret, step };
  }

  async createRecoveryCodes(tx: Tx, userId: string): Promise<string[]> {
    const codes = Array.from({ length: 10 }, newRecoveryCode);
    await tx.recoveryCode.deleteMany({ where: { userId } });
    await tx.recoveryCode.createMany({ data: codes.map((c) => ({ userId, codeHash: sha256(normaliseRecoveryCode(c)) })) });
    return codes;
  }

  /** Each code is accepted once. The conditional updates make that hold under concurrent requests. */
  async check(userId: string, code: string): Promise<'code' | 'recovery' | null> {
    const user = await this.db.identity.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mfaEnabledAt) return null;
    const digits = code.replace(/\s/g, '');
    if (/^\d{6}$/.test(digits)) {
      if (user.mfaMethod === 'EMAIL') return (await this.takeEmailCode(userId, digits)) ? 'code' : null;
      const step = user.mfaSecret ? this.stepOf(user.mfaSecret, digits) : null;
      if (step === null) return null;
      const { count } = await this.db.identity.user.updateMany({
        where: { id: userId, OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: step } }] }, data: { mfaLastStep: step },
      });
      return count ? 'code' : null;
    }
    const { count } = await this.db.identity.recoveryCode.updateMany({
      where: { userId, codeHash: sha256(normaliseRecoveryCode(code)), usedAt: null }, data: { usedAt: new Date() },
    });
    return count ? 'recovery' : null;
  }

  private stepOf(encrypted: string, digits: string): number | null {
    const delta = totp(decrypt(encrypted)).validate({ token: digits, window: 1 });
    return delta === null ? null : Math.floor(Date.now() / 1000 / PERIOD) + delta;
  }
}
