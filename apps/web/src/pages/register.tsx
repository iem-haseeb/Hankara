import { ATTENDANCE, CODES, type AttendanceCode } from '@hankra/shared';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Link, useParams } from 'react-router';
import { photoUrl, queryClient, useCurrent, useGet } from '../api';
import { draftKey, sendDraft, useDrafts, type Draft, type Mark } from '../drafts';
import { ActionBar, Avatar, Button, Card, ErrorNote, Field, linkStyle, Notice, Page, showTime, Skeleton } from '../ui';
import { Code, codeFill, longDate, toldText, type Told } from './attendance-parts';

type Register = {
  classId: string; className: string; date: string; today: string; dueAt: string; tellParents: boolean; closed: string | null; canMark: boolean; version: number;
  sentAt: string | null; sentBy: string | null; changedAt: string | null; changedBy: string | null;
  students: { id: string; fullName: string; photoId: string | null; code: AttendanceCode | null; note: string | null; told: Told | null }[];
};
export const useOnline = () => useSyncExternalStore((f) => { addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f); }; }, () => navigator.onLine);

export function RegisterPage() {
  const { classId, date } = useParams() as { classId: string; date: string };
  const q = useGet<Register>(`/attendance/registers/${classId}/${date}`);
  if (!q.data) return <Page title="Register">{q.error ? <ErrorNote error={q.error} /> : <Card flush><Skeleton rows={8} /></Card>}</Page>;
  return <Marking key={`${classId}|${date}`} r={q.data} />;
}

function Marking({ r }: { r: Register }) {
  const { me } = useCurrent();
  const online = useOnline();
  const key = draftKey(me.membershipId!, r.classId, r.date);
  const draft = useDrafts((s) => s.all[key]);
  const { put, drop } = useDrafts.getState();
  const [busy, setBusy] = useState(false);
  const [noteFor, setNoteFor] = useState<string | null>(null);

  // What the school has, or for a new register what the family said ahead of time.
  const start: Record<string, Mark> = Object.fromEntries(r.students.flatMap((s): [string, Mark][] => (s.code ? [[s.id, { code: s.code, note: s.note }]] : s.told && !r.sentAt ? [[s.id, { code: s.told.ill ? 'I' : 'E', note: null }]] : [])));
  const marks = draft?.marks ?? start;
  const done = r.students.filter((s) => marks[s.id]).length, total = r.students.length;
  const changed = r.students.filter((s) => (marks[s.id]?.code ?? null) !== s.code || (marks[s.id]?.note ?? null) !== s.note).length;
  const alerts = r.students.filter((s) => marks[s.id]?.code === 'A' && s.code !== 'A').length;
  const counts = CODES.map((c) => ({ c, n: r.students.filter((s) => marks[s.id]?.code === c).length }));

  const save = (next: Record<string, Mark>) => put({ who: me.membershipId!, classId: r.classId, className: r.className, date: r.date, version: draft?.version ?? r.version, marks: next, send: false, problem: null, at: Date.now() });
  const mark = (id: string, code: AttendanceCode) => save({ ...marks, [id]: { code, note: marks[id]?.note ?? null } });
  // Someone else changed it and nothing here is worth keeping: follow the school's copy.
  useEffect(() => { if (draft && !draft.send && !draft.problem && draft.version === r.version && !changed && r.sentAt) drop(key); }, [draft, changed, r.version, r.sentAt, key, drop]);

  const send = async () => {
    const list = Object.fromEntries(r.students.map((s) => [s.id, marks[s.id]!]));
    const d: Draft = { who: me.membershipId!, classId: r.classId, className: r.className, date: r.date, version: draft?.version ?? r.version, marks: list, send: true, problem: null, at: Date.now() };
    setBusy(true);
    await sendDraft(d);
    setBusy(false);
  };
  const waiting = !!draft?.send && !busy;

  return (
    <Page title={`${r.className} register`} intro={`${longDate(r.date)}${r.sentAt ? '' : ` · Due ${r.dueAt}`}`}>
      {r.closed && <Notice>{r.closed}. No register is needed.</Notice>}
      {!online && r.canMark && <Notice>Weak signal. What you mark is saved on this phone, and sends when the connection returns. Keep this page open.</Notice>}
      {waiting && online && <Notice>Saved on this phone. Still trying to send.</Notice>}
      {draft?.problem && <div className="space-y-2"><ErrorNote error={new Error(`Not sent. ${draft.problem}`)} />
        <Button look="secondary" onClick={() => { drop(key); void queryClient.invalidateQueries(); }}>Start again from the school’s copy</Button></div>}
      {r.sentAt && <p className="text-sm text-soft">Sent {showTime(r.sentAt)} by {r.sentBy}{r.changedAt && <>. Last changed {showTime(r.changedAt)} by {r.changedBy}</>}.</p>}

      {!total ? <Card><p className="text-soft">There are no students in this class yet.</p></Card> : <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-live="polite">{counts.map(({ c, n }) => <span key={c}><strong>{n}</strong> <span className="text-soft">{ATTENDANCE[c].label.toLowerCase()}</span></span>)}</p>
          {r.canMark && done < total && <Button look="secondary" onClick={() => save({ ...Object.fromEntries(r.students.map((s) => [s.id, { code: 'P' as const, note: null }])), ...marks })}>{done ? 'Everyone else is present' : 'Everyone is present'}</Button>}
        </div>
        <Card flush><ul className="divide-y divide-line">{r.students.map((s) => {
          const m = marks[s.id];
          return (
            <li key={s.id} className="grid gap-x-4 gap-y-2.5 px-4 py-3 sm:px-5 md:grid-cols-[1fr_auto] md:items-center">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar name={s.fullName} photo={photoUrl(s)} />
                <div className="min-w-0"><p className="font-semibold break-words">{s.fullName}</p>
                  {s.told && <p className="text-sm text-soft">{toldText(s.told)}</p>}
                  {m && m.code !== 'P' && r.canMark && noteFor !== s.id && <button type="button" onClick={() => setNoteFor(s.id)} className="min-h-11 lg:min-h-8 text-left text-sm text-brand-ink underline underline-offset-4">{m.note ?? (m.code === 'A' && !s.told ? 'No reason from home. Add a note' : 'Add a note')}</button>}
                  {!r.canMark && s.note && <p className="text-sm text-soft">{s.note}</p>}
                </div>
              </div>
              {r.canMark ? (
                <div role="group" aria-label={s.fullName} className="grid grid-cols-5 gap-1.5 md:grid-cols-[repeat(5,3.5rem)]">{CODES.map((c) => (
                  <button key={c} type="button" aria-pressed={m?.code === c} aria-label={ATTENDANCE[c].label} onClick={() => mark(s.id, c)}
                    className={`flex h-12 flex-col items-center justify-center rounded-xl border font-bold leading-none ${m?.code === c ? codeFill[c] : 'border-line bg-surface hover:bg-page'}`}>{c}<span className="mt-1 text-[10px] font-medium" aria-hidden>{ATTENDANCE[c].label}</span></button>
                ))}</div>
              ) : <span className="max-md:pl-12">{s.code ? <Code code={s.code} /> : <span className="text-soft">Not marked</span>}</span>}
              {noteFor === s.id && m && <form className="flex items-end gap-2 md:col-span-2" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get('note')).trim(); save({ ...marks, [s.id]: { ...m, note: v || null } }); setNoteFor(null); }}>
                <div className="flex-1"><Field label={`Note about ${s.fullName}`} name="note" defaultValue={m.note ?? ''} maxLength={200} autoFocus /></div><Button type="submit" look="secondary">Done</Button>
              </form>}
            </li>
          );
        })}</ul></Card>

        {r.canMark ? (
          <ActionBar>
            <p className="min-w-0 flex-1 text-sm">{waiting ? 'Waiting for a signal to send.' : done < total ? `${done} of ${total} marked` : r.sentAt && !changed ? 'The school has this register.' : r.tellParents && alerts ? `Parents of ${alerts} absent ${alerts === 1 ? 'child' : 'children'} get an alert when you send.` : 'Ready to send.'}</p>
            <Button className="max-sm:w-full" busy={busy} disabled={done < total || (!!r.sentAt && !changed) || waiting} onClick={send}>{r.sentAt ? 'Send changes' : `Send register (${done} of ${total})`}</Button>
          </ActionBar>
        ) : !r.closed && <p className="text-sm text-soft">{r.date > r.today ? 'This day has not come yet.' : 'The class teacher and the Headteacher can change this register.'}</p>}
      </>}
      <p><Link className={linkStyle} to={`/attendance?day=${r.date}`}>All registers of this day</Link></p>
    </Page>
  );
}
