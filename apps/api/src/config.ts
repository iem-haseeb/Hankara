import { z } from 'zod';

/** An empty line in .env means "not set". */
const blank = <T extends z.ZodType>(s: T) => z.preprocess((v) => (v === '' ? undefined : v), s);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().default(4100),
  PORT: blank(z.coerce.number().int().optional()), // Set by Render and similar hosts
  WEB_ORIGIN: z.url().transform((u) => new URL(u).origin),
  DATABASE_URL: z.string().min(1),
  ENCRYPTION_KEY: z.string().refine((k) => Buffer.from(k, 'base64').length === 32, 'must be 32 bytes, base64 encoded'),
  SMTP_HOST: blank(z.string().optional()),
  SMTP_PORT: blank(z.coerce.number().int().default(587)),
  SMTP_SECURITY: blank(z.enum(['starttls', 'tls', 'none']).default('starttls')),
  SMTP_USER: blank(z.string().optional()),
  SMTP_PASSWORD: blank(z.string().optional()),
  SMTP_URL: blank(z.string().optional()),
  MAIL_FROM: z.string().min(1),
  /** PEM text of the database's certificate authority. Supabase needs it: Project settings, Database, SSL. */
  DATABASE_CA_CERT: blank(z.string().optional()),
  REDIS_URL: blank(z.string().regex(/^rediss?:\/\//, 'must start with redis:// or rediss://').optional()),
  S3_BUCKET: blank(z.string().optional()),
  S3_REGION: blank(z.string().default('us-east-1')),
  S3_ENDPOINT: blank(z.url().optional()),
  S3_ACCESS_KEY_ID: blank(z.string().optional()),
  S3_SECRET_ACCESS_KEY: blank(z.string().optional()),
  /** Notices on phones. Both keys or neither; without them, notices stay inside the app. Make a pair with: npm run push:keys */
  VAPID_PUBLIC_KEY: blank(z.string().optional()),
  VAPID_PRIVATE_KEY: blank(z.string().optional()),
  /** How the browser makers can reach whoever runs this server: https://… or mailto:… */
  VAPID_CONTACT: blank(z.string().regex(/^(https:\/\/|mailto:)/, 'must start with https:// or mailto:').optional()),
  DEMO_MODE: blank(z.stringbool().default(false)),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
}).refine((c) => c.SMTP_HOST || c.SMTP_URL, { message: 'Set SMTP_HOST (or SMTP_URL)', path: ['SMTP_HOST'] })
  .refine((c) => !c.SMTP_USER === !c.SMTP_PASSWORD, { message: 'Set both SMTP_USER and SMTP_PASSWORD, or neither', path: ['SMTP_USER'] })
  .refine((c) => !c.S3_BUCKET || (c.S3_ACCESS_KEY_ID && c.S3_SECRET_ACCESS_KEY), { message: 'S3_BUCKET also needs S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY', path: ['S3_BUCKET'] })
  .refine((c) => !c.VAPID_PUBLIC_KEY === !c.VAPID_PRIVATE_KEY, { message: 'Set both VAPID keys, or neither', path: ['VAPID_PUBLIC_KEY'] })
  .refine((c) => c.NODE_ENV !== 'production' || !c.DEMO_MODE, { message: 'must be off in production', path: ['DEMO_MODE'] })
  .refine((c) => c.NODE_ENV !== 'production' || !c.SMTP_HOST || c.SMTP_SECURITY !== 'none', { message: 'Email must be encrypted in production', path: ['SMTP_SECURITY'] });

const parsed = schema.safeParse(process.env);
if (!parsed.success) throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
export const config = parsed.data;
export const isProduction = config.NODE_ENV === 'production';
