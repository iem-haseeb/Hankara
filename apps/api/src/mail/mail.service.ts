import { Injectable, Logger } from '@nestjs/common';
import { brandTheme, usernameOf } from '@hankra/shared';
import { createTransport } from 'nodemailer';
import { HANKRA, type MailBrand } from '../branding/branding.service.js';
import { config } from '../config.js';

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ');
const plain: MailBrand = { ...HANKRA, baseUrl: config.WEB_ORIGIN };
const timeouts = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 };
/** MAIL_FROM may be "Name <address>" or just the address. */
const fromAddress = /<([^>]+)>/.exec(config.MAIL_FROM)?.[1] ?? config.MAIL_FROM.trim();

type Message = { subject: string; lines: string[]; button?: { label: string; url: string }; code?: string; file?: { name: string; bytes: Buffer } };

@Injectable()
export class MailService {
  private readonly log = new Logger('Mail');
  readonly transport = config.SMTP_HOST
    ? createTransport({
        host: config.SMTP_HOST, port: config.SMTP_PORT, secure: config.SMTP_SECURITY === 'tls',
        requireTLS: config.SMTP_SECURITY === 'starttls', ignoreTLS: config.SMTP_SECURITY === 'none',
        auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } : undefined, ...timeouts,
      })
    : createTransport({ url: config.SMTP_URL, ...timeouts });

  invite(to: string, name: string, brand: MailBrand, token: string) {
    return this.send(to, brand, {
      subject: `You are invited to ${brand.schoolName ?? brand.appName}`,
      lines: [`Hello ${name},`, `${brand.schoolName ?? 'Your school'} has set up an account for you on ${brand.appName}. Use the button below to get started. The link works for 7 days.`],
      button: { label: 'Accept invitation', url: this.link(brand, '/accept-invite', token) },
    });
  }
  passwordReset(to: string, name: string, token: string, brand = plain) {
    return this.send(to, brand, {
      subject: `Reset your ${brand.appName} password`,
      lines: [`Hello ${name},`, 'Use the button below to choose a new password. The link works for 1 hour. If you did not ask for this, you can ignore this email.'],
      button: { label: 'Choose a new password', url: this.link(brand, '/reset-password', token) },
    });
  }
  signInCode(to: string, name: string, code: string, brand = plain) {
    return this.send(to, brand, {
      subject: `${code} is your ${brand.appName} code`, code,
      lines: [`Hello ${name},`, 'Enter this code to continue. It works once, for 10 minutes. Never share it: nobody from the school will ask for it. If you are not signing in, change your password.'],
    });
  }
  securityNotice(to: string, name: string, what: string, brand = plain) {
    return this.send(to, brand, { subject: `Your ${brand.appName} account was changed`, lines: [`Hello ${name},`, `${what} If this was not you, contact the school office straight away.`] });
  }
  /** Something the school sends on purpose: a reminder, a receipt or a statement. */
  notice(to: string, brand: MailBrand, m: Pick<Message, 'subject' | 'lines' | 'button' | 'file'>) {
    return this.send(to, brand, m);
  }
  test(to: string) {
    return this.deliver(to, plain, { subject: 'Hankra email test', lines: ['Your email settings work.'] });
  }

  /** The token sits after #, so browsers never send it to a server or record it in a referrer. */
  private link(brand: MailBrand, path: string, token: string) {
    return `${brand.baseUrl}${path}#token=${token}`;
  }

  private deliver(to: string, brand: MailBrand, m: Message) {
    const c = brandTheme(brand, false);
    const logo = brand.logoUrl ? `<img src="${escape(brand.baseUrl + brand.logoUrl)}" alt="${escape(brand.appName)}" height="44" style="height:44px;max-width:220px">`
      : `<span style="font-size:22px;font-weight:700;color:${c['brand-ink']}">${escape(brand.appName)}</span>`;
    const contact = [brand.supportEmail, brand.supportPhone].filter(Boolean).join(' · ');
    const footer = [brand.schoolName, contact, brand.showPoweredBy && brand.appName !== HANKRA.appName ? 'Powered by Hankra' : ''].filter((x): x is string => !!x);
    const html = `<div style="background:${c.page};padding:24px 12px;font-family:Inter,Arial,sans-serif;color:${c.ink}">
      <div style="max-width:520px;margin:auto;background:#fff;border:1px solid ${c.line};border-radius:16px;padding:28px">
      <div style="margin-bottom:20px">${logo}</div>${m.lines.map((l) => `<p style="line-height:1.55">${escape(l)}</p>`).join('')}
      ${m.code ? `<p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:20px 0">${m.code}</p>` : ''}
      ${m.button ? `<p style="margin:24px 0"><a href="${escape(m.button.url)}" style="background:${c.brand};color:${c['on-brand']};padding:13px 20px;border-radius:10px;text-decoration:none;font-weight:600">${m.button.label}</a></p>
      <p style="font-size:13px;color:${c.soft}">If the button does not work, copy this link:<br><span style="word-break:break-all">${escape(m.button.url)}</span></p>` : ''}
      </div><p style="max-width:520px;margin:16px auto 0;font-size:13px;color:${c.soft};text-align:center">${footer.map(escape).join('<br>')}</p></div>`;
    return this.transport.sendMail({
      from: { name: oneLine(brand.schoolName && brand.appName === HANKRA.appName ? `${brand.schoolName} (Hankra)` : brand.appName), address: fromAddress },
      replyTo: brand.supportEmail ?? undefined, to, subject: oneLine(m.subject), html,
      text: [...m.lines, m.code, m.button?.url, footer.join('\n')].filter(Boolean).join('\n\n'),
      attachments: m.file && [{ filename: m.file.name, content: m.file.bytes, contentType: 'application/pdf' }],
    });
  }
  /** Returns false instead of throwing: a mail outage must not undo the work that triggered the message. */
  private async send(to: string, brand: MailBrand, m: Message): Promise<boolean> {
    if (usernameOf(to)) return false; // Students have no mailbox.
    try {
      await this.deliver(to, brand, m);
      return true;
    } catch (e) {
      // The subject is left out: for sign-in emails it contains the code.
      this.log.error(`Could not send an email: ${e instanceof Error ? e.message : e}`);
      return false;
    }
  }
}
