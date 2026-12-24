/** Students sign in with a username. It is stored as an address under .invalid, a name reserved so that it can never receive mail. */
export const PUPIL_DOMAIN = '@pupil.invalid';
export const usernameOf = (email: string) => (email.endsWith(PUPIL_DOMAIN) ? email.slice(0, -PUPIL_DOMAIN.length) : null);
/** "Nana Akosua Asante-Boateng" becomes nana.boateng. Names without Latin letters fall back to "student". */
export function suggestUsername(fullName: string) {
  const parts = fullName.normalize('NFKD').replace(/[\u0300-\u036f'’.]/g, '').replace(/ɛ/gi, 'e').replace(/ɔ/gi, 'o').replace(/ŋ/gi, 'n').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return [...new Set([parts[0], parts.at(-1)])].filter(Boolean).join('.').slice(0, 40) || 'student';
}

export const QUESTION_TYPES = ['CHOICE', 'TRUE_FALSE', 'SHORT'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
/** Capitals, extra spaces and a full stop at the end do not make an answer wrong. */
export const plainAnswer = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '');
export const isRight = (q: { answers: string[] }, given: string | undefined) => !!given && q.answers.some((a) => plainAnswer(a) === plainAnswer(given));

export const ACTIVITY_KINDS = { CLUB: 'Club', SPORT: 'Sport', TRIP: 'Trip', EVENT: 'Event', PERMISSION: 'Permission' } as const;
export type ActivityKind = keyof typeof ACTIVITY_KINDS;
/** The last day families may answer. Null means any time. */
export const lastDay = (a: { kind: ActivityKind; replyBy: string | null; startsOn: string | null; endsOn: string | null }) =>
  a.replyBy ?? a.endsOn ?? (a.kind === 'TRIP' || a.kind === 'EVENT' ? a.startsOn : null);

type DocumentInfo = { label: string; of: 'student' | 'staff' | 'both'; /** Needs the medical permission as well. */ medical?: boolean; /** Every student should have one on file. */ wanted?: boolean };
export const DOCUMENT_TYPES = {
  BIRTH_CERTIFICATE: { label: 'Birth certificate', of: 'student', wanted: true },
  IMMUNISATION_CARD: { label: 'Immunisation card', of: 'student', medical: true, wanted: true },
  MEDICAL_REPORT: { label: 'Medical report', of: 'student', medical: true },
  PREVIOUS_REPORT: { label: 'Report from previous school', of: 'student' },
  ADMISSION_FORM: { label: 'Admission form', of: 'student' },
  PARENT_ID: { label: 'Parent’s ID card', of: 'student' },
  CV: { label: 'CV', of: 'staff' },
  QUALIFICATION: { label: 'Certificate or degree', of: 'staff' },
  NTC_LICENCE: { label: 'NTC licence', of: 'staff' },
  DRIVERS_LICENCE: { label: 'Driver’s licence', of: 'staff' },
  POLICE_CLEARANCE: { label: 'Police clearance', of: 'staff' },
  FOOD_CERTIFICATE: { label: 'Food handler’s certificate', of: 'staff' },
  FIRST_AID: { label: 'First-aid certificate', of: 'staff' },
  ID_CARD: { label: 'ID card', of: 'staff' },
  OTHER: { label: 'Other', of: 'both' },
} as const satisfies Record<string, DocumentInfo>;
export type DocumentType = keyof typeof DOCUMENT_TYPES;
const types = Object.keys(DOCUMENT_TYPES) as DocumentType[];
const info = (t: DocumentType): DocumentInfo => DOCUMENT_TYPES[t];
export const documentTypesOf = (who: 'student' | 'staff') => types.filter((t) => info(t).of === who || info(t).of === 'both');
export const MEDICAL_DOCUMENTS = types.filter((t) => info(t).medical);
export const WANTED_DOCUMENTS = types.filter((t) => info(t).wanted);
/** Staff papers whose date is not already followed on the staff record. */
export const DATED_DOCUMENTS: DocumentType[] = ['ID_CARD', 'POLICE_CLEARANCE', 'QUALIFICATION', 'OTHER'];
