/** What a register can say about one child on one day. Present and late both count as being at school. */
export const ATTENDANCE = {
  P: { label: 'Present', here: true }, L: { label: 'Late', here: true }, A: { label: 'Absent', here: false },
  I: { label: 'Ill', here: false }, E: { label: 'Excused', here: false },
} as const;
export type AttendanceCode = keyof typeof ATTENDANCE;
export const CODES = Object.keys(ATTENDANCE) as [AttendanceCode, ...AttendanceCode[]];
export type Counts = Record<AttendanceCode, number>;
export const noCounts = (): Counts => ({ P: 0, L: 0, A: 0, I: 0, E: 0 });
export const daysHere = (c: Counts) => c.P + c.L;
export const daysMarked = (c: Counts) => c.P + c.L + c.A + c.I + c.E;
/** Days at school out of days marked, with one decimal and never rounded up. Null when nothing is marked yet. */
export const attendanceRate = (c: Counts) => (daysMarked(c) ? Math.floor((daysHere(c) / daysMarked(c)) * 1000) / 10 : null);
/** One missed day in the first week is no pattern, so nobody is flagged before this many days. */
export const FLAG_AFTER = 5;

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
/** 1 is Monday and 7 is Sunday. */
export const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay() || 7;

export type AttendanceRules = { dueAt: string; flagBelow: number; tellParents: boolean; schoolDays: number[]; staffStartAt: string };
export const DEFAULT_ATTENDANCE: AttendanceRules = { dueAt: '09:00', flagBelow: 90, tellParents: true, schoolDays: [1, 2, 3, 4, 5], staffStartAt: '07:30' };

export const STAFF_AWAY = { LEAVE: 'On leave', SICK: 'Sick', DUTY: 'Away on school duty', ABSENT: 'Absent' } as const;
export type StaffAway = keyof typeof STAFF_AWAY;

// ---- Marks and report cards ----

export type Band = { grade: string; from: number; remark: string };
/** How a total is made and graded. */
export type Scheme = { classWeight: number; bands: Band[] };
/** A subject taught to the OIC or GES curriculum follows that curriculum's own rules, when the school has set them. */
export type Grading = Scheme & { ratings: string[]; showPosition: boolean; showAverage: boolean; curricula: Partial<Record<Curriculum, Scheme>> };
export const schemeFor = (g: Scheme & { curricula?: Grading['curricula'] }, c: Curriculum | null | undefined): Scheme => (c && g.curricula?.[c]) || g;
/** A starting point only. The school confirms or changes it under Results, Grading. */
export const DEFAULT_GRADING: Grading = {
  classWeight: 50, showPosition: false, showAverage: true, curricula: {},
  bands: [
    { grade: 'A', from: 80, remark: 'Excellent' }, { grade: 'B', from: 70, remark: 'Very good' }, { grade: 'C', from: 60, remark: 'Good' },
    { grade: 'D', from: 50, remark: 'Fair' }, { grade: 'E', from: 40, remark: 'Pass' }, { grade: 'F', from: 0, remark: 'Needs help' },
  ],
  ratings: ['Doing very well', 'On track', 'Getting there', 'Just starting'],
};
/** Both scores are out of 100. No total until every part that counts is in. */
export function totalScore(s: { classScore: number | null; examScore: number | null }, classWeight: number): number | null {
  if ((classWeight > 0 && s.classScore === null) || (classWeight < 100 && s.examScore === null)) return null;
  return Math.round(((s.classScore ?? 0) * classWeight + (s.examScore ?? 0) * (100 - classWeight)) / 100);
}
export const bandOf = (total: number, bands: Band[]) => [...bands].sort((a, b) => b.from - a.from).find((b) => total >= b.from) ?? null;
/** Equal totals share a place, and the next place is skipped: 1, 2, 2, 4. */
export const placeOf = (score: number, all: number[]) => all.filter((x) => x > score).length + 1;
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th')}`;

export const COMMENTS = { conduct: 'Conduct', attitude: 'Attitude', interest: 'Interest', teacherRemark: 'Class teacher’s remark', headRemark: 'Headteacher’s remark' } as const;
export type CommentKind = keyof typeof COMMENTS;
export const COMMENT_KINDS = Object.keys(COMMENTS) as [CommentKind, ...CommentKind[]];
export const GRADE_TYPES = { SCORE: 'Marks and grades', RATING: 'A rating in words' } as const;
export type GradeType = keyof typeof GRADE_TYPES;

/** A report card exactly as it was approved. Later changes to classes, grades or names do not alter it. */
export type IssuedCard = {
  school: { name: string; motto: string | null; address: string | null; phone: string | null; email: string | null };
  student: { id: string; fullName: string; admissionNo: string }; className: string; term: string; year: string; termEnds: string; nextTerm: string | null;
  subjects: { subject: string; teacher: string | null; classScore: number | null; examScore: number | null; total: number | null; grade: string | null; remark: string | null; place: number | null; comment: string | null; /** Not on cards from before the school had separate rules. */ curriculum?: Curriculum | null }[];
  average: number | null; place: number | null; classSize: number; grading: Scheme & { curricula?: Grading['curricula'] }; attendance: { here: number; marked: number };
  comments: Record<CommentKind, string | null>; teachers: string[]; approvedBy: string; approvedOn: string;
};

// ---- Timetable ----

export const CURRICULA = ['OIC', 'GES'] as const;
export const CURRICULUM_NAMES = { OIC: 'Oxford International (OIC)', GES: 'Ghana Education Service (GES)' } as const;
/** Something to start from when a school sets up the GES rules: the five levels of the standards-based curriculum. The school checks them. */
export const GES_EXAMPLE: Scheme = { classWeight: 50, bands: [{ grade: 'HP', from: 80, remark: 'Highly proficient' }, { grade: 'P', from: 68, remark: 'Proficient' }, { grade: 'AP', from: 54, remark: 'Approaching proficiency' }, { grade: 'D', from: 40, remark: 'Developing' }, { grade: 'E', from: 0, remark: 'Emerging' }] };
/** One line per set of rules that a card used. */
export const gradeKey = (c: { subjects: { total: number | null; curriculum?: Curriculum | null }[]; grading: Scheme & { curricula?: Grading['curricula'] } }): { name: string | null; scheme: Scheme }[] => {
  const used = new Set(c.subjects.filter((x) => x.total !== null).map((x) => (x.curriculum && c.grading.curricula?.[x.curriculum] ? x.curriculum : null)));
  if (!used.size) return [{ name: null, scheme: c.grading }];
  return [...(used.has(null) ? [{ name: used.size > 1 ? 'Other subjects' : null, scheme: c.grading as Scheme }] : []), ...CURRICULA.filter((k) => used.has(k)).map((k) => ({ name: k as string, scheme: c.grading.curricula![k]! }))];
};
export const bandText = (bands: Band[]) => bands.map((b, i) => `${b.grade} ${b.from}–${i ? bands[i - 1]!.from - 1 : 100} ${b.remark}`).join(' · ');
export type Curriculum = (typeof CURRICULA)[number];
export type PeriodSlot = { name: string; startsAt: string; endsAt: string; isBreak: boolean };
export const DEFAULT_PERIODS: PeriodSlot[] = [
  { name: 'Assembly', startsAt: '07:45', endsAt: '08:00', isBreak: true }, { name: 'Period 1', startsAt: '08:00', endsAt: '08:50', isBreak: false },
  { name: 'Period 2', startsAt: '08:50', endsAt: '09:40', isBreak: false }, { name: 'Snack', startsAt: '09:40', endsAt: '10:00', isBreak: true },
  { name: 'Period 3', startsAt: '10:00', endsAt: '10:50', isBreak: false }, { name: 'Period 4', startsAt: '10:50', endsAt: '11:40', isBreak: false },
  { name: 'Lunch', startsAt: '11:40', endsAt: '12:30', isBreak: true }, { name: 'Period 5', startsAt: '12:30', endsAt: '13:20', isBreak: false },
  { name: 'Period 6', startsAt: '13:20', endsAt: '14:10', isBreak: false },
];
