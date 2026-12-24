import { config } from '../config.js';
import { MailService } from '../mail/mail.service.js';

const to = process.argv[2];
if (!to?.includes('@')) { console.error('Usage: npm run mail:test -- you@example.com'); process.exit(1); }
const mail = new MailService();
const server = config.SMTP_HOST ? `${config.SMTP_HOST}:${config.SMTP_PORT} (${config.SMTP_SECURITY})` : 'the SMTP_URL server';
try {
  await mail.transport.verify();
  console.log(`Connected to ${server}${config.SMTP_USER ? ' and signed in' : ''}.`);
  await mail.test(to);
  console.log(`Test email accepted for ${to}. Check the inbox, and the spam folder.`);
} catch (e) {
  const err = e as { code?: string; message: string };
  const hint: Record<string, string> = {
    EAUTH: 'The server refused SMTP_USER or SMTP_PASSWORD. Some providers need an app password.',
    ESOCKET: 'Check SMTP_PORT and SMTP_SECURITY: usually 587 with starttls, or 465 with tls.',
    ETIMEDOUT: 'No answer. Check SMTP_HOST and SMTP_PORT, and whether your network blocks outgoing mail.',
    ECONNECTION: 'Check SMTP_HOST and SMTP_PORT.', EDNS: 'SMTP_HOST was not found.', EENVELOPE: 'The server refused the sender or recipient. MAIL_FROM usually has to belong to your account.',
  };
  console.error(`Email failed on ${server}: ${err.message}\n${hint[err.code ?? ''] ?? ''}`);
  process.exitCode = 1;
}
mail.transport.close();
