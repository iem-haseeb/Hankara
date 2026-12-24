import type { QuestionType, Role } from '@hankra/shared';
import { DEFAULT_GRADING, DEFAULT_PERIODS, GES_EXAMPLE, isRight, isStaff, PUPIL_DOMAIN, requiresMfa, USUAL_EXPENSES } from '@hankra/shared';
import { randomBytes } from 'node:crypto';
import { encrypt, hashPassword } from '../common/crypto.js';
import { isProduction } from '../config.js';
import { Db, LONG, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { everyone, familiesOf, notify } from '../notices/notices.js';
import { makeCards } from '../results/access.js';
import { portrait, worksheet } from './drawings.js';
import { DEMO_ACCOUNTS, DEMO_MFA_SECRET, DEMO_PASSWORD, STUDENT_USERNAME } from './demo.js';

// Adds what is missing, and fills blanks on demo students and staff. It never deletes, or changes what someone typed, so it is safe to run again.
// One thing it does move: admission dates that an earlier run made up, so that last year's report cards have pupils to belong to.
if (isProduction) throw new Error('Demo data must never be loaded in production');
const db = new Db();
const passwordHash = await hashPassword(DEMO_PASSWORD);
const DAY = 86_400_000;
const now = Date.now();
const d = (s: string) => new Date(`${s}T00:00:00Z`);

/** Activity log ids sort by time, so past entries need ids from the past. */
function uuid7(ms: number) {
  const b = randomBytes(16);
  b.writeUIntBE(ms, 0, 6);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
/** Same "random" numbers every time, so everyone's demo looks alike. */
let state = 42;
const pick = (n: number) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor((state / 2147483648) * n); };

type Member = { email: string; name: string; roles: Role[]; status?: 'ACTIVE' | 'INVITED' | 'DEACTIVATED'; emailCodes?: boolean };
async function person(p: { email: string; name: string; mfa?: boolean; emailCodes?: boolean; platform?: boolean; joined?: boolean }) {
  return db.identity.user.upsert({
    where: { email: p.email }, update: {},
    create: {
      email: p.email, fullName: p.name, phone: `+233 20 000 ${String(pick(10_000)).padStart(4, '0')}`, passwordHash: p.joined === false ? null : passwordHash, isPlatformAdmin: p.platform ?? false,
      ...(p.emailCodes ? { mfaMethod: 'EMAIL' as const, mfaEnabledAt: new Date() } : p.mfa ? { mfaSecret: encrypt(DEMO_MFA_SECRET), mfaEnabledAt: new Date() } : {}),
    },
  });
}

async function ensureSchool(slug: string, name: string, details: object) {
  return db.run({ platform: true }, async (tx) => {
    const found = await tx.school.findUnique({ where: { slug } });
    return found ?? tx.school.create({ data: { slug, name, ...details } });
  });
}
async function members(schoolId: string, list: Member[]) {
  const ids = new Map<string, { id: string; userId: string; name: string }>();
  for (const m of list) {
    const status = m.status ?? 'ACTIVE';
    const user = await person({ email: m.email, name: m.name, mfa: requiresMfa(m.roles), emailCodes: m.emailCodes, joined: status !== 'INVITED' });
    const row = await db.forSchool(schoolId, (tx) => tx.membership.upsert({
      where: { schoolId_userId: { schoolId, userId: user.id } }, update: {},
      create: { schoolId, userId: user.id, roles: m.roles, status, acceptedAt: status === 'INVITED' ? null : new Date(now - 60 * DAY) },
    }));
    ids.set(m.email, { id: row.id, userId: user.id, name: user.fullName });
  }
  return ids;
}
async function setUp(tx: Tx, schoolId: string, classNames: string[], subjects: string[], departments: string[]) {
  const { id: yearId } = await tx.academicYear.upsert({
    where: { schoolId_name: { schoolId, name: '2026/27' } }, update: {},
    create: { schoolId, name: '2026/27', startsOn: d('2026-09-01'), endsOn: d('2027-07-31'), isCurrent: true },
  });
  await tx.academicYear.upsert({
    where: { schoolId_name: { schoolId, name: '2027/28' } }, update: {},
    create: { schoolId, name: '2027/28', startsOn: d('2027-09-01'), endsOn: d('2028-07-31') },
  });
  const hasCurrent = !!(await tx.term.findFirst({ where: { isCurrent: true } }));
  await tx.term.createMany({ skipDuplicates: true, data: [
    { schoolId, yearId, name: 'Term 1', startsOn: d('2026-09-07'), endsOn: d('2026-12-17'), isCurrent: !hasCurrent },
    { schoolId, yearId, name: 'Term 2', startsOn: d('2027-01-11'), endsOn: d('2027-04-08') },
    { schoolId, yearId, name: 'Term 3', startsOn: d('2027-04-27'), endsOn: d('2027-07-23') },
  ] });
  await tx.schoolClass.createMany({ skipDuplicates: true, data: classNames.map((name, level) => ({ schoolId, name, level })) });
  await tx.subject.createMany({ skipDuplicates: true, data: subjects.map((name) => ({ schoolId, name, code: name.replace(/[^A-Z]/gi, '').slice(0, 3).toUpperCase() })) });
  await tx.department.createMany({ skipDuplicates: true, data: departments.map((name) => ({ schoolId, name })) });
  const rows = await tx.schoolClass.findMany({ where: { name: { in: classNames } } });
  return classNames.map((n) => rows.find((r) => r.name === n)!.id);
}

const FIRST = ['Ama', 'Kofi', 'Esi', 'Yaw', 'Abena', 'Kwame', 'Akosua', 'Kwesi', 'Adwoa', 'Kojo', 'Efua', 'Fiifi', 'Nana', 'Yaa', 'Kweku', 'Araba', 'Ebo', 'Maame', 'Selorm', 'Dela', 'Naa', 'Tetteh', 'Zainab', 'Ibrahim'];
const LAST = ['Mensah', 'Owusu', 'Asante', 'Boateng', 'Osei', 'Addo', 'Appiah', 'Quaye', 'Agyei', 'Darko', 'Amoah', 'Tetteh', 'Sarpong', 'Lamptey', 'Ofori', 'Baidoo', 'Gyamfi', 'Dogbe', 'Fuseini', 'Annan'];

const FEMALE = new Set(['Ama', 'Esi', 'Abena', 'Akosua', 'Adwoa', 'Efua', 'Yaa', 'Araba', 'Maame', 'Dela', 'Naa', 'Zainab']);
const first = (name: string) => name.split(' ')[0]!;

/** Families share a surname. About one in three has two children here; a few have no parent account yet. */
async function students(schoolId: string, prefix: string, total: number, classIds: string[]) {
  const already = await db.forSchool(schoolId, (tx) => tx.student.count());
  let n = already;
  let family = 0;
  while (n < total) {
    family++;
    const surname = LAST[pick(LAST.length)]!;
    const size = Math.min(total - n, pick(3) === 0 ? 2 : 1);
    const parent = family % 9 === 0 ? null : (await members(schoolId, [{ email: `${prefix.toLowerCase()}.family${family}@demo.test`, name: `${FIRST[pick(FIRST.length)]} ${surname}`, roles: ['PARENT'], status: family % 7 === 0 ? 'INVITED' : 'ACTIVE' }])).values().next().value!;
    await db.forSchool(schoolId, async (tx) => {
      for (let i = 0; i < size; i++) {
        n++;
        const s = await tx.student.create({ data: {
          schoolId, admissionNo: `${prefix}-${String(n).padStart(4, '0')}`, fullName: `${FIRST[pick(FIRST.length)]} ${surname}`,
          classId: n % 47 === 0 ? null : classIds[n % classIds.length]!, createdAt: new Date(now - (n > total - 9 ? pick(25) : 40 + pick(300)) * DAY),
        } });
        if (parent) await tx.guardianLink.create({ data: { schoolId, studentId: s.id, membershipId: parent.id, relationship: FEMALE.has(first(parent.name)) ? 'Mother' : 'Father' } });
      }
    });
  }
}

const STREETS = ['Lagos Avenue', 'Ritz Junction', 'Frafraha Road', 'Lakeside Drive', 'Housing Down', 'Pantang Road', 'Commandos Street', 'Ashiyie Road'];
const MEDICAL = [
  { allergies: 'Groundnuts. Carries an EpiPen in the school bag.', bloodGroup: 'O+' }, { conditions: 'Asthma', medication: 'Blue inhaler before sports' }, { conditions: 'Sickle cell trait', genotype: 'AS' },
  { dietaryNeeds: 'No pork' }, { allergies: 'Penicillin', doctorName: 'Dr Demo', doctorPhone: '+233200000111' }, { conditions: 'Wears glasses' },
];
/** Fills in the full record for demo students that have only a name so far. */
async function records(schoolId: string, prefix: string) {
  await db.forSchool(schoolId, async (tx) => {
    const blank = await tx.student.findMany({
      where: { admissionNo: { startsWith: `${prefix}-` }, dateOfBirth: null, address: null, contacts: { none: {} } }, orderBy: { admissionNo: 'asc' },
      include: { class: true, guardians: { include: { membership: { include: { user: true } } } } },
    });
    const { id: yearId } = await tx.academicYear.findFirstOrThrow({ where: { name: '2026/27' } });
    const { id: lastYearId } = await tx.academicYear.upsert({ where: { schoolId_name: { schoolId, name: '2025/26' } }, update: {}, create: { schoolId, name: '2025/26', startsOn: d('2025-09-01'), endsOn: d('2026-07-31') } });
    const classes = await tx.schoolClass.findMany({ where: { isActive: true }, orderBy: { level: 'asc' } });
    const people = new Map<string, string>();
    const contact = async (key: string, fullName: string, email: string | null) => {
      if (!people.has(key)) people.set(key, (await tx.contact.create({ data: { schoolId, fullName, email, phone: `+2332000${String(10_000 + pick(89_999))}` } })).id);
      return people.get(key)!;
    };
    for (const [i, s] of blank.entries()) {
      const born = new Date(Date.UTC(2024 - (s.class?.level ?? 4), pick(12), 1 + pick(28)));
      // Four in five were here last year, one class lower.
      const before = Number(s.admissionNo.split('-')[1]) % 5 ? classes[classes.findIndex((c) => c.id === s.classId) - 1] : undefined;
      const admittedOn = s.admittedOn ?? (before ? d('2025-09-08') : new Date(now - 90 * DAY));
      const surname = s.fullName.split(' ').at(-1)!;
      await tx.student.update({ where: { id: s.id }, data: {
        dateOfBirth: born, sex: FEMALE.has(first(s.fullName)) ? 'FEMALE' : 'MALE', address: `House ${1 + pick(90)}, ${STREETS[pick(STREETS.length)]}, Adenta`,
        ghanaPostGps: `GD-${100 + pick(800)}-${1000 + pick(8999)}`, previousSchool: pick(3) ? null : ['Little Stars Demo School', 'Bright Future Demo Academy'][pick(2)]!, admittedOn,
      } });
      if (!(await tx.studentEvent.count({ where: { studentId: s.id } }))) await tx.studentEvent.create({ data: { schoolId, studentId: s.id, type: 'ADMITTED', on: admittedOn, yearId: admittedOn >= d('2026-09-01') ? yearId : lastYearId, toClassId: before?.id ?? s.classId, actorName: 'Demo Administrator' } });
      if (before && !s.admittedOn) await tx.studentEvent.create({ data: { schoolId, studentId: s.id, type: 'PROMOTED', on: d('2026-09-07'), yearId, fromClassId: before.id, toClassId: s.classId, actorName: 'Demo Administrator' } });
      const g = s.guardians[0];
      if (i % 29 === 28) continue; // A few have nobody to call, so the dashboard has something to point out.
      const relationship = g?.relationship ?? 'Mother';
      const one = await contact(g?.membershipId ?? s.id, g?.membership.user.fullName ?? `Akosua ${surname}`, g?.membership.user.email ?? (i % 2 ? `contact${i}.${prefix.toLowerCase()}@demo.test` : null));
      await tx.studentContact.create({ data: { schoolId, studentId: s.id, contactId: one, relationship, livesWith: true, isEmergency: true, mayCollect: true } });
      if (pick(3)) await tx.studentContact.create({ data: { schoolId, studentId: s.id, contactId: await contact(`2:${g?.membershipId ?? s.id}`, `${relationship === 'Father' ? 'Efua' : 'Kwame'} ${surname}`, null), position: 1, relationship: ['Aunt or uncle', 'Grandparent', 'Driver'][pick(3)]!, mayCollect: pick(2) === 0 } });
      if (i % 8 === 0) await tx.studentMedical.create({ data: { schoolId, studentId: s.id, ...MEDICAL[(i / 8) % MEDICAL.length]! } });
    }
    if (blank.length > 100 && !(await tx.student.count({ where: { status: { not: 'ACTIVE' } } }))) {
      const last = await tx.schoolClass.findFirstOrThrow({ orderBy: { level: 'desc' } });
      for (const [i, [status, name, note]] of ([['WITHDRAWN', 'Kwesi Leaver', 'Family moved to Tema'], ['TRANSFERRED', 'Abena Leaver', 'Bright Future Demo Academy'], ['GRADUATED', 'Yaa Leaver', null]] as const).entries()) {
        const s = await tx.student.create({ data: { schoolId, admissionNo: `${prefix}-${String(151 + i).padStart(4, '0')}`, fullName: name, status, admittedOn: d('2020-09-08'), leftOn: d('2026-10-30'), dateOfBirth: d('2014-05-05'), sex: FEMALE.has(first(name)) ? 'FEMALE' : 'MALE' } });
        await tx.studentEvent.createMany({ data: [{ schoolId, studentId: s.id, type: 'ADMITTED', on: d('2020-09-08'), actorName: 'Demo Administrator' }, { schoolId, studentId: s.id, type: status, on: d('2026-10-30'), yearId, fromClassId: last.id, note, actorName: 'Demo Administrator' }] });
      }
    }
    const school = await tx.school.findUniqueOrThrow({ where: { id: schoolId } });
    if (!school.admissionPrefix && school.admissionNext === 1) await tx.school.update({ where: { id: schoolId }, data: { admissionPrefix: `${prefix}-`, admissionNext: (await tx.student.count()) + 1 } });
  }, LONG);
}
const link = (schoolId: string, membershipId: string, count: number, offset: number, relationship: string) => db.forSchool(schoolId, async (tx) => {
  if (await tx.guardianLink.count({ where: { membershipId } }) >= count) return;
  const kids = await tx.student.findMany({ orderBy: { admissionNo: 'asc' }, skip: offset, take: count });
  await tx.guardianLink.createMany({ skipDuplicates: true, data: kids.map((k) => ({ schoolId, studentId: k.id, membershipId, relationship })) });
});
const teach = (schoolId: string, membershipId: string, classIds: string[]) => db.forSchool(schoolId, (tx) =>
  tx.classTeacher.createMany({ skipDuplicates: true, data: classIds.map((classId) => ({ schoolId, classId, membershipId })) }));

const JOBS: Partial<Record<Role, [title: string, department: string]>> = {
  PROPRIETOR: ['Proprietor', 'Administration'], HEADTEACHER: ['Headteacher', 'Teaching'], ADMINISTRATOR: ['School administrator', 'Administration'], ACCOUNTS_OFFICER: ['Accounts officer', 'Accounts'], TEACHER: ['Class teacher', 'Teaching'], HR_OFFICER: ['HR officer', 'Administration'],
  STOREKEEPER: ['Storekeeper', 'Stores'], TRANSPORT_OFFICER: ['Transport officer', 'Transport'], DRIVER: ['Bus driver', 'Transport'], CATERER: ['Head cook', 'Kitchen'], TIMETABLE_OFFICER: ['Timetable officer', 'Administration'], SAFEGUARDING_LEAD: ['Safeguarding lead', 'Teaching'],
};
const ABOUT = ['I love reading aloud and school plays.', 'Twelve years in schools, and still learning every day.', 'Ask me about gardening and football.', 'I enjoy music and helping children find their voice.'];
const soon = (days: number) => d(new Date(now + days * DAY).toISOString().slice(0, 10));

/** Profiles, staff records and drawn portraits for demo people who have none yet. */
async function profiles(schoolId: string, prefix: string) {
  await db.forSchool(schoolId, async (tx) => {
    const people = await tx.membership.findMany({ where: { user: { email: { endsWith: '@demo.test' } }, status: { not: 'INVITED' } }, orderBy: { user: { email: 'asc' } }, include: { user: true, profile: true, staff: true, photo: { select: { id: true } } } });
    const departments = new Map((await tx.department.findMany()).map((x) => [x.name, x.id]));
    // People added later carry on from the highest number, so nobody gets one that is taken.
    const numbers = await tx.staffRecord.findMany({ where: { staffNo: { startsWith: `${prefix}-S` } }, select: { staffNo: true } });
    let last = Math.max(0, ...numbers.map((x) => Number(x.staffNo!.slice(prefix.length + 2)) || 0));
    for (const [i, p] of people.entries()) {
      const family = p.user.fullName.split(' ').at(-1)!;
      const female = FEMALE.has(first(p.user.fullName)) || (first(p.user.fullName) === 'Demo' && i % 2 === 0);
      if (!p.profile) await tx.personProfile.create({ data: {
        schoolId, membershipId: p.id, altPhone: i % 3 ? null : `+2332000${20_000 + i}`, address: `House ${3 + i}, ${STREETS[i % STREETS.length]}, Adenta`, ghanaPostGps: `GD-${110 + i}-${2000 + i * 37}`, dateOfBirth: d(`${1970 + (i % 25)}-0${1 + (i % 9)}-1${i % 9}`), sex: female ? 'FEMALE' : 'MALE',
        emergencyName: `${female ? 'Kwame' : 'Efua'} ${family === 'Teacher-Parent' ? 'Demo' : family}`, emergencyRelationship: ['Husband or wife', 'Brother', 'Sister'][i % 3]!, emergencyPhone: `+2332000${30_000 + i}`, about: isStaff(p.roles) ? ABOUT[i % 4]! : null,
      } });
      const job = p.roles.map((r) => JOBS[r]).find(Boolean);
      if (job && !p.staff) await tx.staffRecord.create({ data: {
        schoolId, membershipId: p.id, staffNo: `${prefix}-S${String(++last).padStart(3, '0')}`, jobTitle: job[0], departmentId: departments.get(job[1]) ?? null, startedOn: d(`20${12 + (i % 13)}-09-01`), policeCheckOn: soon(-300 - i), firstAidExpiresOn: soon(200 + i * 5),
        ...(p.roles.some((r) => r === 'TEACHER' || r === 'HEADTEACHER') ? { qualifications: 'B.Ed. Basic Education, Demo University', ntcNumber: `DEMO/${1000 + i}`, ntcExpiresOn: soon(i % 7 === 3 ? 25 : 400 + i) } : {}),
        ...(p.roles.some((r) => r === 'DRIVER' || r === 'TRANSPORT_OFFICER') ? { licenceNumber: `DEMO-DL-${100 + i}`, licenceClass: 'D', licenceExpiresOn: soon(p.roles.includes('DRIVER') ? -6 : 500) } : {}),
        ...(p.roles.includes('CATERER') ? { foodCertExpiresOn: soon(40) } : {}),
      } });
      if (!p.photo && (isStaff(p.roles) || i % 3 === 0)) await tx.personPhoto.create({ data: { schoolId, membershipId: p.id, contentType: 'image/png', bytes: new Uint8Array(portrait(i, female)) }, select: { id: true } });
    }
    const plain = await tx.student.findMany({ where: { admissionNo: { startsWith: `${prefix}-` }, photo: null }, orderBy: { admissionNo: 'asc' }, select: { id: true, admissionNo: true, sex: true } });
    // One in four stays without a picture, as in a real school.
    const drawn = plain.map((s) => ({ ...s, n: Number(s.admissionNo.split('-')[1]) })).filter((s) => s.n % 4);
    await tx.studentPhoto.createMany({ data: drawn.map((s) => ({ schoolId, studentId: s.id, contentType: 'image/png', bytes: new Uint8Array(portrait(s.n * 7, s.sex === 'FEMALE')) })) });
  }, LONG);
}

type Work = { subject: string; kind: 'LESSON' | 'HOMEWORK'; title: string; body: string; published: number | null; due?: number; max?: number; sheet?: string[] };
const EARLY: Work[] = [
  { subject: 'English', kind: 'LESSON', title: 'Sounds of the week: s, a, t', published: -16, body: 'This week we sing and trace the sounds s, a and t.\n\nAt home, look for things that start with each sound: soap, apple, table.' },
  { subject: 'Mathematics', kind: 'HOMEWORK', title: 'Count the spoons', published: -14, due: -9, body: 'Count the spoons in your kitchen together. Draw one line for each spoon.' },
  { subject: 'Creative Arts', kind: 'HOMEWORK', title: 'My family picture', published: -3, due: 6, body: 'Draw the people who live with you. Take a photo of the picture and hand it in here, or bring it to school.', sheet: ['My family picture', '', 'Name:', '', 'These are the people who live with me:'] },
  { subject: 'Science', kind: 'LESSON', title: 'Water play', published: null, body: 'Things that float and things that sink. Bring a small plastic bottle.' },
];
const PRIMARY: Work[] = [
  { subject: 'English', kind: 'LESSON', title: 'Describing words', published: -18, body: 'Adjectives tell us more about a person, a place or a thing: a tall tree, a noisy market.\n\nRead for ten minutes each evening and write down three adjectives you find.' },
  { subject: 'Mathematics', kind: 'HOMEWORK', title: 'Times tables practice', published: -15, due: -10, max: 20, body: 'Finish the worksheet. Show your working.', sheet: ['Times tables practice', '', 'Name:', '', '1)  6 x 7 =', '2)  8 x 4 =', '3)  9 x 6 =', '4)  7 x 8 ='] },
  { subject: 'Science', kind: 'HOMEWORK', title: 'Parts of a plant', published: -12, due: -5, max: 10, body: 'Draw a plant from your compound and label the root, stem, leaf and flower.' },
  { subject: 'English', kind: 'HOMEWORK', title: 'My holiday: one page', published: -3, due: 8, max: 15, body: 'Write one page about something you did this holiday. Use at least five describing words.' },
  { subject: 'History', kind: 'LESSON', title: 'Early trade in Ghana', published: null, body: 'Draft notes: gold, salt and kola routes. Add the map before publishing.' },
];
const PRAISE = ['Well done, very neat work.', 'Good effort. Check number 3 again.', 'Lovely. Keep practising at home.', null];

/** Every subject in every class, then a few weeks of lessons, homework and marks. */
async function learning(schoolId: string, specialist?: { id: string; subject: string; className: string }) {
  await db.forSchool(schoolId, async (tx) => {
    if (await tx.course.count()) return;
    const classes = await tx.schoolClass.findMany({ where: { isActive: true }, orderBy: { level: 'asc' }, include: { teachers: { include: { membership: { include: { user: true } } } }, students: { orderBy: { fullName: 'asc' }, include: { guardians: { include: { membership: { include: { user: true } } } } } } } });
    const subjects = await tx.subject.findMany({ where: { isActive: true } });
    const term = await tx.term.findFirst({ where: { isCurrent: true } });
    await tx.course.createMany({ data: classes.flatMap((c) => subjects.map((s) => ({ schoolId, classId: c.id, subjectId: s.id, teacherId: specialist?.subject === s.name && specialist.className === c.name ? specialist.id : null }))) });
    if (!term) return;
    const courses = new Map((await tx.course.findMany()).map((c) => [`${c.classId}|${c.subjectId}`, c.id]));
    for (const c of classes) for (const w of c.level < 5 && classes.length > 5 ? EARLY : PRIMARY) {
      const subject = subjects.find((s) => s.name === w.subject);
      if (!subject) continue;
      const at = (days: number) => new Date(now + days * DAY);
      const author = c.teachers[0]?.membership.user.fullName ?? 'Demo Headteacher';
      const item = await tx.learningItem.create({ data: { id: uuid7(now + (w.published ?? 0) * DAY), schoolId, courseId: courses.get(`${c.id}|${subject.id}`)!, termId: term.id, kind: w.kind, title: w.title, body: w.body, dueOn: w.due === undefined ? null : soon(w.due), maxMark: w.max ?? null, publishedAt: w.published === null ? null : at(w.published), authorName: author } });
      if (w.sheet) { const pdf = worksheet(w.sheet); await tx.learningFile.create({ data: { schoolId, itemId: item.id, name: `${w.title.replace(':', '')}.pdf`, contentType: 'application/pdf', size: pdf.length, bytes: new Uint8Array(pdf) }, select: { id: true } }); }
      if (w.published === null) continue;
      const over = w.due !== undefined && w.due < 0;
      const parents = c.students.map((s) => ({ s, g: s.guardians.find((x) => x.membership.status === 'ACTIVE') }));
      await tx.itemSeen.createMany({ skipDuplicates: true, data: parents.filter((_, i) => over || i % 3 !== 2).flatMap(({ s }) => s.guardians.filter((x) => x.membership.status === 'ACTIVE').map((x) => ({ schoolId, itemId: item.id, membershipId: x.membershipId }))) });
      if (w.kind === 'HOMEWORK') await tx.submission.createMany({ data: parents.flatMap(({ s, g }, i) => {
        const online = !!g && (over ? i % 2 === 0 : i % 4 === 1);
        const mark = over && i % 6 !== 5; // One in six is still missing.
        if (!online && !mark) return [];
        return [{ schoolId, itemId: item.id, studentId: s.id, text: online ? 'Done together at home.' : null, submittedAt: online ? at(over ? w.due! - 1 : -1) : null, submittedBy: online ? g.membership.user.fullName : null,
          ...(mark ? { mark: w.max ? Math.round(w.max * (0.55 + pick(45) / 100)) : null, feedback: PRAISE[i % 4]!, markedAt: at(w.due! + 2), markedBy: author } : {}) }];
      }) });
    }
  }, LONG);
}

type Q = { type: QuestionType; text: string; options: string[]; answers: string[]; points: number };
const choice = (text: string, answer: string, ...others: string[]): Q => ({ type: 'CHOICE', text, options: [...others.slice(0, 1), answer, ...others.slice(1)], answers: [answer], points: 1 });
const truth = (text: string, right: boolean): Q => ({ type: 'TRUE_FALSE', text, options: ['True', 'False'], answers: [right ? 'True' : 'False'], points: 1 });
const short = (text: string, ...answers: string[]): Q => ({ type: 'SHORT', text, options: [], answers, points: 2 });
const MATHS: Q[] = [choice('What is 7 x 8?', '56', '54', '64'), truth('Half of 50 is 20.', false), short('A trotro has 14 seats. How many seats do 3 trotros have?', '42', 'forty-two', '42 seats'), choice('Which is the largest?', '0.9', '0.09', '0.19')];
const COMPUTING: Q[] = [choice('Which part lets you type?', 'Keyboard', 'Monitor', 'Speaker', 'Printer'), truth('You should share your password with your best friend.', false), short('What do we call a list of steps a computer follows?', 'program', 'a program', 'algorithm', 'an algorithm'), choice('What does a mouse do?', 'Moves the pointer', 'Prints pages', 'Plays sound')];

/** Blood groups, papers on file, quizzes, activities and the student's own sign-in. Each part is added once, when there is none yet. */
async function schoolLife(schoolId: string, by: { teacher: { id: string; userId: string; name: string }; parent: { id: string; name: string }; admin: { userId: string; name: string } }) {
  await db.forSchool(schoolId, async (tx) => {
    const pupils = await tx.student.findMany({ where: { admissionNo: { startsWith: 'DEMO-' }, status: 'ACTIVE' }, orderBy: { admissionNo: 'asc' }, include: { class: true, medical: true, guardians: { include: { membership: { include: { user: true } } } } } });
    const at = (days: number) => new Date(now + days * DAY);
    const g5 = pupils.filter((s) => s.class?.name === 'Grade 5');

    // The student account: a Grade 5 child who is also the demo parent's.
    const email = STUDENT_USERNAME + PUPIL_DOMAIN;
    let me = g5.find((s) => s.accountId) ?? null;
    if (!(await tx.user.count({ where: { email } })) && g5.length) {
      me = g5.find((s) => !s.guardians.length) ?? g5[0]!;
      const user = await tx.user.create({ data: { email, fullName: me.fullName, passwordHash } });
      const { id } = await tx.membership.create({ data: { schoolId, userId: user.id, roles: ['STUDENT'], status: 'ACTIVE', acceptedAt: new Date() } });
      await tx.student.update({ where: { id: me.id }, data: { accountId: id } });
      await tx.guardianLink.createMany({ skipDuplicates: true, data: [{ schoolId, studentId: me.id, membershipId: by.parent.id, relationship: 'Mother' }] });
    }

    if (!pupils.some((s) => s.medical?.genotype && s.medical.bloodGroup)) {
      const blood = ['O+', 'O+', 'O+', 'O+', 'B+', 'B+', 'A+', 'A+', 'AB+', 'O-'], type = ['AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AS', 'AC'];
      for (const [i, s] of pupils.entries()) if (i % 6 !== 5) {
        const data = { bloodGroup: s.medical?.bloodGroup ?? blood[pick(blood.length)]!, genotype: s.medical?.genotype ?? type[pick(type.length)]! };
        await tx.studentMedical.upsert({ where: { studentId: s.id }, update: data, create: { schoolId, studentId: s.id, ...data } });
      }
      const staff = await tx.personProfile.findMany({ where: { bloodGroup: null, membership: { user: { email: { endsWith: '@demo.test' } } } }, select: { membershipId: true } });
      for (const [i, p] of staff.entries()) if (i % 4) await tx.personProfile.update({ where: { membershipId: p.membershipId }, data: { bloodGroup: blood[pick(blood.length)]!, medicalNote: i % 11 === 1 ? 'Allergic to penicillin' : null } });
    }

    if (!(await tx.document.count())) {
      const paper = (lines: string[]) => { const pdf = worksheet(['DEMO DOCUMENT, NOT REAL', '', ...lines]); return { contentType: 'application/pdf', size: pdf.length, bytes: new Uint8Array(pdf) }; };
      const office = { schoolId, uploadedById: by.admin.userId, uploadedBy: by.admin.name };
      await tx.document.createMany({ data: pupils.flatMap((s, i) => [
        ...(i % 7 === 3 ? [] : [{ ...office, studentId: s.id, type: 'BIRTH_CERTIFICATE', name: 'birth-certificate.pdf', ...paper(['Birth certificate', s.fullName]) }]),
        ...(i % 5 === 2 ? [] : [{ ...office, studentId: s.id, type: 'IMMUNISATION_CARD', name: 'immunisation-card.pdf', shared: s.id === me?.id, ...paper(['Immunisation card', s.fullName]) }]),
        ...(i % 9 === 0 ? [{ ...office, studentId: s.id, type: 'PREVIOUS_REPORT', name: 'last-report.pdf', shared: true, ...paper(['Report from previous school', s.fullName]) }] : []),
      ]) });
      const staff = await tx.membership.findMany({ where: { staff: { isNot: null }, user: { email: { endsWith: '@demo.test' } } }, orderBy: { user: { email: 'asc' } }, include: { user: true } });
      await tx.document.createMany({ data: staff.flatMap((p, i) => [
        { ...office, membershipId: p.id, type: 'CV', name: 'cv.pdf', ...paper(['CV', p.user.fullName]) },
        { ...office, membershipId: p.id, type: 'ID_CARD', name: 'id-card.pdf', expiresOn: soon(i % 8 === 2 ? 30 : 900 + i), ...paper(['ID card', p.user.fullName]) },
        ...(p.roles.includes('TEACHER') ? [{ ...office, membershipId: p.id, type: 'QUALIFICATION', name: 'degree.pdf', title: 'B.Ed. Basic Education', ...paper(['Degree', p.user.fullName]) }] : []),
      ]) });
    }

    const term = await tx.term.findFirst({ where: { isCurrent: true } });
    if (term && !(await tx.learningItem.count({ where: { kind: 'QUIZ' } }))) {
      const courses = await tx.course.findMany({ where: { class: { level: { gte: 5 } }, subject: { name: { in: ['Mathematics', 'Computing'] } } }, include: { class: true, subject: true } });
      const quiz = async (c: (typeof courses)[number], title: string, body: string, qs: Q[], published: number, due: number) => {
        const maxMark = qs.reduce((n, q) => n + q.points, 0);
        const item = await tx.learningItem.create({ data: { id: uuid7(now + published * DAY), schoolId, courseId: c.id, termId: term.id, kind: 'QUIZ', title, body, dueOn: soon(due), maxMark, publishedAt: at(published), authorName: c.subject.name === 'Computing' ? by.teacher.name : 'Demo Headteacher', questions: { create: qs.map((q, position) => ({ ...q, position })) } }, include: { questions: { orderBy: { position: 'asc' } } } });
        const takers = pupils.filter((s, i) => s.classId === c.classId && (due < 0 ? i % 6 !== 4 : i % 5 === 1 && s.id !== me?.id));
        await tx.submission.createMany({ data: takers.map((s) => {
          const answers = Object.fromEntries(item.questions.map((q) => [q.id, pick(10) < 7 ? q.answers[0]! : q.type === 'SHORT' ? 'not sure' : q.options.find((o) => o !== q.answers[0])!]));
          const g = s.guardians.find((x) => x.membership.status === 'ACTIVE');
          const when = at(due < 0 ? due - 1 : -1);
          return { schoolId, itemId: item.id, studentId: s.id, answers, submittedAt: when, submittedBy: g?.membership.user.fullName ?? s.fullName, mark: item.questions.reduce((n, q) => n + (isRight(q, answers[q.id]) ? q.points : 0), 0), markedAt: when, markedBy: 'Marked automatically' };
        }) });
      };
      for (const c of courses.filter((x) => x.subject.name === 'Mathematics')) await quiz(c, 'Quick maths check', 'Ten minutes, on your own.', MATHS, -11, -4);
      const computing = courses.find((x) => x.subject.name === 'Computing' && x.class.name === 'Grade 5');
      if (computing) await quiz(computing, 'Computers: what is what?', 'Read each question twice. You have one try.', COMPUTING, -2, 12);
    }

    if (!(await tx.activity.count())) {
      const classes = await tx.schoolClass.findMany({ orderBy: { level: 'asc' } });
      const from = (level: number) => classes.filter((c) => c.level >= level && c.level <= 10).map((c) => c.id);
      type New = Omit<Prisma.ActivityUncheckedCreateInput, 'schoolId' | 'createdById' | 'classes'>;
      const add = async (a: New, classIds: string[], answers: (i: number) => 'YES' | 'NO' | 'ASKED' | null) => {
        const { id } = await tx.activity.create({ data: { ...a, schoolId, createdById: by.admin.userId, classes: { create: classIds.map((classId) => ({ classId })) } } });
        const asked = pupils.filter((s) => !classIds.length || (s.classId && classIds.includes(s.classId)));
        await tx.activityReply.createMany({ data: asked.flatMap((s, i) => {
          const g = s.guardians.find((x) => x.membership.status === 'ACTIVE');
          const status = s.guardians.some((x) => x.membershipId === by.parent.id) || s.id === me?.id ? null : answers(i);
          return status ? [{ schoolId, activityId: id, studentId: s.id, status, by: g?.membership.user.fullName ?? by.admin.name, onPaper: !g, at: at(-1 - pick(4)) }] : [];
        }) });
        return id;
      };
      const chess = await add({ kind: 'CLUB', name: 'Chess Club', details: 'Beginners are welcome. Boards are at school.', place: 'Library', timetable: 'Tuesdays, 3 to 4 pm', leaderId: by.teacher.id, capacity: 24 }, from(7), (i) => (i % 4 === 0 ? 'YES' : null));
      const football = await add({ kind: 'SPORT', name: 'Football team', details: 'Boys and girls. Bring boots or trainers, and a water bottle.', place: 'School field', timetable: 'Mondays and Thursdays, 3 to 4:30 pm', capacity: 22 }, from(8), (i) => (i % 3 === 0 ? 'YES' : i % 11 === 0 ? 'NO' : null));
      await add({ kind: 'CLUB', name: 'School choir', details: 'We sing at assembly and at the end-of-year show.', place: 'Hall', timetable: 'Wednesdays, 2:30 to 3:15 pm' }, [], (i) => (i % 9 === 0 ? 'YES' : null));
      const trip = await add({ kind: 'TRIP', name: 'Trip to Aburi Botanical Gardens', details: 'We leave by school bus at 7:30 am and are back by 3 pm. Two teachers and a first-aider go along.\n\nPlease pack lunch, water and a hat.', place: 'Aburi', startsOn: soon(50), replyBy: soon(25), askAll: true }, from(8), (i) => (i % 5 < 3 ? 'YES' : i % 5 === 3 ? 'NO' : null));
      await add({ kind: 'PERMISSION', name: 'Photos on the school website', details: 'May we use photos of your child in class and at events on the school website this school year? Names are never shown.', replyBy: soon(30), askAll: true }, [], (i) => (i % 3 === 0 ? 'YES' : i % 8 === 1 ? 'NO' : null));
      await add({ kind: 'EVENT', name: 'Carol service', details: 'Thank you to every family who came.', place: 'Hall', startsOn: soon(-12), closedAt: at(-11) }, [], (i) => (i % 4 === 0 ? 'YES' : null));
      if (me) {
        await tx.activityReply.createMany({ data: [{ schoolId, activityId: football, studentId: me.id, status: 'YES', by: by.parent.name, at: at(-3) }, { schoolId, activityId: chess, studentId: me.id, status: 'ASKED', by: me.fullName, at: at(-1) }] });
        const [family] = await familiesOf(tx, { id: me.id });
        const quiz = await tx.learningItem.findFirst({ where: { kind: 'QUIZ', course: { classId: me.classId! }, dueOn: { gte: new Date(now) } } });
        await notify(tx, schoolId, [family!.self], { title: 'You have a place: Football team', link: `/activities/${football}` });
        await notify(tx, schoolId, [by.parent.id], { title: 'Please answer: Trip to Aburi Botanical Gardens', link: `/activities/${trip}` });
        await notify(tx, schoolId, [by.parent.id], { title: `${me.fullName} would like to join Chess Club. Please answer`, link: `/activities/${chess}` });
        if (quiz) await notify(tx, schoolId, [family!.self, by.parent.id], { title: `Quiz in Computing: ${quiz.title}`, link: `/learning/items/${quiz.id}` });
      }
    }
  }, LONG);
}

/** One term of daily school work: registers, staff times, marks and report cards, and the timetable. Each part is added once, when there is none yet. */
async function dailyWork(schoolId: string, by: { teacher: { id: string }; parent: { id: string; userId: string; name: string }; head: string }) {
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  const timeOn = (day: string, hour: number, minute = 0) => new Date(d(day).getTime() + (hour * 60 + minute) * 60_000);
  const free = [
    { name: 'Kwame Nkrumah Memorial Day', startsOn: '2026-09-21', endsOn: '2026-09-21' }, { name: 'Mid-term break', startsOn: '2026-10-22', endsOn: '2026-10-23' },
    { name: 'Farmers’ Day', startsOn: '2026-12-04', endsOn: '2026-12-04' },
  ];
  const last = '2026-12-17';
  const days: string[] = [];
  for (let t = d('2026-09-07').getTime(); t <= d(last).getTime(); t += DAY) {
    const day = iso(new Date(t));
    if (![0, 6].includes(new Date(t).getUTCDay()) && !free.some((f) => f.startsOn <= day && day <= f.endsOn)) days.push(day);
  }

  // ---- Attendance ----
  await db.forSchool(schoolId, async (tx) => {
    const term = await tx.term.findFirst({ where: { name: 'Term 1', startsOn: d('2026-09-07'), year: { isCurrent: true } } });
    if (!term || (await tx.register.count())) return;
    await tx.attendanceRules.createMany({ skipDuplicates: true, data: { schoolId } });
    if (!(await tx.closure.count())) await tx.closure.createMany({ data: [...free.map((f) => ({ schoolId, name: f.name, startsOn: d(f.startsOn), endsOn: d(f.endsOn) })), { schoolId, name: 'Independence Day', startsOn: d('2027-03-06'), endsOn: d('2027-03-08') }] });
    const classes = await tx.schoolClass.findMany({ where: { isActive: true }, orderBy: { level: 'asc' }, include: { teachers: { include: { membership: { include: { user: true } } } }, students: { where: { status: 'ACTIVE' }, orderBy: { admissionNo: 'asc' } } } });
    const mine = await tx.guardianLink.findFirst({ where: { membershipId: by.parent.id, student: { status: 'ACTIVE', classId: { not: null } } }, orderBy: { studentId: 'asc' } });
    const ill = { startsOn: '2026-11-17', endsOn: '2026-11-19' };
    const registers: Prisma.RegisterCreateManyInput[] = [], marks: Prisma.RegisterMarkCreateManyInput[] = [];
    let n = 0;
    for (const c of classes) {
      const oftenAway = new Set(c.students.filter(() => n++ % 13 === 4).map((s) => s.id));
      const sentBy = c.teachers[0]?.membership.user.fullName ?? by.head;
      for (const day of days) {
        // The demo teacher still has one register to send.
        if (day === last && c.teachers.some((t) => t.membershipId === by.teacher.id) && c.level === 0) continue;
        const sentAt = timeOn(day, 8, 5 + pick(50)), id = uuid7(sentAt.getTime());
        registers.push({ id, schoolId, classId: c.id, termId: term.id, date: d(day), sentAt, sentBy });
        for (const s of c.students) {
          const x = pick(1000), often = oftenAway.has(s.id);
          const home = s.id === mine?.studentId && ill.startsOn <= day && day <= ill.endsOn;
          const code = home ? 'I' : x < (often ? 90 : 12) ? 'A' : x < (often ? 160 : 28) ? 'I' : x < (often ? 175 : 34) ? 'E' : x < (often ? 260 : 75) ? 'L' : 'P';
          marks.push({ schoolId, registerId: id, studentId: s.id, code, note: code === 'E' ? 'Family event' : null });
        }
      }
    }
    await tx.register.createMany({ data: registers });
    for (let i = 0; i < marks.length; i += 4000) await tx.registerMark.createMany({ data: marks.slice(i, i + 4000) });
    if (mine) await tx.absenceNote.create({ data: { schoolId, studentId: mine.studentId, startsOn: d(ill.startsOn), endsOn: d(ill.endsOn), ill: true, reason: 'A fever. The doctor says to rest for three days.', createdById: by.parent.userId, createdBy: by.parent.name, createdAt: timeOn(ill.startsOn, 6, 40) } });

    const staff = (await tx.membership.findMany({ where: { status: 'ACTIVE' }, orderBy: { id: 'asc' } })).filter((m) => isStaff(m.roles));
    await tx.staffDay.createMany({ skipDuplicates: true, data: days.slice(-15).flatMap((day) => staff.flatMap((m): Prisma.StaffDayCreateManyInput[] => {
      const x = pick(100), clock = (from: number, spread: number) => { const t = from + pick(spread); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
      if (x < 2) return [];
      if (x < 6) return [{ schoolId, membershipId: m.id, date: d(day), away: x < 4 ? 'SICK' as const : 'LEAVE' as const, byHand: 'Demo HR Officer' }];
      return [{ schoolId, membershipId: m.id, date: d(day), inAt: clock(x > 88 ? 452 : 415, x > 88 ? 25 : 33), outAt: x < 10 ? null : clock(900, 90) }];
    })) });
  }, LONG);

  // ---- Marks and report cards ----
  await db.forSchool(schoolId, async (tx) => {
    const term = await tx.term.findFirst({ where: { isCurrent: true }, include: { year: true } });
    if (!term || (await tx.result.count())) return;
    await tx.gradingRules.createMany({ skipDuplicates: true, data: { schoolId, classWeight: DEFAULT_GRADING.classWeight, showPosition: DEFAULT_GRADING.showPosition, showAverage: DEFAULT_GRADING.showAverage, bands: DEFAULT_GRADING.bands, ratings: DEFAULT_GRADING.ratings } });
    await tx.bankComment.createMany({ skipDuplicates: true, data: Object.entries(BANK).flatMap(([kind, list]) => list.map((text) => ({ schoolId, kind, text }))) });
    await tx.subject.updateMany({ where: { name: { in: ['Creative Arts', 'Physical Education'] } }, data: { gradeType: 'RATING' } });
    const classes = await tx.schoolClass.findMany({ where: { isActive: true, courses: { some: {} } }, orderBy: { level: 'asc' }, include: {
      courses: { include: { subject: true, teacher: { include: { user: true } } }, orderBy: { subject: { name: 'asc' } } }, teachers: { include: { membership: { include: { user: true } } } }, students: { where: { status: 'ACTIVE' }, orderBy: { admissionNo: 'asc' } } } });
    for (const c of classes) {
      // The first class is being marked, the second waits for the Headteacher, one came back, one is still marking. The rest are with the families.
      const stage = c.level === 0 ? 'open' : c.level === 1 || c.level === 6 ? 'sent' : c.level === 2 ? 'back' : c.level === 10 ? 'open' : 'out';
      const teacher = c.teachers[0]?.membership.user.fullName ?? by.head;
      const level = new Map(c.students.map((s) => [s.id, 52 + pick(40)]));
      const score = (id: string, spread: number) => Math.max(18, Math.min(100, level.get(id)! + pick(spread) - Math.floor(spread / 2)));
      for (const [i, k] of c.courses.entries()) {
        if (stage === 'open' && i > 4) continue;
        const who = k.teacher?.user.fullName ?? teacher, half = stage === 'open' && i > 2;
        await tx.result.createMany({ data: c.students.filter((_, j) => !half || j % 3 !== 2).map((s) => ({
          schoolId, termId: term.id, courseId: k.id, studentId: s.id, updatedBy: who,
          ...(k.subject.gradeType === 'RATING' ? { rating: DEFAULT_GRADING.ratings[level.get(s.id)! > 80 ? 0 : level.get(s.id)! > 62 ? 1 : 2]! } : { classScore: score(s.id, 16), examScore: half ? null : score(s.id, 24) }),
          comment: pick(4) === 0 ? PRAISE[pick(4)]! : null,
        })) });
        if (stage !== 'open' || i < 2) await tx.resultSheet.create({ data: { schoolId, termId: term.id, courseId: k.id, handedInAt: timeOn('2026-12-15', 9 + i % 6, 12), handedInBy: who } });
      }
      if (stage === 'open') continue;
      const text = (kind: keyof typeof BANK, good: number) => BANK[kind][good > 78 ? 0 : good > 62 ? 1 : 2]!;
      await tx.reportCard.createMany({ data: c.students.map((s) => { const g = level.get(s.id)!; return {
        schoolId, termId: term.id, classId: c.id, studentId: s.id, conduct: text('conduct', g), attitude: text('attitude', g), interest: text('interest', 40 + pick(50)), teacherRemark: text('teacherRemark', g), headRemark: stage === 'out' ? text('headRemark', g) : null }; }) });
      const at = timeOn('2026-12-16', 15, 20);
      await tx.classReport.create({ data: { schoolId, termId: term.id, classId: c.id, ...(stage === 'back' ? { sentBack: 'Please check the History marks, two look swapped.' } : { submittedAt: at, submittedBy: teacher }), ...(stage === 'out' ? { publishedAt: timeOn(last, 10), publishedBy: by.head } : {}) } });
      if (stage !== 'out') continue;
      const ids = new Map<string, string>();
      for (const { studentId, card } of await makeCards(tx, term, c.id, by.head)) {
        const row = await tx.reportCard.update({ where: { termId_studentId: { termId: term.id, studentId } }, data: { issued: { ...card, approvedOn: last }, issuedAt: timeOn(last, 10) }, select: { id: true } });
        ids.set(studentId, row.id);
      }
      for (const f of await familiesOf(tx, { id: { in: [...ids.keys()] } })) await notify(tx, schoolId, everyone([f]), { title: `${f.fullName}’s report card for ${term.name} is ready`, link: `/results/cards/${ids.get(f.id)}` });
    }
  }, LONG);

  // ---- Timetable ----
  await db.forSchool(schoolId, async (tx) => {
    if ((await tx.period.count()) || (await tx.lesson.count())) return;
    await tx.period.createMany({ data: DEFAULT_PERIODS.map((p) => ({ ...p, schoolId })) });
    const periods = await tx.period.findMany({ where: { isBreak: false }, orderBy: { startsAt: 'asc' } });
    const classes = await tx.schoolClass.findMany({ where: { isActive: true, courses: { some: {} } }, orderBy: { level: 'asc' }, include: { courses: { include: { subject: true } } } });
    const WEEK = ['Mathematics', 'English', 'Science', 'Creative Arts', 'French', 'History', 'English', 'Mathematics', 'Ghanaian Language', 'Computing', 'Science', 'Library', 'Mathematics', 'English', 'Religious and Moral Education', 'Physical Education', 'Physical Education', 'French',
      'English', 'Mathematics', 'History', 'Ghanaian Language', 'Science', 'Computing', 'Mathematics', 'English', 'Creative Arts', 'Creative Arts', 'Clubs', 'Clubs'];
    await tx.lesson.createMany({ data: classes.flatMap((c) => [1, 2, 3, 4, 5].flatMap((weekday) => periods.map((p, i) => {
      const name = WEEK[(weekday - 1) * 6 + ((i + (weekday === 5 ? 0 : c.level)) % 6)]!, course = c.courses.find((k) => k.subject.name === name);
      return { schoolId, classId: c.id, weekday, periodId: p.id, courseId: course?.id ?? null, label: course ? null : name, room: name === 'Computing' ? 'Computer room' : name === 'Physical Education' ? 'Field' : null,
        curriculum: c.level > 4 && ['Mathematics', 'English', 'Science'].includes(name) ? (weekday % 2 ? 'OIC' as const : 'GES' as const) : null };
    }))) });
    await tx.schoolClass.updateMany({ where: { id: { in: classes.filter((c) => c.level !== 10).map((c) => c.id) } }, data: { timetableLive: true } }); // Grade 6 is still being planned.
    const term = await tx.term.findFirst({ where: { isCurrent: true } });
    if (!term || (await tx.exam.count())) return;
    const EXAMS = ['English', 'Mathematics', 'Science', 'Ghanaian Language', 'French', 'Computing', 'Religious and Moral Education', 'History'];
    await tx.exam.createMany({ data: classes.filter((c) => c.level > 4).flatMap((c) => EXAMS.flatMap((name, i) => {
      const course = c.courses.find((k) => k.subject.name === name);
      return course ? [{ schoolId, termId: term.id, courseId: course.id, date: d(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'][Math.floor(i / 2)]!), startsAt: i % 2 ? '11:00' : '08:30', endsAt: i % 2 ? '12:00' : '10:00', room: null }] : [];
    })) });
    await tx.term.update({ where: { id: term.id }, data: { examsLive: true } });
  }, LONG);
}
/** Example amounts only. Two terms of fees, so statements show a balance carried over. */
async function fees(schoolId: string) {
  await db.forSchool(schoolId, async (tx) => {
    const term = await tx.term.findFirst({ where: { name: 'Term 1', year: { isCurrent: true } } });
    if (!term || (await tx.feeEntry.count())) return;
    const students = await tx.student.findMany({ where: { status: 'ACTIVE' }, orderBy: { admissionNo: 'asc' }, include: { class: true } });
    const rows: Prisma.FeeEntryCreateManyInput[] = [];
    const pays: (Prisma.FeeEntryCreateManyInput & { day: string })[] = [];
    for (const [i, s] of students.entries()) {
      const base = { schoolId, studentId: s.id, termId: term.id, recordedBy: 'Demo Accounts Officer' }, tuition = (s.class?.level ?? 5) < 5 ? 180_000 : 200_000;
      if (i % 5 === 0) rows.push({ ...base, kind: 'PREVIOUS', label: 'Owed from 2025/26', amount: 50_000, on: d('2026-09-07') });
      rows.push({ ...base, kind: 'FEES', label: 'Term 1 fees', amount: tuition, on: d('2026-09-07') }, { ...base, kind: 'EXTRA', label: 'Books and materials', amount: 10_000, on: d('2026-09-07') });
      if (i % 11 === 3) rows.push({ ...base, kind: 'DISCOUNT', label: 'Brother or sister here', amount: 20_000, on: d('2026-09-08'), recordedBy: 'Demo Proprietor' });
      if (i % 13 === 5) rows.push({ ...base, kind: 'PENALTY', label: 'Late payment', amount: 5_000, on: d('2026-11-02') });
      const pay = (amount: number, day: string) => { const method = (['MOMO', 'MOMO', 'BANK', 'CASH'] as const)[pick(4)]!; pays.push({ ...base, day, kind: 'PAYMENT', label: 'Payment', amount, on: d(day), method, reference: method === 'CASH' ? null : `DEMO${100_000 + pick(899_999)}`, payer: null }); };
      if (i % 6 !== 4) pay(i % 3 === 0 ? 100_000 : tuition, `2026-09-${10 + pick(18)}`);
      if (i % 3 === 0) pay(50_000, `2026-10-${12 + pick(16)}`);
    }
    const paid = pays.sort((a, b) => a.day.localeCompare(b.day)).map(({ day: _, ...p }, i) => ({ ...p, receiptNo: i + 1 }));
    await tx.feeEntry.createMany({ data: [...rows, ...paid] });
  }, LONG);
}
/** Next term's prices, ready to bill, with the discounts and due days. All amounts are examples, not Highcrest's own. */
async function feeSetup(schoolId: string) {
  await db.forSchool(schoolId, async (tx) => {
    if (await tx.classFee.count()) return;
    const by = 'Demo Administrator', [one, two] = await Promise.all(['Term 1', 'Term 2'].map((name) => tx.term.findFirst({ where: { name, year: { isCurrent: true } } })));
    if (one && !one.feesDueOn) await tx.term.update({ where: { id: one.id }, data: { feesDueOn: d('2026-09-21') } });
    if (two) {
      if (!two.feesDueOn) await tx.term.update({ where: { id: two.id }, data: { feesDueOn: d('2027-01-22') } });
      for (const c of await tx.schoolClass.findMany({ where: { isActive: true } })) await tx.classFee.createMany({ data: ([['FEES', 'Term 2 fees', c.level < 5 ? 180_000 : 200_000], ['EXTRA', 'Books and materials', 10_000]] as const).map(([kind, label, amount], position) => ({ schoolId, termId: two.id, classId: c.id, kind, label, amount, position, setBy: by })) });
    }
    if (!(await tx.discountRule.count())) {
      const base = { schoolId, setBy: 'Demo Proprietor' };
      await tx.discountRule.createMany({ data: [{ ...base, name: 'Brothers and sisters', kind: 'SIBLING', fromChild: 2, percent: 10 }, { ...base, name: 'Child of staff', kind: 'STAFF', percent: 50 }] });
      const help = await tx.discountRule.create({ data: { ...base, name: 'Scholarship', kind: 'CHOSEN', percent: 100 } }), s = await tx.student.findFirst({ where: { status: 'ACTIVE', classId: { not: null } }, orderBy: { admissionNo: 'asc' }, skip: 7 });
      if (s) await tx.discountStudent.create({ data: { schoolId, discountId: help.id, studentId: s.id, note: 'Example: approved by the Proprietor', givenBy: 'Demo Proprietor' } });
    }
    await tx.feeSettings.createMany({ skipDuplicates: true, data: [{ schoolId, setBy: by, setAt: new Date(), payHow: 'Example only, do not pay:\nMobile money 020 000 0000 (Demo School)\nWrite the admission number as the reference.' }] });
  }, LONG);
}
const BANK = {
  conduct: ['Polite, honest and kind to others', 'Behaves well in class', 'Is learning to listen to others'],
  attitude: ['Works hard without being asked', 'Tries hard and asks for help', 'Needs a reminder to start work'],
  interest: ['Reading and telling stories', 'Football and outdoor games', 'Drawing, music and dance'],
  teacherRemark: ['An excellent term. Keep it up.', 'A good term with steady progress.', 'Has improved. Please read together every evening.'],
  headRemark: ['We are proud of you.', 'Good work. Aim even higher next term.', 'More effort is needed next term. We are here to help.'],
};

/** The school year before this one, so that progress and transcripts have something to show. Marks are made up around how each child does now. */
async function lastYear(schoolId: string, head: string) {
  await db.forSchool(schoolId, async (tx) => {
    const name = '2025/26';
    const { id: yearId } = await tx.academicYear.upsert({ where: { schoolId_name: { schoolId, name } }, update: {}, create: { schoolId, name, startsOn: d('2025-09-01'), endsOn: d('2026-07-31') } });
    if (await tx.term.count({ where: { yearId } })) return;
    await tx.term.createMany({ data: [
      { schoolId, yearId, name: 'Term 1', startsOn: d('2025-09-08'), endsOn: d('2025-12-18') }, { schoolId, yearId, name: 'Term 2', startsOn: d('2026-01-12'), endsOn: d('2026-04-09') }, { schoolId, yearId, name: 'Term 3', startsOn: d('2026-04-28'), endsOn: d('2026-07-24') }] });
    const terms = await tx.term.findMany({ where: { yearId }, orderBy: { startsOn: 'asc' }, include: { year: { select: { id: true, name: true, isCurrent: true } } } });
    const now = await tx.academicYear.findFirst({ where: { isCurrent: true } });
    const classes = await tx.schoolClass.findMany({ where: { isActive: true, courses: { some: {} } }, orderBy: { level: 'asc' }, include: { courses: { include: { subject: true } }, teachers: { include: { membership: { include: { user: true } } } } } });
    const pupils = await tx.student.findMany({ where: { status: 'ACTIVE', admissionNo: { startsWith: 'DEMO-' }, classId: { not: null } }, orderBy: { admissionNo: 'asc' }, include: { events: true, reportCards: { where: { issuedAt: { not: null } } } } });
    for (const [i, c] of classes.entries()) {
      const next = classes[i + 1];
      if (!next) break;
      // They were one class lower. Each fifth child is new this year, and so is anyone whose record a person has worked on.
      const group = pupils.filter((s) => s.classId === next.id && Number(s.admissionNo.split('-')[1]) % 5 && s.events.every((e) => e.actorName === 'Demo Administrator') && s.admittedOn?.getTime() === s.events.find((e) => e.type === 'ADMITTED')?.on.getTime());
      if (!group.length) continue;
      const ids = group.map((s) => s.id);
      await tx.student.updateMany({ where: { id: { in: ids } }, data: { admittedOn: d('2025-09-08') } });
      // The history of a student cannot be rewritten, only added to, and that goes for demo data as well.
      await tx.studentEvent.createMany({ data: group.filter((s) => s.events.length === 1).map(({ id: studentId }) => ({ schoolId, studentId, type: 'PROMOTED' as const, on: d('2026-09-07'), yearId: now?.id ?? null, fromClassId: c.id, toClassId: next.id, actorName: 'Demo Administrator' })) });
      const teacher = c.teachers[0]?.membership.user.fullName ?? head;
      const level = new Map(group.map((s) => [s.id, Math.round((s.reportCards[0]?.issued as { average?: number } | undefined)?.average ?? 52 + pick(38))]));
      const lean = new Map(group.flatMap((s) => c.courses.map((k) => [`${s.id}${k.id}`, pick(19) - 9] as const)));
      for (const [t, term] of terms.entries()) {
        const score = (s: string, k: string) => Math.max(20, Math.min(99, level.get(s)! + lean.get(`${s}${k}`)! - (3 - t) * 2 + pick(9) - 4));
        for (const k of c.courses) await tx.result.createMany({ data: ids.map((studentId) => ({ schoolId, termId: term.id, courseId: k.id, studentId, updatedBy: teacher,
          ...(k.subject.gradeType === 'RATING' ? { rating: DEFAULT_GRADING.ratings[level.get(studentId)! > 78 ? 0 : level.get(studentId)! > 60 ? 1 : 2]! } : { classScore: score(studentId, k.id), examScore: score(studentId, k.id) }) })) });
        const end = term.endsOn.toISOString().slice(0, 10), at = new Date(term.endsOn.getTime() + 10 * 3_600_000);
        await tx.resultSheet.createMany({ data: c.courses.map((k) => ({ schoolId, termId: term.id, courseId: k.id, handedInAt: at, handedInBy: teacher })) });
        const words = (kind: keyof typeof BANK, s: string) => { const g = level.get(s)!; return BANK[kind][g > 78 ? 0 : g > 62 ? 1 : 2]!; };
        await tx.reportCard.createMany({ data: ids.map((s) => ({ schoolId, termId: term.id, classId: c.id, studentId: s, conduct: words('conduct', s), attitude: words('attitude', s), interest: BANK.interest[pick(3)]!, teacherRemark: words('teacherRemark', s), headRemark: words('headRemark', s) })) });
        await tx.classReport.create({ data: { schoolId, termId: term.id, classId: c.id, submittedAt: at, submittedBy: teacher, publishedAt: at, publishedBy: head } });
        for (const { studentId, card } of await makeCards(tx, term, c.id, head)) await tx.reportCard.update({ where: { termId_studentId: { termId: term.id, studentId } }, data: { issued: { ...card, attendance: { here: 57 + pick(5), marked: 62 }, approvedOn: end }, issuedAt: at, seenAt: new Date(at.getTime() + DAY) }, select: { id: true } });
      }
    }
    // Two families in three have opened the latest card. The demo parent has not.
    const latest = await tx.reportCard.findMany({ where: { issuedAt: { not: null }, seenAt: null, student: { guardians: { some: {} } } }, orderBy: { studentId: 'asc' }, include: { student: { include: { guardians: { include: { membership: { include: { user: true } } } } } } } });
    await tx.reportCard.updateMany({ where: { id: { in: latest.filter((r, i) => i % 3 && !r.student.guardians.some((g) => g.membership.user.email === 'parent@demo.test')).map((r) => r.id) } }, data: { seenAt: new Date('2026-12-18T17:10:00Z') } });
  }, LONG);
}

const ROUTES = [
  { name: 'Madina and Adenta', bus: { name: 'Bus 1', registration: 'DEMO 101-26', seats: 30, roadworthyTo: 210, insuredTo: 24, nextServiceOn: 40 }, stops: [['Madina Zongo Junction', '06:25', '16:05'], ['Atomic Junction', '06:40', '15:50'], ['Frafraha', '06:55', '15:35'], ['Adenta Barrier', '07:10', '15:20']] },
  { name: 'Lakeside and Ashiyie', bus: { name: 'Bus 2', registration: 'DEMO 202-26', seats: 22, roadworthyTo: 95, insuredTo: 300, nextServiceOn: 12 }, stops: [['Ashiyie Market', '06:35', '15:55'], ['Lakeside Gate', '06:50', '15:40'], ['Ritz Junction', '07:05', '15:25']] },
] as const;
/** Two example routes with a week of finished trips. None of these stops, times or number plates are the school's own. */
async function transport(schoolId: string, by: { driver: { id: string; name: string }; other: { id: string; name: string }; parent: string }) {
  await db.forSchool(schoolId, async (tx) => {
    if ((await tx.vehicle.count()) || (await tx.busRoute.count())) return;
    const pupils = await tx.student.findMany({ where: { status: 'ACTIVE', admissionNo: { startsWith: 'DEMO-' }, classId: { not: null } }, orderBy: { admissionNo: 'asc' }, include: { guardians: true, contacts: { where: { mayCollect: true }, include: { contact: true } } } });
    const own = pupils.filter((s) => s.guardians.some((g) => g.membershipId === by.parent)), rest = pupils.filter((s) => !own.includes(s));
    for (const [r, plan] of ROUTES.entries()) {
      const { roadworthyTo, insuredTo, nextServiceOn, ...bus } = plan.bus, driver = r ? by.other : by.driver;
      const vehicle = await tx.vehicle.create({ data: { ...bus, schoolId, roadworthyTo: soon(roadworthyTo), insuredTo: soon(insuredTo), nextServiceOn: soon(nextServiceOn) } });
      const route = await tx.busRoute.create({ data: { schoolId, name: plan.name, vehicleId: vehicle.id, driverId: driver.id, escortId: r ? null : by.other.id } });
      await tx.busStop.createMany({ data: plan.stops.map(([name, morningAt, afternoonAt], position) => ({ schoolId, routeId: route.id, name, position, morningAt, afternoonAt })) });
      const stops = await tx.busStop.findMany({ where: { routeId: route.id }, orderBy: { position: 'asc' } });
      // The demo parent's children share a stop, except the eldest, who gets off elsewhere.
      const riders = (r ? rest.slice(60, 73) : [...own, ...rest.slice(8, 23)]).map((s, i) => ({ s, stop: stops[!r && i < own.length ? 2 : i % stops.length]!, morning: i % 9 !== 7, afternoon: i % 9 !== 8 }));
      await tx.busRider.createMany({ data: riders.map((x) => ({ schoolId, studentId: x.s.id, routeId: route.id, stopId: x.stop.id, morning: x.morning, afternoon: x.afternoon })) });
      for (const date of ['2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']) for (const run of ['MORNING', 'AFTERNOON'] as const) {
        const am = run === 'MORNING', when = (clock: string, late = 0) => new Date(Date.parse(`${date}T${clock}:00Z`) + late * 60_000), late = pick(8);
        const trip = await tx.busTrip.create({ data: { id: uuid7(when(am ? '06:15' : '15:05').getTime()), schoolId, routeId: route.id, date: d(date), run, startedAt: when(am ? '06:15' : '15:05'), startedBy: driver.name, closedAt: when(am ? '07:32' : '16:20'), closedBy: driver.name, ...(date === '2026-12-15' && am && !r ? { delayMinutes: 15, delayWhy: 'Traffic at Atomic Junction', delayAt: when('06:35') } : {}) } });
        await tx.busRide.createMany({ data: riders.filter((x) => (am ? x.morning : x.afternoon)).map(({ s, stop }) => {
          const dueAt = am ? stop.morningAt! : stop.afternoonAt!, missed = !own.includes(s) && pick(14) === 0, c = s.contacts[0];
          return { schoolId, tripId: trip.id, studentId: s.id, stop: stop.name, position: stop.position, dueAt, by: driver.name, status: missed ? 'MISSED' as const : 'DELIVERED' as const, aboardAt: missed ? null : when(am ? dueAt : '15:08', am ? late : 0), doneAt: missed ? when(am ? dueAt : '15:10', 2) : am ? when('07:25', late) : when(dueAt, late), handedTo: missed || am ? null : c ? `${c.contact.fullName}, ${c.relationship.toLowerCase()}` : 'The school office, by phone' };
        }) });
      }
    }
  }, LONG);
}

/** Requests from families, a letter with an activity, and one change in a timetable. Each once, when there is none yet. */
async function familyLife(schoolId: string, by: { parent: { id: string; userId: string; name: string }; admin: string }) {
  await db.forSchool(schoolId, async (tx) => {
    const at = (days: number) => new Date(now + days * DAY), pdf = (lines: string[]) => { const x = worksheet(['DEMO DOCUMENT, NOT REAL', '', ...lines]); return { contentType: 'application/pdf', size: x.length, bytes: new Uint8Array(x) }; };
    if (!(await tx.familyRequest.count())) {
      const own = await tx.student.findMany({ where: { status: 'ACTIVE', guardians: { some: { membershipId: by.parent.id } } }, orderBy: { admissionNo: 'asc' } });
      const me = { schoolId, sentById: by.parent.userId, sentBy: by.parent.name };
      const ask = (days: number, x: Omit<Prisma.FamilyRequestUncheckedCreateInput, 'schoolId' | 'createdAt'>) => tx.familyRequest.create({ data: { ...x, id: uuid7(at(days).getTime()), schoolId, createdAt: at(days) } });
      if (own[0]) await ask(-9, { ...me, studentId: own[0].id, kind: 'EARLY_PICKUP', details: 'We have a dentist appointment at two.', startsOn: d('2026-12-16'), endsOn: d('2026-12-16'), atTime: '13:15', status: 'APPROVED', seenAt: at(-8.9), seenBy: 'Demo Teacher', answeredAt: at(-8.8), answeredBy: 'Demo Teacher', answer: 'That is fine. Please sign at the front desk.', answerSeenAt: at(-8.5) });
      if (own[1]) await ask(-2, { ...me, studentId: own[1].id, kind: 'ABSENCE', details: 'We come back from Kumasi one day late.', startsOn: d('2027-01-11'), endsOn: d('2027-01-11'), seenAt: at(-1), seenBy: by.admin });
      const eldest = own.at(-1);
      if (eldest) {
        const { id } = await ask(-3, { ...me, studentId: eldest.id, kind: 'DOCUMENT', details: 'Please may we have a letter that Ama is a pupil here? It is for the library card. The form is attached.', status: 'APPROVED', seenAt: at(-2.8), seenBy: by.admin, answeredAt: at(-1), answeredBy: by.admin, answer: 'The letter is ready at the front desk from 5 January.' });
        await tx.learningFile.create({ data: { schoolId, requestId: id, name: 'library-form.pdf', ...pdf(['Library card, application form', eldest.fullName]) }, select: { id: true } });
      }
      // From other families, for the class teacher and the office to answer.
      const others = await tx.student.findMany({ where: { status: 'ACTIVE', class: { level: { in: [0, 1, 7] } }, guardians: { some: { membership: { status: 'ACTIVE' }, NOT: { membershipId: by.parent.id } } } }, orderBy: { admissionNo: 'asc' }, take: 3, include: { guardians: { include: { membership: { include: { user: true } } } } } });
      const texts = [{ kind: 'OTHER_COLLECTOR', details: 'My brother Yaw Demo collects on the first day back. He has a Ghana Card with him.', startsOn: d('2027-01-11'), endsOn: d('2027-01-11') }, { kind: 'OTHER', details: 'Is there still a place in the chess club next term?' }, { kind: 'ABSENCE', details: 'A family wedding in Ho.', startsOn: d('2027-01-14'), endsOn: d('2027-01-15') }] as const;
      for (const [i, s] of others.entries()) { const g = s.guardians.find((x) => x.membership.status === 'ACTIVE')!.membership; await ask(-0.3 - i, { ...texts[i]!, studentId: s.id, sentById: g.userId, sentBy: g.user.fullName }); }
    }
    if (!(await tx.learningFile.count({ where: { activityId: { not: null } } }))) {
      const a = await tx.activity.findFirst({ where: { kind: 'PERMISSION', closedAt: null }, orderBy: { id: 'asc' } });
      if (a) await tx.learningFile.create({ data: { schoolId, activityId: a.id, name: 'letter-to-parents.pdf', ...pdf([a.name, 'What to bring: a packed lunch, water and a hat.']) }, select: { id: true } });
    }
    if (!(await tx.timetableChange.count())) {
      const c = await tx.schoolClass.findFirst({ where: { name: 'Grade 5', timetableLive: true } });
      const l = c && await tx.lesson.findFirst({ where: { classId: c.id, room: null, course: { subject: { name: 'Science' } } }, orderBy: [{ weekday: 'asc' }], include: { period: true } });
      if (c && l) {
        await tx.lesson.updateMany({ where: { classId: c.id, weekday: l.weekday, periodId: l.periodId }, data: { room: 'Science room' } });
        await tx.timetableChange.create({ data: { schoolId, classId: c.id, by: 'Demo Timetable Officer', note: 'The new science room is ready.', at: at(-1.5), changes: [{ weekday: l.weekday, period: l.period.name, startsAt: l.period.startsAt, from: 'Science', to: 'Science in Science room' }] } });
      }
    }
  }, LONG);
}

/** Announcements, money out, the store, and separate rules for the GES subjects. Each once, when there is none yet. */
async function office(schoolId: string, by: { boss: Who; admin: Who; head: Who; accounts: Who; stores: Who; parent: string }) {
  await db.forSchool(schoolId, async (tx) => {
    const at = (days: number) => new Date(now + days * DAY), id = (days: number) => uuid7(at(days).getTime() + pick(1000)), pdf = (lines: string[]) => { const x = worksheet(['DEMO DOCUMENT, NOT REAL', '', ...lines]); return { contentType: 'application/pdf', size: x.length, bytes: new Uint8Array(x) }; };
    if (!(await tx.announcement.count())) {
      const send = async (days: number, who: Who, x: { title: string; body: string; audience: 'ALL' | 'CLASSES' | 'STUDENTS'; staffToo?: boolean; expiresOn?: Date }) => (await tx.announcement.create({ data: { ...x, id: id(days), schoolId, sentById: who.userId, sentBy: who.name, createdAt: at(days) } })).id;
      const old = await send(-20, by.head, { title: 'End of term closing times', body: 'On Thursday 17 December school closes at 12:30. The buses leave at 12:45.\n\nPlease collect your child on time.', audience: 'ALL', staffToo: true, expiresOn: d('2026-12-17') });
      const back = await send(-3, by.head, { title: 'Term 2 starts on 11 January', body: 'Dear parents,\n\nSchool opens again on Monday 11 January 2027 at 07:45. The term calendar is attached.\n\nWe wish every family a peaceful Christmas and a happy new year.', audience: 'ALL', staffToo: true, expiresOn: d('2027-01-11') });
      await tx.learningFile.create({ data: { schoolId, announcementId: back, name: 'term-2-calendar.pdf', ...pdf(['Term 2, 2026/27', 'School opens: Monday 11 January 2027']) }, select: { id: true } });
      const upper = await tx.schoolClass.findMany({ where: { name: { in: ['Grade 4', 'Grade 5', 'Grade 6'] } } });
      const books = await send(-1, by.admin, { title: 'New textbooks for Grades 4 to 6', body: 'The new science textbooks are at the front desk. Please send a school bag that is big enough on the first day.', audience: 'CLASSES', expiresOn: d('2027-01-20') });
      await tx.announcementClass.createMany({ data: upper.map((c) => ({ schoolId, announcementId: books, classId: c.id })) });
      const readers = await tx.membership.findMany({ where: { status: 'ACTIVE' }, select: { id: true, userId: true }, orderBy: { id: 'asc' } });
      await tx.announcementSeen.createMany({ data: readers.flatMap((r, i) => [[old, 5, by.head], [back, 3, by.head]].flatMap(([a, n, who]) => (i % 7 < (n as number) && r.id !== by.parent && r.userId !== (who as Who).userId ? [{ schoolId, announcementId: a as string, membershipId: r.id }] : []))) });
    }

    if (!(await tx.expenseCategory.count())) await tx.expenseCategory.createMany({ data: USUAL_EXPENSES.map((name) => ({ schoolId, name })) });
    if (!(await tx.voucher.count())) {
      const kinds = new Map((await tx.expenseCategory.findMany()).map((c) => [c.name, c.id]));
      const list: [days: number, payee: string, purpose: string, kind: (typeof USUAL_EXPENSES)[number], cedis: number, state: 'PAID' | 'APPROVED' | 'WAITING' | 'DECLINED', method?: 'CASH' | 'MOMO' | 'BANK' | 'CHEQUE', who?: Who][] = [
        [-52, 'Electricity Company (demo)', 'Electricity for October', 'Utilities', 2150, 'PAID', 'BANK'], [-45, 'Kwame Repairs (demo)', 'New hinges for four classroom doors', 'Repairs and maintenance', 480, 'PAID', 'MOMO'],
        [-38, 'Fuel station (demo)', 'Diesel for both buses, two weeks', 'Transportation', 3200, 'PAID', 'CHEQUE'], [-30, 'Bookshop (demo)', 'Readers for Grade 1 and Grade 2', 'Teaching and learning resources', 5640.5, 'PAID', 'BANK'],
        [-20, 'Electricity Company (demo)', 'Electricity for November', 'Utilities', 2310, 'PAID', 'BANK'], [-19, 'Water Company (demo)', 'Water for November', 'Utilities', 640, 'PAID', 'MOMO'],
        [-16, 'Market women (demo)', 'Vegetables and fruit for the kitchen', 'Food and refreshments', 1275, 'PAID', 'CASH'], [-12, 'Print shop (demo)', 'Report card paper and toner', 'Office supplies', 890, 'PAID', 'MOMO'], [-8, 'Fuel station (demo)', 'Diesel for both buses, last two weeks', 'Transportation', 2980, 'PAID', 'CHEQUE'],
        [-6, 'Event rentals (demo)', 'Bouncing castle for the Christmas party', 'Other', 1800, 'DECLINED'], [-4, 'Kwame Repairs (demo)', 'Repair of the leaking roof over Grade 3', 'Repairs and maintenance', 3750, 'APPROVED'],
        [-2, 'Bookshop (demo)', 'Mathematics workbooks for Term 2, Grades 4 to 6', 'Teaching and learning resources', 4125, 'WAITING', undefined, by.admin], [-1, 'Garage (demo)', 'Service of the blue bus before Term 2', 'Transportation', 1650, 'WAITING'],
      ];
      for (const [i, [days, payee, purpose, kind, cedis, status, method, who = by.accounts]] of list.entries()) {
        const paid = status === 'PAID', v = await tx.voucher.create({ data: { id: id(days), schoolId, number: i + 1, payee, purpose, categoryId: kinds.get(kind)!, amount: Math.round(cedis * 100), requestedById: who.userId, requestedBy: who.name, createdAt: at(days), status,
          ...(status !== 'WAITING' && { decidedById: by.boss.userId, decidedBy: by.boss.name, decidedAt: at(days + 0.4), decision: status === 'DECLINED' ? 'Not this year. The choir is enough.' : null }),
          ...(paid && { paidOn: d(at(days + 1).toISOString().slice(0, 10)), paidAt: at(days + 1), paidBy: by.accounts.name, method, reference: method === 'CASH' ? null : `DEMO-${method === 'CHEQUE' ? 'CHQ' : 'TX'}-${1040 + i}` }) } });
        if (i > 7 || status === 'APPROVED') await tx.learningFile.create({ data: { schoolId, voucherId: v.id, name: 'bill.pdf', ...pdf([`Bill from ${payee}`, purpose, `GHS ${cedis.toFixed(2)}`]) }, select: { id: true } });
      }
    }

    if (!(await tx.stockItem.count())) {
      const departments = new Map((await tx.department.findMany()).map((x) => [x.name, x.id]));
      const goods: [name: string, kind: 'STATIONERY' | 'TEXTBOOK' | 'UNIFORM' | 'CLEANING' | 'FOOD' | 'ASSET', unit: string, place: string, first: number, lowAt: number, out: number[], department: string][] = [
        ['Exercise books, A5', 'STATIONERY', 'pieces', 'Main store, shelf 1', 600, 150, [180, 220, 90], 'Teaching'], ['Whiteboard markers', 'STATIONERY', 'boxes', 'Main store, shelf 1', 24, 6, [8, 7, 5], 'Teaching'], ['Printer paper, A4', 'STATIONERY', 'reams', 'Main store, shelf 2', 40, 10, [9, 11, 6], 'Administration'], ['Pencils, HB', 'STATIONERY', 'boxes', 'Main store, shelf 1', 30, 5, [6, 8], 'Teaching'],
        ['Science textbook, Grade 5', 'TEXTBOOK', 'copies', 'Library store', 40, 0, [26], 'Teaching'], ['Mathematics workbook, Grade 4', 'TEXTBOOK', 'copies', 'Library store', 35, 0, [30], 'Teaching'], ['School shirt, size 8', 'UNIFORM', 'pieces', 'Uniform room', 50, 12, [14, 9], 'Administration'], ['Sports shorts, size 10', 'UNIFORM', 'pieces', 'Uniform room', 30, 10, [12, 10], 'Administration'],
        ['Hand soap', 'CLEANING', 'bottles', 'Cleaning cupboard', 36, 12, [12, 16, 8], 'Kitchen'], ['Bleach', 'CLEANING', 'bottles', 'Cleaning cupboard', 20, 5, [6, 5], 'Kitchen'], ['Rice, 25 kg', 'FOOD', 'bags', 'Kitchen store', 16, 4, [5, 6], 'Kitchen'], ['Plastic chairs', 'ASSET', 'pieces', 'Assembly hall', 120, 0, [], 'Administration'],
      ];
      const items = new Map<string, string>();
      for (const [g, [name, kind, unit, place, first, lowAt, out, department]] of goods.entries()) {
        const left = first - out.reduce((n, x) => n + x, 0), item = await tx.stockItem.create({ data: { schoolId, name, kind, unit, place, lowAt, quantity: left } });
        items.set(name, item.id);
        let have = first;
        const move = (days: number, x: { kind: 'RECEIVED' | 'ISSUED'; change: number; left: number; departmentId?: string; note?: string }) => tx.stockMove.create({ data: { ...x, id: id(days), schoolId, itemId: item.id, by: by.stores.name, at: at(days) } });
        await move(-70 + g / 24, { kind: 'RECEIVED', change: first, left: first, note: 'Counted at the start of the year' });
        for (const [i, n] of out.entries()) { have -= n; await move(-48 + i * 18 + g / 24, { kind: 'ISSUED', change: -n, left: have, departmentId: departments.get(department) }); }
      }
      const supplier = async (name: string, phone: string, supplies: string) => (await tx.supplier.create({ data: { schoolId, name, phone, supplies, address: 'Accra' } })).id;
      const paper = await supplier('Demo Stationers', '+233200000101', 'Stationery and paper'), clean = await supplier('Demo Cleaning Supplies', '+233200000102', 'Soap, bleach and paper towels');
      await supplier('Demo Uniform Tailors', '+233200000103', 'School uniforms');
      const order = async (number: number, days: number, supplierId: string, status: 'WAITING' | 'ORDERED', lines: [string, number, number][]) => {
        const o = await tx.purchaseOrder.create({ data: { id: id(days), schoolId, number, supplierId, status, askedById: by.stores.userId, askedBy: by.stores.name, createdAt: at(days), ...(status === 'ORDERED' && { decidedBy: by.boss.name, decidedAt: at(days + 0.5) }) } });
        await tx.purchaseLine.createMany({ data: lines.map(([name, quantity, price]) => ({ schoolId, orderId: o.id, itemId: items.get(name)!, quantity, price })) });
      };
      await order(1, -5, clean, 'ORDERED', [['Hand soap', 48, 1850], ['Bleach', 24, 2200]]);
      await order(2, -1, paper, 'WAITING', [['Exercise books, A5', 500, 450], ['Whiteboard markers', 20, 6500], ['Printer paper, A4', 30, 7200]]);
    }

    // The subjects of the national curriculum get rules of their own. Published report cards keep what they were graded with.
    const rules = await tx.gradingRules.findFirst();
    if (rules && !Object.keys(rules.curricula as object).length && !(await tx.course.count({ where: { curriculum: { not: null } } }))) {
      await tx.gradingRules.update({ where: { schoolId }, data: { curricula: { GES: GES_EXAMPLE } } });
      await tx.course.updateMany({ where: { subject: { name: { in: ['Ghanaian Language', 'Religious and Moral Education', 'History'] } } }, data: { curriculum: 'GES' } });
    }
  }, LONG);
}
type Who = { userId: string; name: string };

/** Two weeks of sign-ins and changes, quieter at weekends. */
async function history(schoolId: string, staff: { userId: string; name: string }[]) {
  await db.forSchool(schoolId, async (tx) => {
    if (await tx.auditLog.count({ where: { createdAt: { lt: new Date(now - 2 * DAY) } } })) return;
    const data: Prisma.AuditLogCreateManyInput[] = [];
    const add = (at: number, who: { userId: string; name: string }, action: string, detail?: object) => {
      data.push({ id: uuid7(at), schoolId, actorId: who.userId, actorName: who.name, action, detail, ip: `192.0.2.${10 + pick(40)}`, createdAt: new Date(at) });
    };
    for (let back = 13; back >= 1; back--) {
      const day = Math.floor((now - back * DAY) / DAY) * DAY;
      const weekend = [0, 6].includes(new Date(day).getUTCDay());
      for (const who of staff) if (pick(10) < (weekend ? 1 : 7)) add(day + 7 * 3_600_000 + pick(7_200_000), who, 'auth.login');
    }
    const [boss, admin] = [staff[0]!, staff[1] ?? staff[0]!];
    const at = (back: number, hour: number) => Math.floor((now - back * DAY) / DAY) * DAY + hour * 3_600_000;
    add(at(12, 9), boss, 'school.updated', { motto: [null, 'Nurture · Inspire · Transform'] });
    add(at(11, 10), admin, 'class.created', { name: 'Grade 6', level: 10, isActive: true });
    add(at(9, 11), boss, 'user.invited', { email: 'new.teacher@demo.test', roles: ['TEACHER'] });
    add(at(7, 9), boss, 'user.roles_changed', { name: 'Demo Teacher-Parent', roles: [['TEACHER'], ['TEACHER', 'PARENT']] });
    add(at(5, 14), admin, 'student.created', { admissionNo: 'DEMO-0148', name: 'Sample Student' });
    add(at(3, 10), boss, 'term.made_current', { term: 'Term 1', year: '2026/27' });
    add(at(2, 13), boss, 'user.deactivated', { name: 'Left Teacher' });
    await tx.auditLog.createMany({ data });
  });
}

for (const a of DEMO_ACCOUNTS.filter((x) => x.platform)) await person({ email: a.email, name: a.name, mfa: true, platform: true });
const accounts = (key: 'highcrest' | 'second') => DEMO_ACCOUNTS.filter((a) => a[key]).map((a) => ({ email: a.email, name: a.name, roles: a[key]!, emailCodes: a.emailCodes }));

// ---- Highcrest: a full school ----
const CLASSES = ['Robins', 'Starlings', 'Goldfinches', 'Kingfishers', 'Hawks', 'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6'];
const hc = await ensureSchool('highcrest', 'Highcrest School', { address: 'Adenta Housing Down, Accra', motto: 'Nurture · Inspire · Transform' });
const hcClasses = await db.forSchool(hc.id, (tx) => setUp(tx, hc.id, CLASSES,
  ['English', 'Mathematics', 'Science', 'Creative Arts', 'Ghanaian Language', 'French', 'Computing', 'Religious and Moral Education', 'Physical Education', 'History'],
  ['Teaching', 'Administration', 'Accounts', 'Transport', 'Kitchen', 'Stores']));
const people = await members(hc.id, [
  ...accounts('highcrest'),
  ...CLASSES.slice(2, 10).map((c, i) => ({ email: `teacher${i + 2}@demo.test`, name: `${FIRST[i * 2]} ${LAST[i]}`, roles: ['TEACHER'] as Role[] })),
  { email: 'driver2@demo.test', name: 'Kojo Wheels', roles: ['DRIVER'] },
  { email: 'new.teacher@demo.test', name: 'Invited Teacher', roles: ['TEACHER'], status: 'INVITED' },
  { email: 'new.accounts@demo.test', name: 'Invited Accounts Officer', roles: ['ACCOUNTS_OFFICER'], status: 'INVITED' },
  { email: 'left.teacher@demo.test', name: 'Left Teacher', roles: ['TEACHER'], status: 'DEACTIVATED' },
]);
const m = (email: string) => people.get(email)!;
await students(hc.id, 'DEMO', 150, hcClasses);
await teach(hc.id, m('teacher@demo.test').id, hcClasses.slice(0, 2));
for (let i = 2; i < 10; i++) await teach(hc.id, m(`teacher${i}@demo.test`).id, [hcClasses[i]!]);
await teach(hc.id, m('teacher.parent@demo.test').id, [hcClasses[5]!]);
await teach(hc.id, m('two.schools@demo.test').id, [hcClasses[6]!]);
// Grade 6 is left without a teacher on purpose, so the dashboard has something to point out.
await link(hc.id, m('parent@demo.test').id, 2, 0, 'Mother');
await link(hc.id, m('teacher.parent@demo.test').id, 1, 20, 'Father');
await records(hc.id, 'DEMO');
await profiles(hc.id, 'DEMO');
await learning(hc.id, { id: m('teacher@demo.test').id, subject: 'Computing', className: 'Grade 5' }); // A subject teacher as well as a class teacher.
await schoolLife(hc.id, { teacher: m('teacher@demo.test'), parent: m('parent@demo.test'), admin: m('admin@demo.test') });
await history(hc.id, ['proprietor', 'admin', 'head', 'accounts', 'hr', 'teacher', ...Array.from({ length: 8 }, (_, i) => `teacher${i + 2}`)].map((x) => m(`${x}@demo.test`)));
await dailyWork(hc.id, { teacher: m('teacher@demo.test'), parent: m('parent@demo.test'), head: m('head@demo.test').name });
await fees(hc.id);
await feeSetup(hc.id);
await lastYear(hc.id, m('head@demo.test').name);
await transport(hc.id, { driver: m('driver@demo.test'), other: m('driver2@demo.test'), parent: m('parent@demo.test').id });
await familyLife(hc.id, { parent: m('parent@demo.test'), admin: m('admin@demo.test').name });
await office(hc.id, { boss: m('proprietor@demo.test'), admin: m('admin@demo.test'), head: m('head@demo.test'), accounts: m('accounts@demo.test'), stores: m('stores@demo.test'), parent: m('parent@demo.test').id });

// ---- A second school, to show white labelling and separation ----
const two = await ensureSchool('second-demo', 'Second Demo School', {});
const twoClasses = await db.forSchool(two.id, (tx) => setUp(tx, two.id, ['Class A', 'Class B'], ['English', 'Mathematics'], ['Teaching']));
const twoPeople = await members(two.id, accounts('second'));
await students(two.id, 'SDS', 24, twoClasses);
await link(two.id, twoPeople.get('two.schools@demo.test')!.id, 1, 3, 'Guardian');
await records(two.id, 'SDS');
await profiles(two.id, 'SDS');
await learning(two.id);
await db.forSchool(two.id, (tx) => tx.schoolBranding.createMany({ skipDuplicates: true, data: {
  schoolId: two.id, appName: 'Sunrise Portal', tagline: 'Learning that lasts', loginMessage: 'Welcome back. Term 2 starts on 11 January.',
  primaryColor: '#1f3a8a', accentColor: '#f59e0b', supportEmail: 'office@second.demo.test', supportPhone: '+233 20 000 0000',
} }));
await history(two.id, [twoPeople.get('other@demo.test')!]);

const [s1, s2] = await Promise.all([hc.id, two.id].map((id) => db.forSchool(id, async (tx) => `${await tx.student.count()} students, ${await tx.membership.count()} accounts`)));
console.log(`Highcrest School: ${s1}\nSecond Demo School: ${s2}\n\nPassword for every demo account: ${DEMO_PASSWORD}\nTwo-step code: npm run demo:code`);
await db.onModuleDestroy();
