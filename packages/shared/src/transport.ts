import type { Scheme } from './daily.js';

export const RUNS = ['MORNING', 'AFTERNOON'] as const;
export type BusRun = (typeof RUNS)[number];
export const RUN_LABELS: Record<BusRun, string> = { MORNING: 'To school', AFTERNOON: 'Going home' };
export const RIDE_STATUSES = ['WAITING', 'ABOARD', 'DELIVERED', 'MISSED', 'RETURNED'] as const;
export type RideStatus = (typeof RIDE_STATUSES)[number];
/** What happened to a child on a trip, in words a parent understands. */
export const rideText = (s: RideStatus, run: BusRun) => ({
  WAITING: run === 'MORNING' ? 'Not picked up yet' : 'Still at school', ABOARD: 'On the bus', DELIVERED: run === 'MORNING' ? 'Arrived at school' : 'Dropped off',
  MISSED: run === 'MORNING' ? 'Not at the stop' : 'Did not take the bus', RETURNED: 'Back at school',
})[s];
/** The steps that make sense from the driver's seat. Going back to waiting undoes a wrong tap. */
export const canRide = (run: BusRun, from: RideStatus, to: RideStatus) => {
  if (to === 'WAITING') return from !== 'WAITING';
  if (from === 'WAITING') return to === 'ABOARD' || to === 'MISSED';
  if (from === 'ABOARD') return to === 'DELIVERED' || (to === 'RETURNED' && run === 'AFTERNOON');
  return false;
};
/** A trip that is still open after this long is reported to the office. */
export const TRIP_HOURS = 3;

export const REQUEST_KINDS = {
  ABSENCE: { label: 'Time off school', dated: true }, EARLY_PICKUP: { label: 'Leave early', dated: true }, OTHER_COLLECTOR: { label: 'Someone else collects', dated: true },
  DOCUMENT: { label: 'Letter or document', dated: false }, OTHER: { label: 'Something else', dated: false },
} as const;
export type RequestKind = keyof typeof REQUEST_KINDS;
export const REQUEST_STATUS = { WAITING: 'Waiting for the school', APPROVED: 'Approved', DECLINED: 'Declined', WITHDRAWN: 'Taken back' } as const;
export type RequestStatus = keyof typeof REQUEST_STATUS;

/** One change in a timetable. Empty means a free place. */
export type LessonChange = { weekday: number; period: string; startsAt: string; from: string | null; to: string | null };

/** Everything the school has approved about one student's results, year by year. */
export type Transcript = {
  student: { id: string; fullName: string; admissionNo: string; dateOfBirth: string | null; sex: 'FEMALE' | 'MALE' | null; admittedOn: string | null; leftOn: string | null; status: string; className: string | null };
  years: { name: string; className: string; terms: { cardId: string; name: string; average: number | null; attendance: { here: number; marked: number } }[]; subjects: { subject: string; results: ({ total: number | null; grade: string | null; remark: string | null } | null)[]; average: number | null }[]; average: number | null }[];
  bands: { grade: string; from: number; remark: string }[]; /** One for each set of rules its marks were graded by. */ keys: { name: string | null; scheme: Scheme }[]; average: number | null;
};
