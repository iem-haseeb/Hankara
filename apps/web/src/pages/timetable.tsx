import { CURRICULA, DEFAULT_PERIODS, WEEKDAYS, weekdayOf, type Curriculum, type LessonChange, type PeriodSlot } from '@hankra/shared';
import { CalendarClock, Plus, TriangleAlert, X } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, useCurrent, useGet, useSend, type ClassSummary } from '../api';
import { toast } from '../state';
import { ActionBar, Badge, Button, Card, Dialog, ErrorNote, Field, formValues, inputStyle, linkStyle, Notice, Page, Select, showTime, Skeleton, Tabs } from '../ui';
import { shortDay, thisDay } from './attendance-parts';
import { FormDialog } from './parts';

type Period = PeriodSlot & { id: string };
type Lesson = { classId: string; className: string; weekday: number; periodId: string; courseId: string | null; subject: string | null; label: string | null; teacher: string | null; room: string | null; curriculum: Curriculum | null };
type Frame = { days: number[]; periods: Period[] };
export type Change = { id: string; by: string; note: string | null; at: string; changes: LessonChange[] };
type Mine = Frame & { own: string[]; teaching: Lesson[]; children: { id: string; fullName: string; className: string | null; live: boolean; changes: Change[]; lessons: Lesson[] }[] };
type ForClass = Frame & { id: string; name: string; live: boolean; canEdit: boolean; canEditDay: boolean; changes: Change[]; lessons: Lesson[]; clashes: { weekday: number; periodId: string; text: string }[]; courses: { id: string; subject: string; teacher: string | null }[] };

export function TimetablePage() {
  const { me, can } = useCurrent();
  const [params, setParams] = useSearchParams();
  const staff = can('school.view'), teaches = can('learning.teach'), family = can('students.view.children', 'students.view.self');
  const tabs = [...(teaches || family ? [{ id: 'mine', label: teaches ? 'My week' : me.studentId ? 'My week' : 'My children' }] : []), ...(staff ? [{ id: 'classes', label: 'Classes' }] : []), { id: 'exams', label: 'Exams' }];
  const tab = tabs.find((t) => t.id === params.get('show'))?.id ?? tabs[0]!.id;
  return (
    <Page title="Timetable">
      <Tabs tabs={tabs} value={tab} onChange={(show) => setParams({ show })} />
      {tab === 'mine' && <MyWeek />}
      {tab === 'classes' && <ClassWeek classId={params.get('class')} onClass={(c) => setParams({ show: 'classes', class: c })} />}
      {tab === 'exams' && <Exams />}
    </Page>
  );
}

function MyWeek() {
  const { me, can } = useCurrent();
  const q = useGet<Mine>('/timetable/mine'), d = q.data;
  if (!d) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />;
  return <>
    {can('learning.teach') && <Card flush title={d.children.length ? 'Lessons I teach' : undefined}>{d.teaching.length ? <Week {...d} lessons={d.teaching} show="class" /> : <p className="px-5 py-6 text-soft">No lessons are planned for you yet. The office sets the timetable.</p>}</Card>}
    {d.own.length > 0 && <p className="text-soft">You can change the timetable of the class you look after. <Link className={linkStyle} to={`/timetable?show=classes&class=${d.own[0]}`}>Open it</Link></p>}
    {d.children.map((c) => <Fragment key={c.id}><Changed list={c.changes} name={d.children.length > 1 ? c.fullName : undefined} /><Card flush title={me.studentId ? (c.className ?? 'My class') : `${c.fullName}, ${c.className ?? 'no class'}`}>{c.live ? <Week {...d} lessons={c.lessons} show="teacher" fresh={fresh(c.changes)} /> : <p className="px-5 py-6 text-soft">The timetable is not ready yet. You get a notice when it is.</p>}</Card></Fragment>)}
    {!can('learning.teach') && !d.children.length && <Card><p className="text-soft">No children are linked to your account yet. Ask the school office.</p></Card>}
  </>;
}

export const changeText = (c: LessonChange) => <><strong className="font-semibold">{WEEKDAYS[c.weekday - 1]} {c.startsAt}</strong> {c.from && c.to ? <>{c.to} <span className="text-soft">instead of {c.from}</span></> : c.to ? <>{c.to} <span className="text-soft">is new</span></> : <span className="text-soft">{c.from} is no longer there</span>}</>;
/** What changed last, for whoever opens the week. Older changes are one tap away. */
function Changed({ list, name }: { list: Change[]; name?: string }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  return <section className="rounded-2xl border border-warn/60 bg-warn/10 px-4 py-3.5 sm:px-5"><h2 className="flex items-center gap-2.5 text-base"><CalendarClock className="size-5 text-warn-ink" aria-hidden />{name ? `Changed for ${name}` : 'The timetable has changed'}</h2>
    {(all ? list : list.slice(0, 1)).map((c) => <div key={c.id} className="mt-2"><ul className="space-y-1">{(all ? c.changes : c.changes.slice(0, 4)).map((x) => <li key={`${x.weekday}${x.startsAt}`}>{changeText(x)}</li>)}</ul>{c.note && <p className="mt-1">“{c.note}”</p>}<p className="mt-1 text-sm text-soft">{c.by}, {showTime(c.at)}</p></div>)}
    {!all && (list.length > 1 || list[0]!.changes.length > 4) && <button type="button" className={`${linkStyle} mt-2 text-sm`} onClick={() => setAll(true)}>Show every change of the last two weeks</button>}</section>;
}
/** The places that changed in the last week, with what stood there before. */
const fresh = (list: Change[]) => new Map([...list].filter((c) => Date.now() - Date.parse(c.at) < 7 * 86_400_000).reverse().flatMap((c) => c.changes.map((x) => [`${x.weekday} ${x.startsAt}`, x] as const)));

const startDay = (days: number[]) => { const now = weekdayOf(thisDay()); return days.includes(now) ? now : (days[0] ?? 1); };
/** The same clash on many days is one line. The lessons themselves carry a mark. */
function clashLines(clashes: ForClass['clashes']) {
  const by = new Map<string, string[]>();
  for (const { text } of clashes) { const i = text.indexOf(': '); by.set(text.slice(i + 2), [...(by.get(text.slice(i + 2)) ?? []), text.slice(0, i)]); }
  return [...by].map(([what, when]) => (when.length > 3 ? `${what} at the same time, ${when.length} times a week` : `${when.join('; ')}: ${what}`));
}

/** One day at a time on a phone, the whole week from tablets up. */
function Week({ days, periods, lessons, show, onPick, clashes = [], fresh: marks }: Frame & { fresh?: Map<string, LessonChange>; lessons: Lesson[]; show: 'class' | 'teacher'; onPick?: (weekday: number, periodId: string) => void; clashes?: ForClass['clashes'] }) {
  const [day, setDay] = useState(() => startDay(days));
  const now = weekdayOf(thisDay());
  const at = (weekday: number, periodId: string) => lessons.filter((l) => l.weekday === weekday && l.periodId === periodId);
  const text = (l: Lesson) => <>
    <span className="block font-semibold break-words">{l.subject ?? l.label}{l.curriculum && <span className="ml-1.5 text-xs font-medium text-soft">{l.curriculum}</span>}</span>
    <span className="block text-xs text-soft">{[show === 'class' ? l.className : l.teacher, l.subject && l.label, l.room].filter(Boolean).join(' · ')}</span></>;
  const cell = (weekday: number, p: Period, wide: boolean) => {
    const here = at(weekday, p.id), clash = clashes.some((c) => c.weekday === weekday && c.periodId === p.id);
    const inside = here.length ? here.map((l) => <Fragment key={l.classId}>{text(l)}</Fragment>) : onPick ? <span className="flex items-center gap-1 text-soft"><Plus className="size-4" aria-hidden />{!wide && 'Add'}</span> : <span className="text-soft">{wide ? '' : 'Free'}</span>;
    const was = marks?.get(`${weekday} ${p.startsAt}`), news = was && <span className="mt-1 block text-xs font-semibold text-warn-ink">{was.from ? `Changed, was ${was.from}` : 'New'}</span>;
    const look = `${here.length ? 'border-brand-ink/25 bg-brand-ink/8' : 'border-dashed border-line'} ${clash ? '!border-danger' : was ? '!border-warn !bg-warn/15' : ''}`;
    return onPick ? <button type="button" aria-label={`${WEEKDAYS[weekday - 1]}, ${p.name}: ${here[0]?.subject ?? here[0]?.label ?? 'empty'}`} onClick={() => onPick(weekday, p.id)} className={`block size-full min-h-13 rounded-lg border px-2.5 py-1.5 text-left text-sm hover:border-brand-ink ${look}`}>{clash && <TriangleAlert className="float-right size-4 text-danger" aria-label="Clash" />}{inside}{news}</button>
      : <div className={`min-h-13 rounded-lg border px-2.5 py-1.5 text-sm ${look}`}>{inside}{news}</div>;
  };
  if (!periods.length) return <p className="px-5 py-6 text-soft">The school day has not been set yet.</p>;
  return <>
    <div className="lg:hidden">
      <div role="group" aria-label="Day" className="flex border-b border-line">{days.map((x) => <button key={x} type="button" aria-pressed={day === x} aria-label={WEEKDAYS[x - 1]} onClick={() => setDay(x)} className={`min-h-12 min-w-0 flex-1 border-b-2 text-sm font-semibold ${day === x ? 'border-brand-ink text-brand-ink' : 'border-transparent text-soft'}`}>{WEEKDAYS[x - 1]!.slice(0, 3)}{x === now && <span className="mx-auto block size-1 rounded-full bg-mark" />}</button>)}</div>
      <ol className="space-y-2 p-4">{periods.map((p) => <li key={p.id} className="grid grid-cols-[3.25rem_1fr] items-center gap-3"><span className="text-sm tabular-nums"><strong className="block">{p.startsAt}</strong><span className="text-soft">{p.endsAt}</span></span>{p.isBreak && !at(day, p.id).length ? <span className="py-1 text-sm text-soft">{p.name}</span> : cell(day, p, false)}</li>)}</ol>
    </div>
    <div className="overflow-x-auto max-lg:hidden" tabIndex={0} role="region" aria-label="Week"><table className="w-full min-w-[42rem] table-fixed border-separate border-spacing-1.5 p-2 text-sm"><thead><tr><th className="w-20" /><>{days.map((x) => <th key={x} scope="col" className={`py-1.5 ${x === now ? 'text-brand-ink' : ''}`}>{WEEKDAYS[x - 1]}</th>)}</></tr></thead>
      <tbody>{periods.map((p) => <tr key={p.id}><th scope="row" className="px-1 text-left align-top font-normal"><strong className="block tabular-nums">{p.startsAt}</strong><span className="text-xs text-soft">{p.name}</span></th>{p.isBreak && !days.some((x) => at(x, p.id).length) ? <td colSpan={days.length} className="rounded-lg bg-page px-3 py-1.5 text-center text-xs text-soft">{p.name}, until {p.endsAt}</td> : days.map((x) => <td key={x} className="h-px align-top">{cell(x, p, true)}</td>)}</tr>)}</tbody></table></div>
  </>;
}

function ClassWeek({ classId, onClass }: { classId: string | null; onClass: (id: string) => void }) {
  const { can } = useCurrent();
  const classes = useGet<ClassSummary[]>('/classes');
  const [day, setDay] = useState(false);
  const own = useGet<Mine>('/timetable/mine', { enabled: can('timetable.own') }).data?.own;
  const id = classId ?? own?.[0] ?? classes.data?.find((c) => c.mine)?.id ?? classes.data?.[0]?.id;
  const q = useGet<ForClass>(`/timetable/classes/${id}`, { enabled: !!id });
  if (!classes.data) return classes.error ? <ErrorNote error={classes.error} /> : <Skeleton rows={6} />;
  if (!classes.data.length) return <Card><p className="text-soft">Add classes first, under Settings.</p></Card>;
  return <>
    <div className="flex flex-wrap items-end justify-between gap-3"><div className="w-full sm:w-64"><Select label="Class" value={id} onChange={(e) => onClass(e.target.value)}>{classes.data.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></div>
      {q.data?.canEditDay && <Button look="secondary" onClick={() => setDay(true)}>Set the school day</Button>}</div>
    {!q.data ? (q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />) : <Editor key={q.data.id} d={q.data} />}
    {day && q.data && <SchoolDay saved={q.data.periods} onClose={() => setDay(false)} />}
  </>;
}

const plain = (l: Lesson[]) => JSON.stringify([...l].sort((a, b) => a.weekday - b.weekday || a.periodId.localeCompare(b.periodId)).map((x) => [x.weekday, x.periodId, x.courseId, x.label, x.room, x.curriculum]));
/** The same comparison as on the server, to show before anything is sent. */
function differs(d: ForClass, now: Lesson[]): LessonChange[] {
  const name = (l?: Lesson) => (l ? [l.subject ?? l.label, l.room && `in ${l.room}`].filter(Boolean).join(' ') : null);
  return d.days.flatMap((weekday) => d.periods.flatMap((p) => {
    const at = (list: Lesson[]) => name(list.find((l) => l.weekday === weekday && l.periodId === p.id)), from = at(d.lessons), to = at(now);
    return from === to ? [] : [{ weekday, period: p.name, startsAt: p.startsAt, from, to }];
  }));
}
function Editor({ d }: { d: ForClass }) {
  const [draft, setDraft] = useState<Lesson[] | null>(null);
  const [slot, setSlot] = useState<{ weekday: number; periodId: string } | null>(null);
  const lessons = draft ?? d.lessons, dirty = draft !== null && plain(draft) !== plain(d.lessons);
  const [telling, setTelling] = useState(false), [note, setNote] = useState('');
  const save = useSend((live: boolean) => api('PUT', `/timetable/classes/${d.id}`, { live, note: live && d.live ? note : null, lessons: lessons.map(({ weekday, periodId, courseId, label, room, curriculum }) => ({ weekday, periodId, courseId, label, room, curriculum })) }).then(() => live), (live) => { setDraft(null); setTelling(false); setNote(''); toast(live ? 'Timetable saved. Families have been told.' : 'Timetable saved.'); });
  const here = slot && lessons.find((l) => l.weekday === slot.weekday && l.periodId === slot.periodId);
  const place = (l: Lesson | null) => { setDraft([...lessons.filter((x) => x.weekday !== slot!.weekday || x.periodId !== slot!.periodId), ...(l ? [l] : [])]); setSlot(null); };
  if (!d.periods.length) return <Card><p className="text-soft">{d.canEdit ? 'Start with the school day: the periods and breaks that every class shares.' : 'The school day has not been set yet.'}</p></Card>;
  return <>
    {!dirty && <Changed list={d.changes} />}
    {!!d.clashes.length && !dirty && <details className="rounded-xl border border-danger/40 bg-surface px-4 text-sm"><summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold text-danger"><TriangleAlert className="size-4 shrink-0" aria-hidden /><span className="flex-1">{clashLines(d.clashes).length === 1 ? '1 clash' : `${clashLines(d.clashes).length} clashes`} to check</span><span className="underline underline-offset-4">Show</span></summary><ul className="list-disc space-y-1 pb-3 pl-6">{clashLines(d.clashes).map((c) => <li key={c}>{c}</li>)}</ul></details>}
    <Card flush title={d.name} action={<Badge tone={d.live ? 'green' : 'plain'}>{d.live ? 'Families can see it' : 'Only staff can see it'}</Badge>}>
      <Week days={d.days} periods={d.periods} lessons={lessons} show="teacher" clashes={dirty ? [] : d.clashes} fresh={dirty ? undefined : fresh(d.changes)} onPick={d.canEdit ? (weekday, periodId) => setSlot({ weekday, periodId }) : undefined} />
    </Card>
    <ErrorNote error={save.error} />
    {d.canEdit && (dirty || !d.live || lessons.length > 0) && <ActionBar><p className="min-w-0 flex-1 basis-40 text-sm">{dirty ? 'Not saved yet.' : `${lessons.length} lessons a week.`}</p>
      <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:*:flex-1">{dirty && <Button look="secondary" onClick={() => setDraft(null)}>Undo</Button>}
        {d.live ? <>{!dirty && <Button look="secondary" busy={save.isPending} onClick={() => save.mutate(false)}>Hide from families</Button>}{dirty && <Button busy={save.isPending} onClick={() => setTelling(true)}>Save and tell families</Button>}</>
          : <><Button look="secondary" disabled={!dirty} busy={save.isPending} onClick={() => save.mutate(false)}>Save</Button><Button disabled={!lessons.length} busy={save.isPending} onClick={() => save.mutate(true)}>Show to families</Button></>}</div></ActionBar>}
    {telling && <Dialog title="Tell families and teachers" onClose={() => setTelling(false)}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(true); }}>
      <ul className="space-y-1.5 rounded-xl bg-page px-4 py-3">{differs(d, lessons).map((x) => <li key={`${x.weekday}${x.startsAt}`}>{changeText(x)}</li>)}</ul>
      <Field label="Why (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="The hall is being painted" hint="Families of this class and the teachers concerned get a notice." />
      <ErrorNote error={save.error} /><Button type="submit" busy={save.isPending}>Save and tell them</Button></form></Dialog>}
    {slot && <Slot d={d} at={slot} now={here ?? null} onClose={() => setSlot(null)} onSave={place} />}
  </>;
}

function Slot({ d, at, now, onClose, onSave }: { d: ForClass; at: { weekday: number; periodId: string }; now: Lesson | null; onClose: () => void; onSave: (l: Lesson | null) => void }) {
  const [courseId, setCourse] = useState(now?.courseId ?? '');
  const period = d.periods.find((p) => p.id === at.periodId)!;
  return (
    <Dialog title={`${WEEKDAYS[at.weekday - 1]}, ${period.name}`} onClose={onClose}><form className="space-y-4" onSubmit={(e) => {
      e.preventDefault();
      const v = formValues(e.currentTarget), k = d.courses.find((c) => c.id === courseId);
      onSave({ classId: d.id, className: d.name, ...at, courseId: k?.id ?? null, subject: k?.subject ?? null, teacher: k?.teacher ?? null, label: v.label?.trim() || null, room: v.room?.trim() || null, curriculum: (v.curriculum || null) as Curriculum | null });
    }}>
      <p className="text-soft">{period.startsAt} to {period.endsAt}</p>
      <Select label="Subject" value={courseId} onChange={(e) => setCourse(e.target.value)}><option value="">Not a subject</option>{d.courses.map((c) => <option key={c.id} value={c.id}>{c.subject}{c.teacher ? `, ${c.teacher}` : ''}</option>)}</Select>
      <Field label={courseId ? 'Extra words (optional)' : 'What happens then'} name="label" maxLength={40} required={!courseId} defaultValue={now?.label ?? ''} placeholder={courseId ? '' : 'Library time'} />
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Room (optional)" name="room" maxLength={40} defaultValue={now?.room ?? ''} /><Select label="Curriculum" name="curriculum" defaultValue={now?.curriculum ?? ''}><option value="">Not stated</option>{CURRICULA.map((c) => <option key={c}>{c}</option>)}</Select></div>
      <div className="flex flex-wrap gap-2"><Button type="submit">Put it in</Button>{now && <Button look="danger" onClick={() => onSave(null)}>Empty this place</Button>}</div>
    </form></Dialog>
  );
}

function SchoolDay({ saved, onClose }: { saved: Period[]; onClose: () => void }) {
  const [rows, setRows] = useState<(PeriodSlot & { id?: string; key: number })[]>(() => (saved.length ? saved : DEFAULT_PERIODS).map((p, key) => ({ ...p, key })));
  const save = useSend(() => api('PUT', '/timetable/periods', { periods: rows.map(({ key: _, ...p }) => p) }), () => { toast('School day saved.'); onClose(); });
  const set = (key: number, patch: Partial<PeriodSlot>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <Dialog title="The school day" onClose={onClose} wide><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      {!saved.length && <Notice>This is an example day. Change it to match yours, then save.</Notice>}
      <ul className="space-y-3">{rows.map((r) => <li key={r.key} className="grid grid-cols-[1fr_1fr_2.75rem] items-center gap-2 rounded-xl border border-line p-2.5 sm:grid-cols-[1fr_7.5rem_7.5rem_6.5rem_2.75rem] sm:border-0 sm:p-0">
        <input aria-label="Name" required maxLength={30} value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} className={`${inputStyle} border-line max-sm:col-span-2`} />
        <input aria-label={`${r.name} starts`} type="time" required value={r.startsAt} onChange={(e) => set(r.key, { startsAt: e.target.value })} className={`${inputStyle} border-line max-sm:order-1`} /><input aria-label={`${r.name} ends`} type="time" required value={r.endsAt} onChange={(e) => set(r.key, { endsAt: e.target.value })} className={`${inputStyle} border-line max-sm:order-1`} />
        <label className="flex min-h-11 items-center gap-2 text-sm max-sm:order-2 max-sm:col-span-2"><input type="checkbox" className="size-4 accent-brand" checked={r.isBreak} onChange={(e) => set(r.key, { isBreak: e.target.checked })} />A break</label>
        <button type="button" aria-label={`Remove ${r.name}`} onClick={() => setRows(rows.filter((x) => x.key !== r.key))} className="grid size-11 place-items-center rounded-lg hover:bg-page"><X className="size-4" /></button>
      </li>)}</ul>
      <Button look="secondary" onClick={() => setRows([...rows, { key: Math.max(0, ...rows.map((r) => r.key)) + 1, name: '', startsAt: rows.at(-1)?.endsAt ?? '08:00', endsAt: '', isBreak: false }])}>Add a period</Button>
      <ErrorNote error={save.error} /><div><Button type="submit" busy={save.isPending}>Save the school day</Button></div>
    </form></Dialog>
  );
}

// ---- Exams ----

type Exam = { id: string; courseId: string; classId: string; className: string; subject: string; date: string; startsAt: string; endsAt: string; room: string | null; mine: boolean };
type ExamList = { term: { id: string; name: string; year: string; startsOn: string; endsOn: string } | null; live: boolean; canEdit: boolean; exams: Exam[] };
function Exams() {
  const { can } = useCurrent();
  const q = useGet<ExamList>('/timetable/exams'), d = q.data;
  const [open, setOpen] = useState<Exam | 'new' | null>(null);
  const [classId, setClass] = useState('');
  const live = useSend((x: boolean) => api('POST', '/timetable/exams/live', { termId: d!.term!.id, live: x }).then(() => x), (x) => toast(x ? 'Families can see the exams now.' : 'Hidden from families.'));
  const remove = useSend((id: string) => api('DELETE', `/timetable/exams/${id}`), () => { toast('Exam removed.'); setOpen(null); });
  if (!d) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />;
  if (!d.term) return <Card><p className="text-soft">No school term has been set up yet.</p></Card>;
  const staff = can('school.view');
  const classes = [...new Map(d.exams.map((e) => [e.classId, e.className]))];
  const rows = d.exams.filter((e) => (classId === 'mine' ? e.mine : !classId || e.classId === classId));
  const days = [...new Set(rows.map((e) => e.date))];
  return <>
    <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg">{d.term.name}, {d.term.year}</h2>{staff && <p className="text-soft">{d.live ? 'Families can see these exams.' : 'Only staff can see these exams.'}</p>}</div>
      {d.canEdit && <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:*:flex-1"><Button look="secondary" disabled={!d.exams.length} busy={live.isPending} onClick={() => live.mutate(!d.live)}>{d.live ? 'Hide from families' : 'Show to families'}</Button><Button onClick={() => setOpen('new')}>Add exam</Button></div>}</div>
    <ErrorNote error={live.error} />
    {classes.length > 1 && <div className="sm:w-64"><Select label="Class" value={classId} onChange={(e) => setClass(e.target.value)}><option value="">All classes</option>{staff && d.exams.some((e) => e.mine) && <option value="mine">My classes</option>}{classes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select></div>}
    {!rows.length ? <Card><p className="text-soft">{staff ? 'No exams are planned for this term yet.' : 'The exam timetable is not ready yet. You get a notice when it is.'}</p></Card>
      : <div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">{days.map((day) => <Card key={day} flush title={shortDay(day)}><ul className="divide-y divide-line">{rows.filter((e) => e.date === day).map((e) => (
        <li key={e.id} className="flex min-h-14 items-center gap-3 px-4 py-2 sm:px-5"><span className="w-12 shrink-0 text-sm tabular-nums"><strong className="block">{e.startsAt}</strong><span className="text-soft">{e.endsAt}</span></span><span className="min-w-0 flex-1"><span className="block font-medium">{e.subject}</span><span className="text-sm text-soft">{[e.className, e.room].filter(Boolean).join(' · ')}</span></span>{d.canEdit && <Button look="secondary" aria-label={`Change ${e.subject}, ${e.className}`} onClick={() => setOpen(e)}>Change</Button>}</li>
      ))}</ul></Card>)}</div>}
    {open && <ExamForm term={d.term} exam={open === 'new' ? null : open} onClose={() => setOpen(null)} onRemove={open === 'new' ? undefined : () => remove.mutate(open.id)} />}
  </>;
}
function ExamForm({ term, exam, onClose, onRemove }: { term: NonNullable<ExamList['term']>; exam: Exam | null; onClose: () => void; onRemove?: () => void }) {
  const classes = useGet<ClassSummary[]>('/classes').data ?? [];
  const [classId, setClass] = useState(exam?.classId ?? '');
  const picked = useGet<ForClass>(`/timetable/classes/${classId}`, { enabled: !!classId });
  return (
    <FormDialog title={exam ? `${exam.subject}, ${exam.className}` : 'Add exam'} onClose={onClose} done="Exam saved." send={(v) => api(exam ? 'PUT' : 'POST', `/timetable/exams${exam ? `/${exam.id}` : ''}`, { ...v, termId: term.id, courseId: v.courseId ?? exam?.courseId })} extra={onRemove && <Button look="danger" onClick={onRemove}>Remove</Button>}>{(e) => <>
      {!exam && <div className="grid gap-4 sm:grid-cols-2"><Select label="Class" value={classId} required onChange={(x) => setClass(x.target.value)}><option value="">Choose…</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        <Select label="Subject" name="courseId" required key={classId} disabled={!picked.data}><option value="">Choose…</option>{picked.data?.courses.map((c) => <option key={c.id} value={c.id}>{c.subject}</option>)}</Select></div>}
      {e.courseId && <p className="text-sm text-danger">{e.courseId}</p>}
      <Field label="Day" name="date" type="date" required min={term.startsOn} max={term.endsOn} defaultValue={exam?.date} error={e.date} />
      <div className="grid grid-cols-2 gap-4"><Field label="Starts" name="startsAt" type="time" required defaultValue={exam?.startsAt ?? '09:00'} error={e.startsAt} /><Field label="Ends" name="endsAt" type="time" required defaultValue={exam?.endsAt ?? '10:30'} error={e.endsAt} /></div>
      <Field label="Room (optional)" name="room" maxLength={40} defaultValue={exam?.room ?? ''} />
    </>}</FormDialog>
  );
}
