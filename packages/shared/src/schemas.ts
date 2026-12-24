import { z } from 'zod';
import { CODES, COMMENT_KINDS, CURRICULA, type StaffAway } from './daily.js';
import { CHARGE_KINDS, DISCOUNTS, METHODS } from './fees.js';
import { BLOOD_GROUPS, GENOTYPES, IMPORT_KEYS, IMPORT_LIMIT, normalisePhone } from './import.js';
import { ACTIVITY_KINDS, DOCUMENT_TYPES, lastDay, plainAnswer, PUPIL_DOMAIN, QUESTION_TYPES, type DocumentType } from './life.js';
import { ROLES } from './permissions.js';
import { AUDIENCES, MOVE_KINDS, STOCK_KINDS, type Audience, type MoveKind, type StockKind } from './office.js';
import { REQUEST_KINDS, RIDE_STATUSES, RUNS, type RequestKind } from './transport.js';

const text = (max: number) => z.string().trim().min(1, 'Required').max(max);
const optionalText = (max: number) =>
  z.string().trim().max(max).nullish().transform((v) => v || null);
const date = z.iso.date('Enter a valid date');
const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address').max(200)).refine((v) => !v.endsWith(PUPIL_DOMAIN), 'Enter a real email address');
/** Students have a username instead of an email address. */
const signInName = z.string().trim().toLowerCase().max(200).transform((v) => (v.includes('@') ? v : v + PUPIL_DOMAIN)).pipe(z.email('Enter your email address or username'));
export const passwordSchema = z.string().min(12, 'Use at least 12 characters').max(128);
const phone = z.string().max(40).nullish().transform((v, ctx) => {
  if (!v?.trim()) return null;
  const clean = normalisePhone(v);
  if (!clean) ctx.addIssue({ code: 'custom', message: 'Enter a phone number like 024 412 3456, or +44… for another country' });
  return clean;
});
const choice = <const T extends readonly [string, ...string[]]>(options: T) => z.enum(options).nullish().or(z.literal('')).transform((v): T[number] | null => v || null);
const token = z.string().min(20).max(200);
const roles = z.array(z.enum(ROLES)).min(1, 'Choose at least one role').transform((r) => [...new Set(r)]);

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use letters, numbers and hyphens').max(60);
/** `school` is the branded sign-in page used, so someone in two schools lands in the right one. */
export const loginSchema = z.object({ email: signInName, password: z.string().min(1, 'Required').max(128), school: slug.optional().catch(undefined) });
export const forgotPasswordSchema = z.object({ email: signInName, school: slug.optional().catch(undefined) });
export const resetPasswordSchema = z.object({ token, password: passwordSchema });
export const tokenSchema = z.object({ token });
export const acceptInviteSchema = z.object({ token, password: passwordSchema.optional() });
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema });
const code = z.string().trim().min(6, 'Enter the whole code').max(20);
/** Six digits from an app or email, or a recovery code. */
export const mfaCodeSchema = z.object({ code });
export const mfaVerifySchema = z.object({ code, trustDevice: z.boolean().default(false) });
/** `password` is needed only when replacing a method that is already on. */
export const mfaEnableSchema = z.object({ method: z.enum(['APP', 'EMAIL']).default('APP'), code, password: z.string().max(128).optional() });
export const profileSchema = z.object({ fullName: text(120), phone });

const colour = z.string().trim().toLowerCase().regex(/^#[0-9a-f]{6}$/, 'Use a colour like #1e4a38');
export const brandingSchema = z.object({
  appName: text(40), tagline: optionalText(80), loginMessage: optionalText(240),
  primaryColor: colour, accentColor: colour,
  supportEmail: email.nullish().or(z.literal('')).transform((v) => v || null), supportPhone: optionalText(30),
});
export const platformSchoolSchema = z.object({
  customDomain: z.string().trim().toLowerCase().max(200).nullish().transform((v) => v || null)
    .refine((v) => !v || /^(?=.{4,200}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(v), 'Enter a domain like portal.school.edu.gh'),
  showPoweredBy: z.boolean(),
});
export const brandLookupSchema = z.object({ school: slug.optional().catch(undefined), host: z.string().max(200).optional() });

const whole = (min: number, max: number) => z.coerce.number().int().min(min, `At least ${min}`).max(max, `At most ${max}`);
export const securityPolicySchema = z.object({
  privilegedIdleMinutes: whole(5, 240), privilegedSessionHours: whole(1, 24), standardSessionDays: whole(1, 90),
  trustedDeviceDays: whole(0, 30), allowEmailCodes: z.boolean(),
});
export type SecurityPolicyInput = z.output<typeof securityPolicySchema>;
export const DEFAULT_POLICY: SecurityPolicyInput = {
  privilegedIdleMinutes: 30, privilegedSessionHours: 12, standardSessionDays: 30, trustedDeviceDays: 14, allowEmailCodes: true,
};
export const switchSchoolSchema = z.object({ schoolId: z.uuid() });

export const inviteUserSchema = z.object({ email, fullName: text(120), phone: optionalText(30), roles });
export const updateRolesSchema = z.object({ roles });
export const setStatusSchema = z.object({ status: z.enum(['ACTIVE', 'DEACTIVATED']) });
export const teacherClassesSchema = z.object({ classIds: z.array(z.uuid()).max(50).transform((v) => [...new Set(v)]) });

export const schoolProfileSchema = z.object({
  name: text(160), motto: optionalText(200), address: optionalText(300), ghanaPostGps: optionalText(20),
  phone: optionalText(30), email: email.nullish().or(z.literal('')).transform((v) => v || null),
});
export const createSchoolSchema = z.object({
  name: text(160),
  slug,
  proprietorName: text(120), proprietorEmail: email,
});

const range = { startsOn: date, endsOn: date };
const ordered = (v: { startsOn: string; endsOn: string }) => v.startsOn < v.endsOn;
const orderedError = { message: 'The end date must be after the start date', path: ['endsOn'] };
export const academicYearSchema = z.object({ name: text(40), ...range }).refine(ordered, orderedError);
export const termSchema = z.object({ name: text(40), ...range }).refine(ordered, orderedError);
export const classSchema = z.object({ name: text(60), level: z.coerce.number().int().min(0).max(30), isActive: z.boolean().default(true) });
export const subjectSchema = z.object({ name: text(80), code: optionalText(12), gradeType: z.enum(['SCORE', 'RATING']).default('SCORE'), isActive: z.boolean().default(true) });
export const departmentSchema = z.object({ name: text(80), isActive: z.boolean().default(true) });

const today = () => new Date().toISOString().slice(0, 10); // Ghana keeps UTC all year.
const classId = z.uuid().nullish().or(z.literal('')).transform((v) => v || null);
const optionalDate = date.nullish().or(z.literal('')).transform((v) => v || null);
const birthDate = optionalDate.refine((v) => !v || (v <= today() && v >= '1990-01-01'), 'Check the date of birth');
const flag = z.boolean().default(false);

const studentDetails = {
  fullName: text(120), preferredName: optionalText(60), sex: z.enum(['FEMALE', 'MALE']).nullish().or(z.literal('')).transform((v) => v || null),
  dateOfBirth: birthDate, admittedOn: optionalDate, previousSchool: optionalText(160), address: optionalText(300), ghanaPostGps: optionalText(20),
};
export const studentUpdateSchema = z.object({ ...studentDetails, admissionNo: text(30) });
export const contactSchema = z.object({
  fullName: text(120), relationship: text(40), phone, altPhone: phone, email: email.nullish().or(z.literal('')).transform((v) => v || null),
  livesWith: flag, isEmergency: flag, mayCollect: flag,
}).refine((c) => c.phone || c.email, { message: 'Enter a phone number or an email address', path: ['phone'] });
/** Leave the admission number out to get the next one, and the year out for this one. `confirmDuplicate` saves someone who looks like a student already here. */
export const studentSchema = z.object({ ...studentDetails, admissionNo: optionalText(30), classId, yearId: classId, contacts: z.array(contactSchema).max(4).default([]), confirmDuplicate: flag });
export const medicalSchema = z.object({
  bloodGroup: choice(BLOOD_GROUPS), genotype: choice(GENOTYPES), allergies: optionalText(1000), conditions: optionalText(1000), medication: optionalText(1000), dietaryNeeds: optionalText(1000),
  immunisations: optionalText(1000), doctorName: optionalText(120), doctorPhone: phone, notes: optionalText(2000),
});
export const LEAVING = ['WITHDRAWN', 'TRANSFERRED', 'GRADUATED'] as const;
export const moveClassSchema = z.object({ classId, on: date, note: optionalText(300) });
export const leaveSchema = z.object({ status: z.enum(LEAVING), on: date, note: optionalText(300) });
/** One request for the whole school, so nobody can be moved up twice by doing classes in the wrong order. */
export const promoteSchema = z.object({
  yearId: z.uuid(), on: date,
  moves: z.array(z.object({ classId: z.uuid(), toClassId: z.uuid().nullable() })).min(1, 'Choose at least one class').max(100),
  stay: z.array(z.uuid()).max(5000).default([]),
});
export const admissionNumberSchema = z.object({
  admissionPrefix: z.string().trim().max(16).regex(/^[A-Za-z0-9/{} -]*$/, 'Use letters, numbers, hyphens and slashes'),
  admissionDigits: whole(1, 8), admissionNext: whole(1, 9_999_999),
});
/** `{YEAR}` and `{YY}` in the prefix become the year of admission. */
export const formatAdmissionNo = (f: { admissionPrefix: string; admissionDigits: number }, n: number, year = today().slice(0, 4)) =>
  f.admissionPrefix.replaceAll('{YEAR}', year).replaceAll('{YY}', year.slice(2)) + String(n).padStart(f.admissionDigits, '0');

export const importRowsSchema = z.object({
  existing: z.enum(['skip', 'update']).default('skip'), save: z.boolean().default(false),
  rows: z.array(z.object({ row: z.number().int(), values: z.partialRecord(z.enum(IMPORT_KEYS), z.string().max(3000)) })).min(1, 'The file has no students').max(IMPORT_LIMIT),
});
export const exportSchema = z.object({
  format: z.enum(['xlsx', 'csv']).default('xlsx'), classId: z.uuid().optional(), who: z.enum(['current', 'left', 'all']).default('current'),
  medical: z.enum(['0', '1']).default('0').transform((v) => v === '1'),
});
export const linkGuardianSchema = z.object({ membershipId: z.uuid(), relationship: text(40) });
export const auditQuerySchema = z.object({ before: z.uuid().optional(), action: z.string().max(60).optional() });

// ---- People ----

const adultBirthDate = optionalDate.refine((v) => !v || (v <= today() && v >= '1920-01-01'), 'Check the date of birth');
const sex = z.enum(['FEMALE', 'MALE']).nullish().or(z.literal('')).transform((v) => v || null);
/** What people keep up to date themselves. Their name and main phone belong to their login, which may serve several schools. */
export const personSchema = z.object({
  altPhone: phone, address: optionalText(300), ghanaPostGps: optionalText(20), dateOfBirth: adultBirthDate, sex,
  emergencyName: optionalText(120), emergencyRelationship: optionalText(40), emergencyPhone: phone, about: optionalText(600),
  bloodGroup: choice(BLOOD_GROUPS), medicalNote: optionalText(1000),
}).refine((v) => !v.emergencyName || v.emergencyPhone, { message: 'Add their phone number', path: ['emergencyPhone'] });
/** What the school records about someone who works here. */
export const staffSchema = z.object({
  staffNo: optionalText(30), jobTitle: optionalText(80), departmentId: classId, startedOn: optionalDate, qualifications: optionalText(1000),
  ntcNumber: optionalText(40), ntcExpiresOn: optionalDate, licenceNumber: optionalText(40), licenceClass: optionalText(20), licenceExpiresOn: optionalDate,
  policeCheckOn: optionalDate, firstAidExpiresOn: optionalDate, foodCertExpiresOn: optionalDate,
});

// ---- Classes and learning ----

export const teachingSchema = z.object({
  teacherIds: z.array(z.uuid()).max(20).transform((v) => [...new Set(v)]),
  courses: z.array(z.object({ subjectId: z.uuid(), teacherId: classId })).max(60).refine((v) => new Set(v.map((c) => c.subjectId)).size === v.length, 'Choose each subject once'),
});
const answers = z.array(z.string().trim().max(200)).max(8);
/** CHOICE: `answers` holds the one right option. SHORT: every spelling that counts as right. */
export const questionSchema = z.object({ type: z.enum(QUESTION_TYPES), text: text(1000), options: answers.default([]), answers, points: whole(1, 100).default(1) })
  .transform((q) => ({ ...q, options: q.type === 'CHOICE' ? q.options.filter(Boolean) : q.type === 'TRUE_FALSE' ? ['True', 'False'] : [], answers: q.answers.filter(Boolean) }))
  .superRefine((q, c) => {
    const add = (message: string) => c.addIssue({ code: 'custom', message });
    if (q.type === 'CHOICE' && q.options.length < 2) add('Give at least two choices');
    if (new Set(q.options.map(plainAnswer)).size !== q.options.length) add('Two choices are the same');
    if (!q.answers.length) add(q.type === 'SHORT' ? 'Write the right answer' : 'Choose the right answer');
    else if (q.type !== 'SHORT' && (q.answers.length > 1 || !q.options.includes(q.answers[0]!))) add('Choose one right answer');
  });
export const learningItemSchema = z.object({
  kind: z.enum(['LESSON', 'HOMEWORK', 'QUIZ']), title: text(140), body: optionalText(10_000), dueOn: optionalDate,
  maxMark: whole(1, 1000).nullish().or(z.literal('')).transform((v) => v || null), published: flag, questions: z.array(questionSchema).max(50).default([]),
}).refine((v) => v.kind === 'LESSON' || v.dueOn, { message: 'Choose the day it is due', path: ['dueOn'] })
  .refine((v) => v.kind !== 'QUIZ' || v.questions.length, { message: 'Add at least one question', path: ['questions'] })
  // A quiz is always marked out of its own points.
  .transform((v) => (v.kind === 'LESSON' ? { ...v, dueOn: null, maxMark: null, questions: [] } : v.kind === 'QUIZ' ? { ...v, maxMark: v.questions.reduce((n, q) => n + q.points, 0) } : { ...v, questions: [] }));
/** Question id to answer. Questions left out count as not answered. */
export const quizAnswersSchema = z.object({ answers: z.record(z.uuid(), z.string().trim().max(200)) });
/** `checked` marks work as looked at when there is no mark or comment to give. */
export const marksSchema = z.object({ rows: z.array(z.object({
  studentId: z.uuid(), mark: z.number('Enter a number').min(0, 'Not below 0').max(1000).multipleOf(0.5, 'Use whole or half marks').nullable(), feedback: optionalText(1000), checked: flag,
})).min(1).max(200) });
export const handInSchema = z.object({ text: optionalText(5000) });
export const FILE_LIMIT = { bytes: 5 * 1024 * 1024, count: 6 };

// ---- Student accounts ----

export const accountStatusSchema = z.object({ active: z.boolean() });
export const classAccountsSchema = z.object({ classId: z.uuid() });

// ---- Activities and approvals ----

export const activitySchema = z.object({
  kind: z.enum(Object.keys(ACTIVITY_KINDS) as [keyof typeof ACTIVITY_KINDS]), name: text(120), details: optionalText(5000), place: optionalText(160), timetable: optionalText(160),
  startsOn: optionalDate, endsOn: optionalDate, replyBy: optionalDate, capacity: whole(1, 5000).nullish().or(z.literal('')).transform((v) => v || null),
  /** Every family is asked and must answer. Otherwise families join if they want to. */
  askAll: flag, leaderId: classId, classIds: z.array(z.uuid()).max(100).default([]).transform((v) => [...new Set(v)]),
}).refine((v) => !v.startsOn || !v.endsOn || v.startsOn <= v.endsOn, { message: 'The end cannot be before the start', path: ['endsOn'] })
  .refine((v) => { const end = lastDay({ ...v, replyBy: null }); return !v.replyBy || !end || v.replyBy <= end; }, { message: 'Ask for answers before it is over', path: ['replyBy'] })
  .transform((v) => (v.kind === 'PERMISSION' ? { ...v, askAll: true, capacity: null, place: null, timetable: null, startsOn: null, endsOn: null, leaderId: null } : v));
export const replySchema = z.object({ answer: z.enum(['YES', 'NO']), note: optionalText(500) });
export const closedSchema = z.object({ closed: z.boolean() });

// ---- Documents ----

const documentDetails = z.object({ type: z.enum(Object.keys(DOCUMENT_TYPES) as [DocumentType]), title: optionalText(140), issuedOn: optionalDate, expiresOn: optionalDate, shared: z.union([z.boolean(), z.enum(['0', '1']).transform((v) => v === '1')]).default(false) });
export const documentSchema = documentDetails.refine((v) => !v.issuedOn || !v.expiresOn || v.issuedOn < v.expiresOn, { message: 'It cannot run out before it was issued', path: ['expiresOn'] });
export type DocumentInput = z.output<typeof documentSchema>;

// ---- Attendance ----

const time = z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time like 08:30');
const optionalTime = time.nullish().or(z.literal('')).transform((v) => v || null);
const sameId = (rows: { studentId: string }[]) => new Set(rows.map((r) => r.studentId)).size === rows.length;
export const attendanceRulesSchema = z.object({
  dueAt: time, flagBelow: whole(0, 100), tellParents: z.boolean(), staffStartAt: time,
  schoolDays: z.array(whole(1, 7)).min(1, 'Choose at least one day').transform((d) => [...new Set(d)].sort()),
});
export const closureSchema = z.object({ name: text(80), startsOn: date, endsOn: date }).refine((v) => v.startsOn <= v.endsOn, orderedError);
export const dayParam = date;
export const daySchema = z.object({ date: date.optional() });
export const monthSchema = z.object({ month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, 'Choose a month'), classId: z.uuid().optional(), format: z.enum(['json', 'xlsx']).default('json') });
/** `version` is the one the phone started from, so a register someone else changed meanwhile is not overwritten unseen. */
export const registerSchema = z.object({
  version: z.number().int().min(0),
  marks: z.array(z.object({ studentId: z.uuid(), code: z.enum(CODES), note: optionalText(200) })).min(1, 'Mark at least one child').max(200).refine(sameId, 'A child is in the list twice'),
});
export const absenceSchema = z.object({ startsOn: date, endsOn: date, ill: flag, reason: optionalText(200) })
  .refine((v) => v.startsOn <= v.endsOn, orderedError).refine((v) => Date.parse(v.endsOn) - Date.parse(v.startsOn) < 60 * 86_400_000, { message: 'For more than 60 days, call the school', path: ['endsOn'] });
export const clockSchema = z.object({ code: z.string().trim().min(10).max(100) });
const away = ['LEAVE', 'SICK', 'DUTY', 'ABSENT'] as const satisfies readonly StaffAway[];
export const staffDaySchema = z.object({ inAt: optionalTime, outAt: optionalTime, away: choice(away), note: optionalText(200) })
  .refine((v) => !v.outAt || (v.inAt && v.inAt <= v.outAt), { message: 'The time out must be after the time in', path: ['outAt'] })
  .refine((v) => !v.away || !v.inAt, { message: 'Leave the times empty for someone who was away', path: ['away'] });

// ---- Marks and report cards ----

const score = z.coerce.number().min(0, 'At least 0').max(100, 'At most 100').transform((n) => Math.round(n * 10) / 10);
const optionalScore = z.union([z.null(), z.literal(''), score]).transform((v) => (v === '' ? null : v));
const bands = z.array(z.object({ grade: text(4), from: whole(0, 100), remark: text(40) })).min(2, 'Add at least two grades').max(12)
  .refine((b) => new Set(b.map((x) => x.from)).size === b.length && new Set(b.map((x) => x.grade.toLowerCase())).size === b.length, 'Two grades are the same, or start at the same mark')
  .refine((b) => b.some((x) => x.from === 0), 'The lowest grade must start at 0').transform((b) => [...b].sort((x, y) => y.from - x.from));
const scheme = z.object({ classWeight: whole(0, 100), bands });
export const gradingSchema = scheme.extend({
  showPosition: z.boolean(), showAverage: z.boolean().default(true),
  ratings: z.array(text(40)).min(2, 'Add at least two ratings').max(8).refine((r) => new Set(r).size === r.length, 'Two ratings are the same'),
  /** A curriculum that is left out follows the school's own rules. */
  curricula: z.object({ OIC: scheme.optional(), GES: scheme.optional() }).default({}),
});
export const courseRulesSchema = z.object({ courses: z.array(z.object({ id: z.uuid(), curriculum: z.enum(CURRICULA).nullable() })).min(1).max(2000).refine((r) => new Set(r.map((x) => x.id)).size === r.length, 'A subject is in the list twice') });
export const classReportQuerySchema = z.object({ termId: z.uuid().optional(), format: z.enum(['pdf', 'xlsx']).default('pdf') });
export const termQuerySchema = z.object({ termId: z.uuid().optional() });
export const scoresSchema = z.object({
  termId: z.uuid(),
  rows: z.array(z.object({ studentId: z.uuid(), classScore: optionalScore.default(null), examScore: optionalScore.default(null), rating: optionalText(40), comment: optionalText(300) })).max(200).refine(sameId, 'A child is in the list twice'),
});
export const termBodySchema = z.object({ termId: z.uuid() });
export const sendBackSchema = z.object({ termId: z.uuid(), note: text(300) });
const cardText = Object.fromEntries(COMMENT_KINDS.map((k) => [k, optionalText(400).optional()])) as Record<(typeof COMMENT_KINDS)[number], z.ZodOptional<ReturnType<typeof optionalText>>>;
export const cardSchema = z.object({ termId: z.uuid(), ...cardText });
export const bankSchema = z.object({ kind: z.enum(COMMENT_KINDS), text: text(300) });

// ---- Timetable ----

export const periodsSchema = z.object({
  periods: z.array(z.object({ id: z.uuid().optional(), name: text(30), startsAt: time, endsAt: time, isBreak: flag })).min(1, 'Add at least one period').max(20)
    .refine((p) => p.every((x) => x.startsAt < x.endsAt), 'Each period must end after it starts')
    .transform((p) => [...p].sort((a, b) => a.startsAt.localeCompare(b.startsAt)))
    .refine((p) => p.every((x, i) => !i || p[i - 1]!.endsAt <= x.startsAt), 'Two periods overlap'),
});
export const timetableSchema = z.object({
  live: z.boolean(), note: optionalText(200),
  lessons: z.array(z.object({ weekday: whole(1, 7), periodId: z.uuid(), courseId: classId, label: optionalText(40), room: optionalText(40), curriculum: choice(CURRICULA) }).refine((l) => l.courseId || l.label, 'Choose a subject or write what happens'))
    .max(140).refine((l) => new Set(l.map((x) => `${x.weekday}|${x.periodId}`)).size === l.length, 'Two lessons are in the same place'),
});
export const examSchema = z.object({ termId: z.uuid(), courseId: z.uuid('Choose a subject'), date, startsAt: time, endsAt: time, room: optionalText(40) })
  .refine((v) => v.startsAt < v.endsAt, { message: 'The end must be after the start', path: ['endsAt'] });
export const examsLiveSchema = z.object({ termId: z.uuid(), live: z.boolean() });

// ---- Requests from families ----

export const requestSchema = z.object({ studentId: z.uuid('Choose a child'), kind: z.enum(Object.keys(REQUEST_KINDS) as [RequestKind]), details: text(2000), startsOn: optionalDate, endsOn: optionalDate, atTime: optionalTime })
  .superRefine((v, c) => {
    const need = REQUEST_KINDS[v.kind].dated;
    if (need && !v.startsOn) c.addIssue({ code: 'custom', message: 'Choose the day', path: ['startsOn'] });
    if (need && v.startsOn && v.startsOn < today()) c.addIssue({ code: 'custom', message: 'Choose today or a later day', path: ['startsOn'] });
    if (v.startsOn && v.endsOn && v.endsOn < v.startsOn) c.addIssue({ code: 'custom', message: 'The end cannot be before the start', path: ['endsOn'] });
    if (v.kind === 'EARLY_PICKUP' && !v.atTime) c.addIssue({ code: 'custom', message: 'Choose the time', path: ['atTime'] });
  }).transform((v) => ({ ...v, startsOn: REQUEST_KINDS[v.kind].dated ? v.startsOn : null, endsOn: v.kind === 'ABSENCE' ? v.endsOn ?? v.startsOn : null, atTime: v.kind === 'EARLY_PICKUP' ? v.atTime : null }));
export const requestAnswerSchema = z.object({ approve: z.boolean(), answer: optionalText(1000) }).refine((v) => v.approve || v.answer, { message: 'Tell the family why', path: ['answer'] });

// ---- Transport ----

export const vehicleSchema = z.object({ name: text(40), registration: text(20).transform((v) => v.toUpperCase().replace(/\s+/g, ' ')), seats: whole(1, 200), roadworthyTo: optionalDate, insuredTo: optionalDate, nextServiceOn: optionalDate, isActive: z.boolean().default(true) });
export const routeSchema = z.object({
  name: text(60), vehicleId: classId, driverId: classId, escortId: classId, isActive: z.boolean().default(true),
  stops: z.array(z.object({ id: z.uuid().optional(), name: text(80), gps: optionalText(20), morningAt: optionalTime, afternoonAt: optionalTime })).min(1, 'Add at least one stop').max(40),
}).refine((v) => !v.driverId || v.driverId !== v.escortId, { message: 'The driver and the escort are two different people', path: ['escortId'] });
export const riderSchema = z.object({ studentId: z.uuid('Choose a student'), stopId: z.uuid('Choose a stop'), morning: z.boolean(), afternoon: z.boolean() }).refine((v) => v.morning || v.afternoon, { message: 'Choose the morning, the afternoon, or both', path: ['morning'] });
export const dayOffSchema = z.object({ date: date.refine((v) => v >= today(), 'Choose today or a later day'), run: z.enum(RUNS), off: z.boolean() });
export const startTripSchema = z.object({ run: z.enum(RUNS) });
export const rideSchema = z.object({ status: z.enum(RIDE_STATUSES), handedTo: optionalText(120) });
export const delaySchema = z.object({ minutes: whole(5, 240), why: optionalText(200) });
export const problemSchema = z.object({ problem: text(500) });

// ---- Fees ----

/** Typed as cedis, kept as pesewas. */
const amount = z.union([z.string(), z.number()]).transform((v) => String(v).replace(/[,\s]/g, '')).pipe(z.string().regex(/^\d{1,7}(\.\d{1,2})?$/, 'Enter an amount like 1250 or 1250.50'))
  .transform((v) => Math.round(Number(v) * 100)).refine((n) => n > 0, 'Enter an amount above zero');
const pastDate = date.refine((v) => v <= today(), 'The date cannot be in the future');
export const chargeSchema = z.object({ termId: z.uuid('Choose a term'), kind: z.enum(CHARGE_KINDS), label: text(80), amount, on: pastDate, note: optionalText(300) });
export const paymentSchema = z.object({
  termId: z.uuid('Choose a term'), amount, on: pastDate, method: z.enum(METHODS, 'Choose how it was paid'), reference: optionalText(60), payer: optionalText(120), note: optionalText(300), confirmDuplicate: flag,
}).refine((v) => v.method === 'CASH' || v.reference, { message: 'Enter the transaction or cheque number', path: ['reference'] });
export const cancelEntrySchema = z.object({ why: text(300) });

// ---- Setting fees, discounts and reminders ----

const count = (min: number, max: number, message = `Enter a whole number from ${min} to ${max}`) => z.coerce.number(message).int(message).min(min, message).max(max, message);
const termId = z.uuid('Choose a term');
const ids = (message: string) => z.array(z.uuid()).min(1, message).max(2000).transform((v) => [...new Set(v)]);
export const classFeesSchema = z.object({
  termId, fees: z.array(z.object({ id: z.uuid().optional(), kind: z.enum(['FEES', 'EXTRA']), label: text(80), amount })).max(20, 'Use at most 20 lines'),
}).refine((v) => new Set(v.fees.map((f) => f.label.toLowerCase())).size === v.fees.length, { message: 'Two lines have the same name', path: ['fees'] });
export const copyFeesSchema = z.object({ fromTermId: termId, fromClassId: z.uuid().nullish().or(z.literal('')).transform((v) => v || null), termId, classIds: ids('Choose at least one class') });
export const feesDueSchema = z.object({ dueOn: optionalDate });
export const billQuerySchema = z.object({ termId, classIds: z.string().default('').transform((v) => v.split(',').filter(Boolean)).pipe(z.array(z.uuid()).max(100)) });
/** `total` is what the person saw. If it no longer matches, nothing is billed. */
export const billSchema = z.object({ termId, studentIds: ids('Choose at least one student'), total: z.number().int() });
export const takeBackSchema = z.object({ termId, why: text(300) });
export const discountSchema = z.object({
  name: text(60), kind: z.enum(DISCOUNTS), fromChild: count(2, 10).nullish().or(z.literal('')).transform((v) => v || null), how: z.enum(['PERCENT', 'AMOUNT']),
  percent: count(1, 100).nullish().or(z.literal('')).transform((v) => v || null), amount: amount.nullish().or(z.literal('')).transform((v) => v || null), isActive: flag,
}).transform(({ how, ...v }) => ({ ...v, fromChild: v.kind === 'SIBLING' ? v.fromChild ?? 2 : null, percent: how === 'PERCENT' ? v.percent : null, amount: how === 'AMOUNT' ? v.amount : null }))
  .refine((v) => v.percent || v.amount, { message: 'Say how much', path: ['value'] });
export const discountStudentSchema = z.object({ studentId: z.uuid('Choose a student'), note: optionalText(300) });
export const feeSettingsSchema = z.object({ payHow: optionalText(600), combineDiscounts: flag });
export const reminderRulesSchema = z.object({
  isOn: flag, beforeDays: count(0, 30), afterDays: count(1, 60), everyDays: count(3, 60), atMost: count(1, 12), email: flag,
  leastOwed: z.union([z.literal('').transform(() => 0), z.literal(0), z.literal('0').transform(() => 0), amount]), sendAt: time.refine((v) => v >= '06:00' && v < '21:00', 'Choose a time from 06:00 to 20:59'),
});
export const bulkChargeSchema = z.object({ studentIds: ids('Choose at least one student'), termId, kind: z.enum(['EXTRA', 'PENALTY']), label: text(80), amount });
export const remindSchema = z.object({ studentIds: ids('Choose at least one student') });
export const sendToSchema = z.object({ to: ids('Choose who gets it').pipe(z.array(z.uuid()).max(6)) });
const format = z.enum(['json', 'xlsx', 'pdf']).default('json'), sideways = z.enum(['portrait', 'landscape']).default('portrait');
/** Yes or no in a web address. */
const yes = z.stringbool().default(false);
export const arrearsQuerySchema = z.object({ classId: z.uuid().optional(), late: yes, format, paper: sideways });
export const paymentsQuerySchema = z.object({ from: date, to: date, method: z.enum(METHODS).optional(), format, paper: sideways }).refine((v) => v.from <= v.to, { message: 'The first day must come before the last', path: ['to'] });
export const pdfQuerySchema = z.object({ size: z.enum(['A4', 'A5', 'ROLL']).default('A5'), termId: z.uuid().optional(), show: yes });

// ---- Notices on a phone or computer ----

/** Only the push services of the browser makers. Anything else would let someone aim our server at an address of their choice. */
export const isPushService = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && !u.username && /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/.test(u.hostname);
  } catch { return false; }
};
export const pushSchema = z.object({ endpoint: z.string().max(1000).refine(isPushService, 'This browser is not supported'), keys: z.object({ p256dh: z.string().min(80).max(100), auth: z.string().min(16).max(40) }), hideDetails: flag });
export const pushOffSchema = z.object({ endpoint: z.string().max(1000) });
export const noticeSettingsSchema = z.object({ feeEmails: flag });

// ---- Announcements ----

const chosen = z.array(z.uuid()).max(500).default([]).transform((v) => [...new Set(v)]);
export const announcementSchema = z.object({ title: text(120), body: text(5000), audience: z.enum(Object.keys(AUDIENCES) as [Audience]), classIds: chosen, studentIds: chosen, staffToo: flag, expiresOn: optionalDate, email: flag })
  .superRefine((v, c) => {
    if (v.audience === 'CLASSES' && !v.classIds.length) c.addIssue({ code: 'custom', message: 'Choose at least one class', path: ['classIds'] });
    if (v.audience === 'STUDENTS' && !v.studentIds.length) c.addIssue({ code: 'custom', message: 'Choose at least one student', path: ['studentIds'] });
    if (v.expiresOn && v.expiresOn < today()) c.addIssue({ code: 'custom', message: 'Choose today or a later day', path: ['expiresOn'] });
  }).transform((v) => ({ ...v, classIds: v.audience === 'CLASSES' ? v.classIds : [], studentIds: v.audience === 'STUDENTS' ? v.studentIds : [] }));
/** Who it goes to stays as it was. For someone else, send another. */
export const announcementChangeSchema = z.object({ title: text(120), body: text(5000), expiresOn: optionalDate, tell: flag });

// ---- Payment vouchers ----

export const expenseCategorySchema = z.object({ name: text(60), isActive: z.boolean().default(true) });
export const voucherSchema = z.object({ payee: text(120), payeeDetails: optionalText(200), purpose: text(500), categoryId: z.uuid('Choose what kind of spending this is'), amount, neededOn: optionalDate });
export const voucherAnswerSchema = z.object({ approve: z.boolean(), decision: optionalText(500) }).refine((v) => v.approve || v.decision, { message: 'Say why', path: ['decision'] });
export const voucherPaidSchema = z.object({ paidOn: date.refine((v) => v <= today(), 'This day has not come yet'), method: z.enum(METHODS), reference: optionalText(80), confirmDuplicate: flag })
  .refine((v) => v.method === 'CASH' || v.reference, { message: 'Enter the reference or cheque number', path: ['reference'] });
export const whySchema = z.object({ why: text(300) });
export const spendingQuerySchema = z.object({ from: date, to: date, categoryId: z.uuid().optional(), format, paper: sideways }).refine((v) => v.from <= v.to, { message: 'The first day must come before the last', path: ['to'] });

// ---- Stock and buying ----

const many = whole(1, 1_000_000);
export const stockItemSchema = z.object({ name: text(100), kind: z.enum(Object.keys(STOCK_KINDS) as [StockKind]), unit: text(20), place: optionalText(80), lowAt: whole(0, 1_000_000).default(0), isActive: z.boolean().default(true) });
/** For a count, the quantity is what is really there. For everything else it is how many moved. */
export const stockMoveSchema = z.object({ kind: z.enum(Object.keys(MOVE_KINDS) as [MoveKind]), quantity: whole(0, 1_000_000), departmentId: classId, person: optionalText(120), note: optionalText(300) }).superRefine((v, c) => {
  if (v.kind !== 'COUNTED' && !v.quantity) c.addIssue({ code: 'custom', message: 'At least 1', path: ['quantity'] });
  if (v.kind === 'ISSUED' && !v.departmentId && !v.person) c.addIssue({ code: 'custom', message: 'Choose a department, or say who took it', path: ['person'] });
  if ((v.kind === 'DAMAGED' || v.kind === 'MISSING') && !v.note) c.addIssue({ code: 'custom', message: 'Say what happened', path: ['note'] });
});
export const supplierSchema = z.object({ name: text(120), phone, email: email.nullish().or(z.literal('')).transform((v) => v || null), address: optionalText(200), supplies: optionalText(200), isActive: z.boolean().default(true) });
/** A price may be nothing: gifts and donations are ordered and taken in the same way. */
const price = z.union([z.string(), z.number()]).transform((v) => String(v).replace(/[,\s]/g, '')).pipe(z.string().regex(/^\d{1,7}(\.\d{1,2})?$/, 'Enter a price like 12 or 12.50')).transform((v) => Math.round(Number(v) * 100));
export const orderSchema = z.object({ supplierId: z.uuid('Choose a supplier'), note: optionalText(500), lines: z.array(z.object({ itemId: z.uuid('Choose an item'), quantity: many, price })).min(1, 'Add at least one item').max(60).refine((l) => new Set(l.map((x) => x.itemId)).size === l.length, 'An item is in the list twice') })
  .refine((v) => v.lines.reduce((n, l) => n + l.quantity * l.price, 0) < 2_000_000_000, { message: 'This order is too large', path: ['lines'] });
export const orderAnswerSchema = voucherAnswerSchema;
export const receiveSchema = z.object({ lines: z.array(z.object({ itemId: z.uuid(), quantity: whole(0, 1_000_000) })).min(1).max(60), note: optionalText(300) }).refine((v) => v.lines.some((l) => l.quantity > 0), { message: 'Enter how many came', path: ['lines'] });
export const movesQuerySchema = z.object({ from: date, to: date, itemId: z.uuid().optional(), format }).refine((v) => v.from <= v.to, { message: 'The first day must come before the last', path: ['to'] });
export const stockQuerySchema = z.object({ format });
