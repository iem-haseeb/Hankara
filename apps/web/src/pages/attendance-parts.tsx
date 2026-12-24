import { ATTENDANCE, CODES, WEEKDAYS, weekdayOf, type AttendanceCode, type Counts } from '@hankra/shared';
import { useState } from 'react';
import { api, useSend } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, ErrorNote, Field, showDate, Tick } from '../ui';
import { Split } from './figures';
import { FormDialog } from './parts';

export type Told = { id: string; startsOn: string; endsOn: string; ill: boolean; reason: string | null; by: string };
export type Rate = { counts: Counts; here: number; marked: number; rate: number | null; low: boolean };
export type ChildAttendance = Rate & { id: string; fullName: string; photoId: string | null; className: string | null; term: string | null; flagBelow: number; days: { date: string; code: AttendanceCode; note: string | null }[]; coming: Told[]; canTell: boolean };

export const codeTone = { P: 'green', L: 'gold', A: 'red', I: 'plain', E: 'plain' } as const;
/** Pressed looks for the buttons in the register. The letter is always there, so colour is never the only sign. */
export const codeFill: Record<AttendanceCode, string> = { P: 'border-brand bg-brand text-on-brand', L: 'border-warn bg-warn text-on-warn', A: 'border-danger bg-danger text-surface', I: 'border-ink bg-ink text-surface', E: 'border-ink bg-ink text-surface' };
/** The same five, as a quiet fill for bars and calendars. */
export const codeBar: Record<AttendanceCode, string> = { P: 'bg-mark', L: 'bg-warn', A: 'bg-danger', I: 'bg-ink/70', E: 'bg-ink/35' };
export const CodeBar = ({ counts, thick }: { counts: Counts; thick?: boolean }) => <Split thick={thick} parts={CODES.map((c) => ({ n: counts[c], className: codeBar[c], label: ATTENDANCE[c].label.toLowerCase() }))} />;
export const CodeKey = () => <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-soft">{CODES.map((c) => <span key={c} className="flex items-center gap-1.5"><span aria-hidden className={`size-3 rounded ${codeBar[c]}`} />{ATTENDANCE[c].label}</span>)}</p>;
export const Code = ({ code }: { code: AttendanceCode }) => <Badge tone={codeTone[code]}>{ATTENDANCE[code].label}</Badge>;
export const longDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
export const shortDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
export const thisDay = () => new Date().toISOString().slice(0, 10);
export const between = (a: string, b: string) => (a === b ? shortDay(a) : `${shortDay(a)} to ${shortDay(b)}`);
export const toldText = (t: Told) => `${t.by}: ${t.ill ? 'ill' : 'away'}${t.reason ? `, ${t.reason}` : ''}`;

export function CountLine({ counts }: { counts: Counts }) {
  return <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-soft">{CODES.filter((c) => counts[c]).map((c) => <span key={c}><strong className="text-ink">{counts[c]}</strong> {ATTENDANCE[c].label.toLowerCase()}</span>)}</span>;
}
/** How much of the time a child is at school, against the school's limit. */
export function RateBar({ r, flagBelow }: { r: Rate; flagBelow: number }) {
  if (r.rate === null) return <p className="text-soft">No registers yet this term.</p>;
  return (
    <div>
      <p className="flex flex-wrap items-baseline gap-x-3"><strong className="font-display text-3xl">{r.rate}%</strong><span className="text-soft">at school {r.here} of {r.marked} days</span>{r.low && <Badge tone="red">Below {flagBelow}%</Badge>}</p>
      <div className="mt-2 flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden><div className={`rounded-full ${r.low ? 'bg-danger' : 'bg-mark'}`} style={{ width: `${r.rate}%` }} /><div className="flex-1 rounded-full bg-line" /></div>
      <div className="mt-2"><CountLine counts={r.counts} /></div>
    </div>
  );
}

export function TellSchool({ child, onClose }: { child: { id: string; fullName: string }; onClose: () => void }) {
  return (
    <FormDialog title={`${child.fullName} will be away`} onClose={onClose} button="Tell the school" done="The class teacher has been told."
      send={(v) => api('POST', `/attendance/students/${child.id}/absences`, { ...v, endsOn: v.endsOn || v.startsOn, ill: v.ill === 'on' })}>{(e) => <>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First day" name="startsOn" type="date" required min={thisDay()} defaultValue={thisDay()} error={e.startsOn} />
          <Field label="Last day" name="endsOn" type="date" min={thisDay()} error={e.endsOn} hint="Leave empty for one day." />
        </div>
        <Tick name="ill" label="Ill" hint="The register will say ill instead of excused." />
        <Field label="Reason (optional)" name="reason" maxLength={200} error={e.reason} hint="Only the class teacher and the school office see this." />
      </>}</FormDialog>
  );
}

/** A whole term at once: a column for each week, a row for each day of the week. The days late or away are also written out below it. */
function TermCalendar({ days }: { days: ChildAttendance['days'] }) {
  const by = new Map(days.map((d) => [d.date, d.code])), dates = [...by.keys()].sort(), DAY = 86_400_000;
  const monday = (iso: string) => Date.parse(iso) - (weekdayOf(iso) - 1) * DAY, first = monday(dates[0]!), weeks = Math.round((monday(dates.at(-1)!) - first) / (7 * DAY)) + 1;
  const rows = [...new Set(dates.map(weekdayOf))].sort(), at = (w: number, r: number) => new Date(first + (w * 7 + r - 1) * DAY).toISOString().slice(0, 10);
  const month = (w: number) => at(w, 5).slice(0, 7);
  return <div>
    <div aria-hidden className="grid max-w-xl gap-[3px] text-xs" style={{ gridTemplateColumns: `2rem repeat(${Math.max(weeks, 10)}, minmax(0, 2rem))` }}>
      <span />{Array.from({ length: Math.max(weeks, 10) }, (_, w) => <span key={w} className="whitespace-nowrap text-soft">{w < weeks && (w === 0 || month(w) !== month(w - 1)) && !(w === 0 && month(1) !== month(0)) ? new Date(at(w, 5)).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }) : ''}</span>)}
      {rows.map((r) => <div key={r} className="contents"><span className="self-center text-soft">{WEEKDAYS[r - 1]!.slice(0, 3)}</span>{Array.from({ length: Math.max(weeks, 10) }, (_, w) => { const date = at(w, r), code = w < weeks ? by.get(date) : undefined;
        return <span key={w} title={w < weeks ? `${shortDay(date)}: ${code ? ATTENDANCE[code].label : 'no register'}` : undefined} className={`grid aspect-square place-items-center rounded-[5px] text-[10px] leading-none font-bold sm:text-xs ${!code ? (w < weeks ? 'bg-line/50' : '') : code === 'P' ? 'bg-mark/55' : codeFill[code]}`}>{code && code !== 'P' ? code : ''}</span>; })}</div>)}
    </div>
    <div className="mt-3"><p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-soft"><span className="flex items-center gap-1.5"><span aria-hidden className="size-3 rounded bg-mark/55" />At school</span>{CODES.filter((x) => x !== 'P' && days.some((d) => d.code === x)).map((x) => <span key={x} className="flex items-center gap-1.5"><span aria-hidden className={`grid size-4 place-items-center rounded text-[10px] font-bold ${codeFill[x]}`}>{x}</span>{ATTENDANCE[x].label}</span>)}<span className="flex items-center gap-1.5"><span aria-hidden className="size-3 rounded bg-line/50" />No school</span></p></div>
  </div>;
}

/** One child's term. Families and staff see the same card. */
export function AttendanceCard({ c, title }: { c: ChildAttendance; title: string }) {
  const [telling, setTelling] = useState(false);
  const [all, setAll] = useState(false);
  const remove = useSend((id: string) => api('DELETE', `/attendance/absences/${id}`), () => toast('Removed.'));
  const missed = c.days.filter((d) => d.code !== 'P');
  return (
    <Card title={title} action={c.canTell && <Button look="secondary" onClick={() => setTelling(true)}>Tell the school about an absence</Button>}>
      <div className="space-y-5">
        <RateBar r={c} flagBelow={c.flagBelow} />
        {c.days.length > 0 && <TermCalendar days={c.days} />}
        {c.coming.length > 0 && <div><h3 className="mb-1 text-sm">The school knows about</h3><ul className="divide-y divide-line">{c.coming.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-x-3 py-1.5"><span className="font-medium">{between(t.startsOn, t.endsOn)}</span><span className="flex-1 text-soft">{toldText(t)}</span>{c.canTell && <Button look="secondary" busy={remove.isPending} onClick={() => remove.mutate(t.id)}>Remove</Button>}</li>
        ))}</ul></div>}
        {missed.length > 0 && <div><h3 className="mb-1 text-sm">Days late or away</h3><ul className="divide-y divide-line">{(all ? missed : missed.slice(0, 5)).map((d) => (
          <li key={d.date} className="flex min-h-11 flex-wrap items-center gap-x-3 py-1.5"><span className="w-36">{showDate(d.date)}</span><Code code={d.code} />{d.note && <span className="text-soft">{d.note}</span>}</li>
        ))}</ul>{missed.length > 5 && <Button look="secondary" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${missed.length}`}</Button>}</div>}
        <ErrorNote error={remove.error} />
      </div>
      {telling && <TellSchool child={c} onClose={() => setTelling(false)} />}
    </Card>
  );
}
