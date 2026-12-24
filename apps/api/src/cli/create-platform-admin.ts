import { newToken, sha256 } from '../common/crypto.js';
import { config } from '../config.js';
import { Db } from '../db/db.service.js';

const [email, ...name] = process.argv.slice(2);
if (!email?.includes('@') || !name.length) {
  console.error('Usage: npm run platform:admin -- person@example.com "Full Name"');
  process.exit(1);
}
const db = new Db();
const user = await db.identity.user.upsert({
  where: { email: email.toLowerCase() }, update: { isPlatformAdmin: true },
  create: { email: email.toLowerCase(), fullName: name.join(' '), isPlatformAdmin: true },
});
const token = newToken();
await db.identity.authToken.create({
  data: { tokenHash: sha256(token), purpose: 'PASSWORD_RESET', userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) },
});
console.log(`${user.email} is a platform administrator. Set a password within 1 hour:\n${config.WEB_ORIGIN}/reset-password#token=${token}`);
await db.onModuleDestroy();
