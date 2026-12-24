import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { config } from '../config.js';

const key = Buffer.from(config.ENCRYPTION_KEY, 'base64');

export const newToken = () => randomBytes(32).toString('base64url');
/** For random tokens only. Passwords use Argon2. */
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}
export function decrypt(value: string): string {
  const raw = Buffer.from(value, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

export const hashPassword = (password: string) => hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
const decoy = hashPassword(newToken());
/** Takes the same time whether or not the account exists, so timing does not reveal who has one. */
export async function checkPassword(stored: string | null | undefined, password: string): Promise<boolean> {
  const ok = await verify(stored ?? (await decoy), password);
  return ok && !!stored;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newRecoveryCode = () => {
  const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
};
export const normaliseRecoveryCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** For short codes: without the server's key, a leaked database cannot be searched for the six digits. */
export const keyedHash = (value: string) => createHmac('sha256', key).update(value).digest('hex');
