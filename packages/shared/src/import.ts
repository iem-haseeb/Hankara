/** What a spreadsheet of students can hold. Exports use the same column names, so an exported file can be edited and imported again. */
export const IMPORT_LIMIT = 2000;
export const IMPORT_KEYS = [
  'admissionNo', 'fullName', 'firstName', 'otherNames', 'surname', 'preferredName', 'sex', 'dateOfBirth', 'className', 'admittedOn', 'previousSchool', 'address', 'ghanaPostGps',
  'contact1Name', 'contact1Relationship', 'contact1Phone', 'contact1Email', 'contact2Name', 'contact2Relationship', 'contact2Phone', 'contact2Email',
  'bloodGroup', 'genotype', 'allergies', 'conditions', 'medication', 'dietaryNeeds',
] as const;
export type ImportKey = (typeof IMPORT_KEYS)[number];
type FieldInfo = { label: string; group: 'Student' | 'First contact' | 'Second contact' | 'Medical'; also: string[]; /** Accepted from other people's files, but not in our own. */ importOnly?: boolean };

export const IMPORT_FIELDS: Record<ImportKey, FieldInfo> = {
  admissionNo: { label: 'Admission number', group: 'Student', also: ['admission no', 'adm no', 'student id', 'student number', 'student no', 'pupil id', 'index number', 'reg no', 'registration number', 'id'] },
  fullName: { label: 'Full name', group: 'Student', also: ['name', 'names', 'student name', 'students name', 'pupil name', 'pupils name', 'name of student', 'name of pupil', 'student', 'pupil', 'child name', 'childs name'] },
  firstName: { label: 'First name', group: 'Student', also: ['given name', 'forename'], importOnly: true },
  otherNames: { label: 'Other names', group: 'Student', also: ['middle name', 'middle names', 'other name'], importOnly: true },
  surname: { label: 'Surname', group: 'Student', also: ['last name', 'family name'], importOnly: true },
  preferredName: { label: 'Preferred name', group: 'Student', also: ['known as', 'nickname'] },
  sex: { label: 'Sex', group: 'Student', also: ['gender', 'm f', 'sex m f'] },
  dateOfBirth: { label: 'Date of birth', group: 'Student', also: ['dob', 'd o b', 'birth date', 'birthdate', 'birthday'] },
  className: { label: 'Class', group: 'Student', also: ['class name', 'current class', 'grade', 'form', 'stage'] },
  admittedOn: { label: 'Admission date', group: 'Student', also: ['date of admission', 'date admitted', 'admitted on', 'enrolment date', 'date enrolled'] },
  previousSchool: { label: 'Previous school', group: 'Student', also: ['former school', 'last school', 'last school attended'] },
  address: { label: 'Home address', group: 'Student', also: ['address', 'residential address', 'residence', 'location'] },
  ghanaPostGps: { label: 'GhanaPost GPS', group: 'Student', also: ['ghana post gps', 'gps', 'digital address', 'gps address', 'ghanapost gps address'] },
  contact1Name: { label: 'Contact 1 name', group: 'First contact', also: ['mothers name', 'mother name', 'mother', 'parent name', 'parents name', 'guardian name', 'guardians name', 'parent guardian name', 'parent guardian', 'parent', 'guardian'] },
  contact1Relationship: { label: 'Contact 1 relationship', group: 'First contact', also: ['relationship', 'relation'] },
  contact1Phone: { label: 'Contact 1 phone', group: 'First contact', also: ['mothers phone', 'mother phone', 'mothers contact', 'mothers phone number', 'parent phone', 'parents phone', 'guardian phone', 'parent contact', 'parents contact', 'contact number', 'phone', 'phone number', 'telephone', 'mobile', 'contact', 'whatsapp'] },
  contact1Email: { label: 'Contact 1 email', group: 'First contact', also: ['mothers email', 'mother email', 'parent email', 'guardian email', 'email', 'email address'] },
  contact2Name: { label: 'Contact 2 name', group: 'Second contact', also: ['fathers name', 'father name', 'father', 'emergency contact', 'emergency contact name'] },
  contact2Relationship: { label: 'Contact 2 relationship', group: 'Second contact', also: [] },
  contact2Phone: { label: 'Contact 2 phone', group: 'Second contact', also: ['fathers phone', 'father phone', 'fathers contact', 'fathers phone number', 'emergency phone', 'emergency number', 'emergency contact number'] },
  contact2Email: { label: 'Contact 2 email', group: 'Second contact', also: ['fathers email', 'father email'] },
  bloodGroup: { label: 'Blood group', group: 'Medical', also: ['blood type'] },
  genotype: { label: 'Genotype', group: 'Medical', also: ['sickling', 'sickle cell', 'sickle cell genotype', 'hb genotype'] },
  allergies: { label: 'Allergies', group: 'Medical', also: ['allergy'] },
  conditions: { label: 'Medical conditions', group: 'Medical', also: ['medical condition', 'health conditions', 'medical information', 'health issues'] },
  medication: { label: 'Medication', group: 'Medical', also: ['medicine', 'medicines'] },
  dietaryNeeds: { label: 'Dietary needs', group: 'Medical', also: ['diet', 'dietary requirements'] },
};
/** Accents and punctuation do not matter: "Mother's Name" and "mothers name" are the same heading. */
const plain = (s: string) => s.normalize('NFKD').replace(/['’`\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const KNOWN = new Map(IMPORT_KEYS.flatMap((k) => [IMPORT_FIELDS[k].label, ...IMPORT_FIELDS[k].also].map((n) => [plain(n), k] as const)));

export type Mapping = (ImportKey | null)[];
/** One entry per column. Each kind of information is taken from one column only: the first that fits. */
export function guessMapping(headers: string[]): Mapping {
  const used = new Set<ImportKey>();
  return headers.map((h) => {
    const key = KNOWN.get(plain(h));
    if (!key || used.has(key)) return null;
    used.add(key);
    return key;
  });
}
/** Files often start with a title or a blank line. The heading row is the one with the most headings we know. */
export function findHeaderRow(rows: string[][]): number {
  let best = 0, most = 0;
  rows.slice(0, 15).forEach((r, i) => {
    const known = guessMapping(r).filter(Boolean).length;
    if (known > most) { best = i; most = known; }
  });
  return most ? best : Math.max(0, rows.findIndex((r) => r.filter(Boolean).length > 1));
}
export type ImportRow = { row: number; values: Partial<Record<ImportKey, string>> };
export function applyMapping(headers: string[], mapping: Mapping, rows: { row: number; cells: string[] }[]): ImportRow[] {
  const implied: ImportRow['values'] = {};
  for (const n of [1, 2] as const) {
    if (mapping.includes(`contact${n}Relationship`)) continue;
    const heading = plain(headers[mapping.indexOf(`contact${n}Name`)] ?? headers[mapping.indexOf(`contact${n}Phone`)] ?? '');
    const who = /\bmothers?\b/.test(heading) ? 'Mother' : /\bfathers?\b/.test(heading) ? 'Father' : null;
    if (who) implied[`contact${n}Relationship`] = who;
  }
  return rows.map(({ row, cells }) => {
    const values: ImportRow['values'] = { ...implied };
    mapping.forEach((key, i) => { const v = cells[i]?.trim(); if (key && v) values[key] = v; });
    return { row, values };
  });
}

/** One way of writing every number, so the same person is recognised and messages can be sent later. Excel often drops the first 0. */
export function normalisePhone(input: string): string | null {
  let d = input.trim().replace(/[\s().-]/g, '');
  if (d.startsWith('00')) d = `+${d.slice(2)}`;
  if (/^0[235]\d{8}$/.test(d)) return `+233${d.slice(1)}`;
  if (/^[235]\d{8}$/.test(d)) return `+233${d}`;
  if (/^\+?2330?[235]\d{8}$/.test(d)) return `+233${d.slice(-9)}`;
  return /^\+(?!233)[1-9]\d{7,14}$/.test(d) ? d : null;
}
/** +233244123456 is written 024 412 3456 in Ghana. */
export const showPhone = (p: string) => (/^\+233\d{9}$/.test(p) ? `0${p.slice(4, 6)} ${p.slice(6, 9)} ${p.slice(9)}` : p);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Day first, as written in Ghana. Gives an ISO date, or null when it cannot be sure. */
export function parseDate(input: string): string | null {
  const s = input.trim();
  let y: number, m: number, d: number;
  let x: RegExpMatchArray | null;
  if ((x = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/))) [y, m, d] = [+x[1]!, +x[2]!, +x[3]!];
  else if ((x = s.match(/^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4})$/))) [d, m, y] = [+x[1]!, +x[2]!, +x[3]!];
  else if ((x = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[ \-/]([a-z]{3,9})\.?,?[ \-/](\d{4})$/i))) [d, m, y] = [+x[1]!, MONTHS.indexOf(x[2]!.slice(0, 3).toLowerCase()) + 1, +x[3]!];
  else return null;
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? at.toISOString().slice(0, 10) : null;
}
export function parseSex(input: string): 'FEMALE' | 'MALE' | null {
  const s = plain(input);
  return ['f', 'female', 'girl'].includes(s) ? 'FEMALE' : ['m', 'male', 'boy'].includes(s) ? 'MALE' : null;
}

export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
/** Sickle-cell genotype. Often written in the blood group box by mistake, but it is a different thing. */
export const GENOTYPES = ['AA', 'AS', 'SS', 'AC', 'SC', 'CC'] as const;
/** Reads "O positive", "o+ve", "Group AB Rh -". Gives null when the plus or minus is missing: half a blood group must not look like a whole one. */
export function parseBloodGroup(input: string): (typeof BLOOD_GROUPS)[number] | null {
  const s = input.toUpperCase().replace(/[−–—]/g, '-').replace(/\b(BLOOD|GROUP|TYPE|RHESUS|RH)\b/g, '').replace(/POSITIVE|POS\b|\+\s*VE/g, '+').replace(/NEGATIVE|NEG\b|-\s*VE/g, '-').replace(/\s/g, '').replace(/^0/, 'O');
  return BLOOD_GROUPS.find((g) => g === s) ?? null;
}
export const parseGenotype = (input: string) => GENOTYPES.find((g) => g === input.toUpperCase().replace(/[^A-Z]/g, '')) ?? null;
