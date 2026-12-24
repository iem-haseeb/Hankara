# Putting Hankra online

| Part | Service | Setting |
|---|---|---|
| Web app | Vercel | `vercel.json` |
| API | Render | `render.yaml` |
| Database | Supabase PostgreSQL | `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `DATABASE_CA_CERT` |
| Files | S3 or Supabase Storage | `S3_*` |
| Request limits | Upstash Redis | `REDIS_URL` |
| Email | Your mail server | `SMTP_*`, `MAIL_FROM` |

**Before any real school data goes in**, the agreement (17 Dec 2026) needs two things from the Proprietor in writing: approval of the hosting location, because none of these services stores data in Ghana (clause 5.3), and approval of the running costs (clause 12.3). Create the accounts in Highcrest's name (clause 12.2). Until then, use demo data only.

## 1. Supabase
1. Create a project in Frankfurt or London.
2. Put a long random password in `infra/supabase.sql` and run it in the SQL editor.
3. Under Connect, copy two addresses:
   - `MIGRATION_DATABASE_URL`: the **session pooler** (port 5432), user `postgres.<project>`, with `?sslmode=require` at the end.
   - `DATABASE_URL`: the **transaction pooler** (port 6543), with the user changed to `hankra_app.<project>` and the password from step 2. Never use the `postgres` user here: it bypasses the separation between schools.
4. `DATABASE_CA_CERT`: download the certificate from Database settings, then `awk 'NF{printf "%s\\n",$0}' prod-ca.crt`.

Hankra does not use Supabase's own API. The migrations remove its access to every table; also turn off the Data API in the project settings.

## 2. S3 and Upstash
- **S3:** a private bucket, and a key that can only read, write and delete in it. For Supabase Storage, use its S3 endpoint and region.
- **Upstash:** same region as Render. Use the `rediss://` address.

## 3. Render
New > Blueprint, choose this repository, fill in the settings it asks for. Create `ENCRYPTION_KEY` with `openssl rand -base64 32` and keep a copy somewhere safe: losing it means everyone sets up two-step sign-in again. `WEB_ORIGIN` is the web app's address, such as `https://hankra.vercel.app`. Migrations run before each release.

**Notices on phones.** Run `npm run push:keys` once and copy the three `VAPID_` values into Render. Use a new pair, not the one from your computer, and keep it: new keys switch off every device. `VAPID_CONTACT` is an address of the school that Google, Apple and Mozilla can write to. Those companies deliver the notices, so names and amounts pass, encrypted, through servers outside Ghana. Get the Proprietor's written approval before live data.

**Keep the server awake.** Reminders, emails and phone notices are sent by the API itself every few seconds. On a free plan that sleeps, they wait until somebody opens the app. `render.yaml` uses the starter plan, which does not sleep.

## 4. Vercel
Put the Render address in `vercel.json`, then import the repository, leaving the root directory as it is. The browser only ever talks to the Vercel address, which is what lets the sign-in cookie work.

## 5. Check it
1. `/api/health` on the Vercel address answers `{"ok":true}`.
2. Create the first account, with the production settings loaded: `npm run platform:admin -- you@example.com "Your Name"`.
3. Sign in, then look at the address shown under My account. If it is not your own, change `TRUST_PROXY` until it is: request limits depend on it.

## A school's own domain
Add the domain to the Vercel project, point its DNS there, then set it under Schools as platform administrator. That domain then shows the school's branding, and its emails link to it.
