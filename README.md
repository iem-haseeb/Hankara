# Hankra

School management and parent communication platform. Milestones 1 to 6: sign-in, users, roles, school set-up, activity log, branding, sessions, dashboards, student records with import and export, profiles for everyone, class pages, learning (lessons, homework, quizzes, marks), student sign-ins, activities with parents' approval, notices, documents on file, attendance, results, progress per subject, transcripts and report cards, timetables, requests from families, school transport, announcements, payment vouchers and spending, stock and purchase orders, and fees: class fees, discounts, bills, receipts, arrears, reminders and notices on phones.

## Run it locally
Needs Node 22.18+ and Docker.

```bash
cp .env.example .env      # then set ENCRYPTION_KEY: openssl rand -base64 32
npm install
npm run setup             # database, migrations, demo data
npm run dev               # http://localhost:5173
```

Emails are not really sent in development. Read them at http://localhost:8035.

## Demo accounts
With `DEMO_MODE=true` in `.env`, the sign-in page lists every demo account: click one and you are in, codes included. Production refuses to start with this setting on.

Password for all: `Hankra-demo-2026`. Signing in by hand? Get the two-step code with `npm run demo:code`. A code works once, so wait for the next one to sign in again.

| Email (all @demo.test) | Who | Code |
|---|---|---|
| proprietor | Proprietor: everything, including branding and security | app |
| head, safeguarding | Headteacher, Safeguarding Lead | app |
| admin, accounts, hr | Administrator, Accounts Officer, HR Officer | app |
| teacher | Teacher of two classes, and of Computing in Grade 5. One register is still to send (17 December) and one class of marks to finish | |
| student.demo (a username, no @) | Student in Grade 5, child of `parent` | |
| parent | Parent of three children: progress, report cards, attendance, timetable, requests, school bus, fees, homework | |
| timetable | Timetable Officer: every timetable, the school day and exams, and nothing else | |
| transport | Transport Officer: buses, routes, riders, and where each child is today | |
| driver, driver2 | Drivers, one route each, with Driver mode for the phone | |
| stores | Storekeeper: stock, suppliers and orders | |
| caterer | Caterer; feeding comes in a later milestone | |
| teacher.parent | One person, two roles | |
| two.schools | One person in two schools | |
| email.codes | Administrator who gets codes by email (http://localhost:8035) | email |
| other | Proprietor of the second school, with its own branding | app |
| platform | Platform administrator: opens schools, sees no school data | app |

`npm run db:seed` adds what is missing and deletes nothing. The one thing it changes: on a database from before the 2025/26 demo results, it moves the made-up admission dates of demo students back a year so that their earlier results fit. Their admission history keeps the older date.

## Email
Put your mail server in `.env`: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USER`, `SMTP_PASSWORD` and `MAIL_FROM`. Then run `npm run mail:test -- you@example.com`, which says what is wrong if it fails. While `SMTP_HOST` is empty, mail goes to the local test inbox.

## Branding
A school's Proprietor sets the app name, colours, logo, icon and wording under **Branding**. It applies to the app, the emails and the sign-in page at `/s/<school>`. A platform administrator sets a school's own domain and the "Powered by Hankra" line.

## Student records
**Students → Register student** takes the child, photo, class, school year, previous school, up to four contacts and medical details on one page. The admission number is made automatically. A child registered for a later year stays out of this year's classes and joins theirs when **New school year** is run.

A student's page has five parts: Overview, School record (class, attendance and average for every term, with the approved report cards), Fees, Documents and sign-ins, and Admission history. Each person sees only the parts their role covers. Records of students who left stay under **Students → Left the school**.

## Fee accounts
Each student has a statement by term: previous balance, charges, discounts, payments and what is still owed. Amounts are whole pesewas. Every payment gets the next receipt number, and the parents get a notice in the app.

- The Accounts Officer and Proprietor add charges and payments. Only the Proprietor gives discounts or cancels a line. The Administrator reads. Parents see their own children's accounts; teachers and students see none.
- Lines are never changed or deleted, and the database refuses it. A cancelled line stays on the statement and counts for nothing.
- **Class fees** (Fees → Class fees): a price list per class and term. *Bill* shows every bill first and sends exactly what was on screen. A bill can be taken back; payments stay.
- **Discounts**: for brothers and sisters, children of staff, or chosen students, as a percentage or an amount, off school fees only. They are worked out when bills go out.
- **Still to pay** and **Payments**: lists by class, lateness, day and way of paying, as PDF or Excel. Payments cover the oldest charges first.
- **Print, PDF or share**: receipts (A5, A4, 80 mm roll), statements, lists and report cards. The office can email a receipt or statement, or open WhatsApp with the message typed in.
- **Reminders**: sent by hand, or by rules that start switched off. Nothing goes to phones or by email between 21:00 and 06:00.
- Who may do what: Proprietor and Administrator set fees, discounts and reminders; the Accounts Officer bills, records payments and sends reminders; only the Proprietor cancels a payment.

### Notices on phones
People switch them on under **My account → Notices on this device**. The server needs a key pair: `npm run push:keys` prints the lines for `.env`. Changing the keys later switches off every device. iPhones need the app on the Home Screen first. Signing out switches the device off.

## Attendance, results and timetable
- **Registers** open for the class teacher in the current term, and for the Headteacher in the current school year. Late counts as at school; ill and excused do not. Without a signal the register waits on the phone and sends itself, as long as the page stays open.
- **Staff times**: a tablet at the gate shows a code that changes every 30 seconds. Set it up under **Staff times**. Anyone holding the link can show the screen, so make a new one if it gets out.
- **Results**: teachers enter marks and hand in, the class teacher sends the class, and the Headteacher or Proprietor publishes. A published card is kept exactly as approved. Weights, grades and ratings under **Results → Grading** are examples until the school confirms them.
- **OIC and GES rules**: each can have its own weight and grades. Under **Results → Grading** choose which subjects of which classes follow them; all others follow the school's rules. The GES levels filled in at first are an example that nobody has checked against the official document yet.
- **Class report**: every subject and every student of a class for one term, as PDF or Excel, from the page of the class. It says DRAFT until the results are approved.
- **Progress**: each subject for each child, from published report cards and marked homework. The class average shows only when at least five children count towards it, and the school can switch it off under **Results → Grading**.
- **Transcript**: every published card, year by year, on one page to print, save as PDF or share. Marks that are not approved never appear.
- **Timetable**: one school day for all classes. Clashes are pointed out, not refused. The Headteacher, Administrator and Timetable Officer change every class, and a class teacher changes their own. When families can see the timetable, saving a change tells them and the teachers concerned, and the changed lessons stay marked for two weeks.

## Announcements
The Proprietor, Headteacher and Administrator write to all families, some classes, or the parents of chosen students, and to all staff if they tick it. People get a notice in the app and on their phone, and by email if the sender ticks that and they have emails switched on. The sender sees who has opened it and who has not. After the "show until" day it leaves the home screen but can still be read. One that was sent to the parents of chosen students is not shown to the students.

## Vouchers and spending
Every payment out starts as a voucher with the next number (PV-00001). Someone with `vouchers.approve` says yes or no, then the Accounts Officer pays and records how.

- Nobody approves their own voucher, unless no other person can approve. The activity log says so when that happens.
- Money counts as spent on the day it was **paid**, not asked for or approved. A cancelled voucher no longer counts, and keeps its number.
- A payment reference used before is pointed out before it is saved.
- There is one approval step. Limits by amount wait for Highcrest's decision.

## Stock and orders
Every change to a quantity is a line under **In and out** that cannot be changed or deleted, and `moveStock` in `inventory/stock.ts` is the only code that changes one. A wrong number is put right with a count. When an item falls to its warning number, everyone who can see the stock gets one notice.

Orders to suppliers need approval, by the same rule as vouchers. Goods can arrive in parts, and are added to the stock as they are taken in. An order does not make a voucher: ask for the payment under **Spending**.

## Requests from families
A parent sends a request about one child, with up to 6 files of 5 MB. The class teacher or the office answers. The sender sees when it was read, by whom it was answered, and the answer; the school sees when the family has read the answer. Rules are in `requests/access.ts`.

## School transport
The Transport Officer sets up buses, routes, stops and riders under **Transport**. The driver starts a trip in Driver mode and marks each child: on the bus, at school, handed over (and to whom), or did not ride. A trip cannot be finished until every child is accounted for and the driver has walked through the empty bus. Parents get a notice at each step and can say in advance that a child will not ride. Drivers see photos and contacts of the children on their own route only.

There is no live map: the status comes from what the driver marks. Driver mode needs a signal.

## Student lists: import and export
**Students → Import** takes `.xlsx` or `.csv`, up to 2,000 students and 3 MB. It recognises common headings, checks every row, and saves nothing until you confirm. Try it with the made-up children in [samples/](samples/), which include a few mistakes on purpose.

- A child already in Hankra is recognised by admission number, or by name and date of birth. Importing the same file twice adds nobody.
- Dates are read day first. Unclear dates are refused, never guessed.
- Brothers and sisters with the same parent name and phone share one contact.
- Exports use the import's column names, so an exported file can be edited and imported again with "Update them from the file".

The uploaded file is never stored. **New school year** moves every class up in one step and cannot be undone in one step, so take a backup first.

## Profiles: who sees what
| | The person | HR, Proprietor | Headteacher | Other colleagues | Parents |
|---|---|---|---|---|---|
| Name, photo, job title, "About" | changes photo and About | change | see | see | see, for their children's teachers only |
| Address, birthday, emergency contact | changes | change | see | no | no |
| Staff record: licences, certificates, start date | sees | change | see | no | no |

Parents' own details are seen and changed by the office (`students.view.all`, `students.manage`). Name and main phone belong to the login, which may serve several schools, so only the person changes them. Pay, bank details and national ID numbers do not belong in these tables: payroll will have its own.

## Learning
On a class page, **Teachers and subjects** decides who teaches what. A class teacher works in every subject of the class, a subject teacher only in theirs. The student or a parent hands in work: text, photos, PDF or Office files, up to 6 files of 5 MB. Marks show to the family as soon as they are saved, and the mark book averages them.

- Each lesson and homework belongs to a term. The screens show the current school year; earlier years stay in the database until report cards are built.
- A quiz is marked at once and allows one try. Families see the right answers only after the last day. The teacher can correct a mark or allow another try. Once someone has answered, the questions are fixed.
- Files are recognised by their content, not their name. Anything that is not a picture is only ever downloaded.
- Without S3 the files are kept in the database, and so in every backup. Set up S3 before teachers start using this daily.

## Student sign-ins
The office creates them, one at a time on the student's page or for a whole class on the class page. Students sign in with a username, because most have no email address. The password is shown once and can be printed.

- A student sees their own page, class, homework, marks and activities. They do not see classmates, documents, medical details, or anything about their parents.
- The parents are told when a sign-in is made, and can make a new password or switch it off at any time. The class teacher can also make a new password.
- A sign-in stops when the student leaves the school.

## Activities and approvals
Clubs, sports, trips, events, and plain permission requests such as photos on the website. **A child takes part only when a parent says yes**; a student can only ask. If the school changes the name, details, dates or place, parents who said yes are asked again. The office can enter an answer given on paper, and the parent is told. Teachers can set up activities for their own classes. Every answer is in the activity log.

Notices appear under the bell in the app, and on phones where people switched them on. They are not sent by SMS yet.

## Documents and health details
| | Office | Headteacher | Class teachers | Parents | HR, Proprietor |
|---|---|---|---|---|---|
| A student's documents | keeps | sees | no | add; see their own uploads and what the school shares | Proprietor keeps, HR no |
| A student's health details | keeps | sees | no | see their own child's, without the school's notes | Proprietor keeps, HR no |
| A colleague's documents | no | sees | their own | no | keep |

- One parent does not see what the other parent uploaded: they may live apart.
- Opening someone else's document is recorded in the activity log.
- Blood group (O+) and genotype (AS) are separate fields. The import reads the usual ways of writing them, and leaves unclear ones for a person to decide.
- There is no document type for contracts or payslips, because pay is for the Proprietor only.

## Going online
See [docs/DEPLOY.md](docs/DEPLOY.md) for Supabase, Upstash Redis, S3, Render and Vercel. Each is switched on by its settings in `.env`; without them everything runs locally.

## Layout
- `packages/shared`: roles, permissions and input rules, used by both the API and the web app. **The role matrix is `src/permissions.ts`.**
- `apps/api`: NestJS, Prisma, PostgreSQL
- `apps/web`: React, Vite, Tailwind

## Rules to keep
1. **Every route declares who may use it** with `@Can`, `@SignedIn`, `@PlatformOnly` or `@Public`. The guard refuses routes without one, and a test fails.
2. **School data goes through `db.forSchool(schoolId, ...)`.** The API's database user cannot bypass row-level security, so a forgotten filter returns nothing rather than another school's data.
3. **A new table with a `schoolId`** needs a policy and grants in its migration, as in `20261224000100_security`. A test fails if the policy is missing. Links between school tables must include `schoolId` in the foreign key.
4. **Student queries start from `visibleStudents(ctx)`**, which limits teachers to their classes and parents to their children. Never pass Prisma an `OR` that may be empty: inside an `AND` it is dropped and matches everyone. Use `{ id: { in: [] } }` for "nobody".
   Lessons and homework start from the filters in `learning/access.ts`, and profiles from `rights()` in `people.controller.ts`, documents from `readable()` in `documents.controller.ts`, and activities from `activities/access.ts`, registers from `attendance/rules.ts`, results from `results/access.ts`, fees from `feeStudents()` in `fees.controller.ts`, and announcements from `announcements/access.ts`.
   Notices go out with `notify(tx, ...)` in the same transaction as the change.
   Anything that hands out admission numbers or moves students calls `lockStudents` first.
5. **Changes call `audit(tx, ...)`** in the same transaction. Never put medical details, home addresses, emergency contacts, passwords, document titles or reasons for absence in the log.
6. **Web state has one home each.** Server data lives in React Query (`useGet`, `useSend`), browser preferences and toasts in the Zustand stores in `state.ts`, and form input in the form.
7. **Components use the named colours** (`bg-brand`, `text-soft`), never fixed ones, so branding and dark mode reach everything.

## Commands
| Command | Does |
|---|---|
| `npm test` | API tests, on a separate `hankra_test` database |
| `npm run build` | Production build of both apps |
| `npm run backup` / `npm run backup:verify` | Take a backup / prove it restores |
| `docker compose --profile backup up -d` | Daily local backups |
| `npm run mail:test -- you@example.com` | Check the mail server settings |
| `npm run platform:admin -- email "Name"` | Create a platform administrator |

## Before real data goes in
- Highcrest signs the data processing agreement and approves the hosting location, the role matrix, and sign-ins for students.
- New passwords for both database roles, a new `ENCRYPTION_KEY` stored apart from the backups, HTTPS, `NODE_ENV=production`, a real mail provider, and the correct `TRUST_PROXY`.
- Losing `ENCRYPTION_KEY` means everyone must set up two-step sign-in again.
- Encrypted off-site copies of the daily backups, and an agreed rule for removing old ones. Nothing removes them today.
- Set `REDIS_URL` before running more than one API process. Without it, each process counts request limits on its own.
