import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

const host = process.env.TEST_DB_HOST ?? 'localhost:5442';
export const OWNER_URL = `postgresql://hankra_owner:hankra_owner_dev@${host}/hankra_test`;

export default defineConfig({
  plugins: [swc.vite({ jsc: { target: 'es2022', parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true } } })],
  test: {
    include: ['test/**/*.test.ts'], globalSetup: 'test/global-setup.ts', setupFiles: ['reflect-metadata'],
    testTimeout: 20_000, hookTimeout: 30_000,
    env: {
      NODE_ENV: 'test', WEB_ORIGIN: 'http://web.test', SMTP_URL: 'smtp://127.0.0.1:1', MAIL_FROM: 'test@hankra.test',
      DATABASE_URL: `postgresql://hankra_app:hankra_app_dev@${host}/hankra_test`,
      MIGRATION_DATABASE_URL: OWNER_URL,
      ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    },
  },
});
