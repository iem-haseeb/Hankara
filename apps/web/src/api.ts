import type { ActivityKind, Permission, PersonInput, QuestionType, Role, StaffInput, BusRun, RideStatus } from '@hankra/shared';
import { QueryClient, useMutation, useQuery } from '@tanstack/react-query';
import { lastActive, tabs, usePrefs, type Brand } from './state';

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly fields: Record<string, string> = {}, readonly code?: string) { super(message); }
}

const parse = (text: string) => { try { return JSON.parse(text); } catch { return undefined; } };

export async function api<T = void>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const file = body instanceof Blob;
  if (body !== undefined) headers['Content-Type'] = file ? body.type || 'application/octet-stream' : 'application/json';
  // Refreshes on an unattended screen must not keep the session alive.
  if (method === 'GET' && Date.now() - lastActive() > 60_000) headers['X-Background'] = '1';
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : file ? body : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'No connection. Check your internet and try again.');
  }
  // An answer cut off halfway (page change, lost signal) is a failure, not an empty success.
  const text = await res.text().catch(() => { throw new ApiError(0, 'No connection. Check your internet and try again.'); });
  const data = parse(text);
  if (res.ok) return data as T;
  if (data?.code === 'SESSION_IDLE') sessionStorage.setItem('hankra.idle', '1');
  const message = res.status === 429 ? (data?.message?.startsWith('Too many') ? data.message : 'Too many attempts. Wait a minute and try again.')
    : res.status === 413 ? 'That file is too large.' : data?.message;
  throw new ApiError(res.status, message ?? 'Something went wrong. Please try again.', data?.fields, data?.code);
}

export const queryClient: QueryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500) } },
});
const recheck = () => queryClient.invalidateQueries({ queryKey: ['me'] });
// If a session ends or access changes mid-use, re-check who we are; the app then shows the right screen.
queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== 'updated' || event.action.type !== 'error' || event.query.queryKey[0] === 'me') return;
  const e = event.action.error;
  if (e instanceof ApiError && (e.status === 401 || e.status === 403)) void recheck();
});

export const useGet = <T,>(path: string, o: { enabled?: boolean; every?: number } = {}) =>
  useQuery<T>({ queryKey: [path], queryFn: () => api<T>('GET', path), enabled: o.enabled ?? true, refetchInterval: o.every });

/** Runs a change, then refreshes everything on screen. */
export function useSend<T = void, V = void>(fn: (v: V) => Promise<T>, onDone?: (result: T) => void) {
  return useMutation<T, Error, V>({
    mutationFn: fn,
    onSuccess: async (result) => { onDone?.(result); await queryClient.invalidateQueries(); },
    onError: (e) => { if (e instanceof ApiError && e.status === 401) void recheck(); },
  });
}

/** After signing in or out, or changing school: nothing from before may stay in memory, here or in other tabs. */
export function startAfresh(tellOthers = true) {
  if (tellOthers) tabs.postMessage('changed');
  location.assign('/');
}
// Except on a page opened from an email: reloading it would lose the one-time link.
tabs.onmessage = () => { if (!/invite|reset/.test(location.pathname)) startAfresh(false); };

export type School = { id: string; name: string; slug: string };
export type Me = {
  email: string; fullName: string; phone: string | null; mfa: 'ok' | 'verify' | 'setup'; mfaEnabled: boolean; mfaMethod: 'APP' | 'EMAIL'; mfaRequired: boolean;
  emailCodesAllowed: boolean; trustedDeviceDays: number; idleMinutes: number | null; branding: Brand; isPlatformAdmin: boolean;
  schools: School[]; school: School | null; membershipId: string | null; /** Set when the person signed in is a student. */ studentId: string | null; roles: Role[]; permissions: Permission[]; grantableRoles: Role[];
};
export const useMe = () => useQuery<Me | null>({
  queryKey: ['me'],
  queryFn: async () => {
    try {
      const me = await api<Me>('GET', '/auth/me');
      // Remembered, so the sign-in page still looks like their school after they leave.
      if (me.school) usePrefs.getState().setBrand(me.branding);
      return me;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    }
  },
});
/** For screens inside the signed-in layout, where the person is always known. */
export function useCurrent() {
  const me = useMe().data;
  if (!me) throw new Error('Not signed in');
  return { me, can: (...p: Permission[]) => p.some((x) => me.permissions.includes(x)) };
}

export type Person = { id: string; fullName: string; email: string; phone: string | null; roles: Role[]; status: 'INVITED' | 'ACTIVE' | 'DEACTIVATED'; mfaEnabled: boolean; classIds: string[]; canManage: boolean; photoId: string | null; jobTitle: string | null };
export type SchoolClass = { id: string; name: string; level: number; isActive: boolean; teachers: string[] };
export type Term = { id: string; name: string; startsOn: string; endsOn: string; isCurrent: boolean };
export type Year = Term & { terms: Term[] };
export type StudentStatus = 'ACTIVE' | 'WITHDRAWN' | 'TRANSFERRED' | 'GRADUATED';
type Named = { id: string; name: string };
export type Student = {
  id: string; admissionNo: string; fullName: string; preferredName: string | null; class: Named | null; status: StudentStatus; photoId: string | null;
  contact: { fullName: string; relationship: string; phone: string | null } | null;
  /** How many papers the school asks for are not on file. Null when that is not theirs to see. */
  missingDocuments: number | null;
};
export type NewSignIn = { id: string; fullName: string; username: string; password: string };
export type StudentContact = { id: string; fullName: string; phone: string | null; altPhone: string | null; email: string | null; relationship: string; livesWith: boolean; isEmergency: boolean; mayCollect: boolean; sharedWith: string[] };
export type StudentRecord = Omit<Student, 'contact' | 'missingDocuments'> & {
  sex: 'FEMALE' | 'MALE' | null; dateOfBirth: string | null; teachers: string[]; admittedOn: string | null; leftOn: string | null;
  /** Null for teachers and parents. */
  office: {
    address: string | null; ghanaPostGps: string | null; previousSchool: string | null; contacts: StudentContact[];
    guardians: { membershipId: string; fullName: string; email: string; relationship: string; status: Person['status'] }[];
    siblings: { id: string; fullName: string; className: string | null; status: StudentStatus }[];
    history: { id: string; type: string; on: string; year: string | null; from: string | null; to: string | null; note: string | null; by: string | null }[];
  } | null;
};
/** The photo's own id is in the address, so a new photo shows at once. */
export const photoUrl = (s: { id: string; photoId: string | null }) => (s.photoId ? `/api/students/${s.id}/photo?v=${s.photoId}` : null);

export const personPhoto = (p: { id: string; photoId: string | null }) => (p.photoId ? `/api/people/${p.id}/photo?v=${p.photoId}` : null);

export type Teacher = { id: string; fullName: string; photoId: string | null; jobTitle: string | null };
export type Profile = {
  id: string; fullName: string; photoId: string | null; roles: Role[]; jobTitle: string | null; about: string | null; isSelf: boolean;
  classes: Named[]; courses: { id: string; classId: string; className: string; subject: string }[];
  /** Each part is null when the person looking may not see it. */
  contact: { email: string; phone: string | null; status: Person['status']; joinedOn: string | null } | null;
  personal: PersonInput | null; staff: (StaffInput & { department: string | null }) | null;
  children: { list: { id: string; fullName: string; relationship: string; className: string | null; status: StudentStatus; photoId: string | null }[]; otherPhone: string | null } | null;
  canEdit: { personal: boolean; staff: boolean };
};
export type ClassSummary = { id: string; name: string; mine: boolean; students: number | null; subjects: number; teachers: Teacher[] };
export type ClassPage = {
  id: string; name: string; isActive: boolean; teachers: Teacher[]; wholeClass: boolean;
  courses: { id: string; subjectId: string; subject: string; teacher: Teacher | null; canOpen: boolean }[];
  students: { id: string; fullName: string; admissionNo: string; photoId: string | null }[];
};

export type LearningKind = 'LESSON' | 'HOMEWORK' | 'QUIZ';
/** The right answers stay null for families until the quiz has closed. */
export type Question = { id: string; type: QuestionType; text: string; options: string[]; points: number; answers: string[] | null; right: number | null };
export type LearningFile = { id: string; name: string; contentType: string; size: number };
export type Course = { id: string; classId: string; className: string; subject: string; teacher: string | null };
type Item = { id: string; kind: LearningKind; title: string; dueOn: string | null; maxMark: number | null; publishedAt: string | null };
export type CourseItem = Item & { published: boolean; term: string; files: number; handedIn: number; toMark: number; marked: number; seen: number };
type Result = { submittedAt: string | null; mark: number | null; feedback: string | null; markedAt: string | null };
export type Work = Result & { id: string; fullName: string; text: string | null; answers: Record<string, string> | null; files: LearningFile[]; submittedBy: string | null; markedBy: string | null };
export type ItemPage = Item & {
  body: string | null; published: boolean; authorName: string | null; files: LearningFile[]; course: { id: string; subject: string; classId: string; className: string }; canEdit: boolean; over: boolean; questions: Question[];
  children: (Work & { canHandIn: boolean; canAnswer: boolean })[]; students: (Work & { photoId: string | null; moved: boolean; seen: boolean })[] | null;
};
export type ChildLearning = { id: string; fullName: string; className: string | null; family: boolean; items: (Item & Result & { subject: string; files: number; isNew: boolean })[] };

type ReplyStatus = 'ASKED' | 'YES' | 'NO' | null;
export type ActivityChild = { id: string; fullName: string; status: ReplyStatus; note: string | null; by: string | null; at: string | null; stale: boolean; waiting: boolean };
export type Activity = {
  id: string; kind: ActivityKind; name: string; details: string | null; place: string | null; timetable: string | null; startsOn: string | null; endsOn: string | null; replyBy: string | null; capacity: number | null;
  askAll: boolean; closed: boolean; open: boolean; leader: { id: string; fullName: string } | null; classes: Named[]; children: ActivityChild[];
  /** Null for families. */
  staff: { yes: number; no: number; asked: number; invited: number } | null;
};
export type ActivityPage = Omit<Activity, 'children'> & { canEdit: boolean; files: LearningFile[]; children: (ActivityChild & { files: LearningFile[] })[]; answers: (Omit<ActivityChild, 'waiting'> & { className: string | null; onPaper: boolean; files: LearningFile[]; seenAt: string | null; canSee: boolean })[] | null };

export type BusRide = { tripId: string; date: string; run: BusRun; status: RideStatus; text: string; stop: string; dueAt: string | null; aboardAt: string | null; doneAt: string | null; handedTo: string | null; running: boolean; delay: { minutes: number; why: string | null } | null };
/** How one child goes to school and back. */
export type Bus = { route: string; stop: string; vehicle: string | null; driver: string | null; driverPhone: string | null; morningAt: string | null; afternoonAt: string | null; morning: boolean; afternoon: boolean; today: BusRide[]; past: BusRide[]; off: { date: string; run: BusRun }[] };

/** Fetched rather than linked, so a refusal shows as a message and not as a broken page. */
export async function download(path: string, name?: string) {
  const res = await fetch(`/api${path}`).catch(() => { throw new ApiError(0, 'No connection. Check your internet and try again.'); });
  if (!res.ok) throw new ApiError(res.status, parse(await res.text())?.message ?? 'The download failed. Please try again.');
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name ?? /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'students' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
