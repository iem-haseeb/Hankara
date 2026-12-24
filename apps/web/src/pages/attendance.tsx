import { ATTENDANCE, CODES, WEEKDAYS, type AttendanceCode, type AttendanceRules, type Counts } from '@hankra/shared';
import { Download } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, download, photoUrl, useCurrent, useGet, useSend } from '../api';
import { useDrafts } from '../drafts';
import { toast } from '../state';
import { Avatar, Badge, Button, Card, Checks, ErrorNote, Field, fieldErrors, Figures, Loaded, Notice, Page, Select, Skeleton, Tabs, Tick } from '../ui';
import { AttendanceCard, between, Code, CodeBar, codeFill, CodeKey, CountLine, longDate, thisDay, toldText, type ChildAttendance, type Rate, type Told } from './attendance-parts';
import { Kids, useKid } from './figures';
import { FormDialog } from './parts';

type Pupil = { id: string; fullName: string; admissionNo: string; photoId: string | null };
type Day = {
  date: string; today: string; closed: string | null; dueAt: string; overdue: boolean;
  classes: { id: string; name: string; students: number; teachers: string[]; canMark: boolean; sentAt: string | null; sentBy: string | null; counts: Counts | null }[];
  away: (Pupil & { className: string; code: AttendanceCode; note: string | null; told: Told | null })[]; expected: (Pupil & { className: string | null; told: Told })[];
};

export function AttendancePage() {
  const { can } = useCurrent();
  const [params, setParams] = useSearchParams();
  const staff = can('attendance.view.all', 'attendance.record'), family = can('students.view.children', 'students.view.self');
  const tabs = [
    ...(staff ? [{ id: 'day', label: 'Registers' }, { id: 'month', label: 'Month' }, { id: 'below', label: 'Low attendance' }] : []),
    ...(family ? [{ id: 'mine', label: can('students.view.self') ? 'My attendance' : 'My children' }] : []), ...(can('academics.manage') ? [{ id: 'rules', label: 'Rules and holidays' }] : []),
  ];
  const wanted = params.get('child') && family ? 'mine' : params.get('show');
  const tab = tabs.some((t) => t.id === wanted) ? wanted! : tabs[0]!.id;
  return (
    <Page title="Attendance">
      <Tabs tabs={tabs} value={tab} onChange={(show) => setParams({ show })} />
      {tab === 'day' && <DayView date={params.get('day')} onDate={(day) => setParams({ show: 'day', day })} />}
      {tab === 'month' && <MonthView />}
      {tab === 'below' && <Below />}
      {tab === 'mine' && <Mine only={params.get('child')} />}
      {tab === 'rules' && <Rules />}
    </Page>
  );
}

function DayView({ date, onDate }: { date: string | null; onDate: (d: string) => void }) {
  const { me } = useCurrent();
  const q = useGet<Day>(`/attendance/day${date ? `?date=${date}` : ''}`, { every: 60_000 });
  const drafts = useDrafts((s) => s.all);
  const d = q.data;
  if (!d) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />;
  const sent = d.classes.filter((c) => c.sentAt), late = d.overdue ? d.classes.filter((c) => !c.sentAt && c.students) : [];
  const total = (k: AttendanceCode) => sent.reduce((n, c) => n + (c.counts?.[k] ?? 0), 0);
  const many = d.classes.length > 3;
  return <>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="text-lg">{longDate(d.date)}</h2>{d.closed ? <p className="text-soft">{d.closed}.</p> : d.date === d.today ? <p className="text-soft">Registers are due at {d.dueAt}.</p> : <p className="text-soft">{date ? 'An earlier day.' : 'The last school day.'}</p>}</div>
      <div className="w-full sm:w-52"><Field label="Day" type="date" value={d.date} max={d.today} onChange={(e) => e.target.value && onDate(e.target.value)} /></div>
    </div>
    {!d.classes.length && <Card><p className="text-soft">You are not the class teacher of a class. Ask the school office.</p></Card>}
    {many && !d.closed && <Figures items={[
      { label: 'Registers sent', value: `${sent.length} of ${d.classes.length}`, note: late.length ? `${late.length} late, due at ${d.dueAt}` : 'None late', bad: !!late.length },
      { label: 'At school', value: total('P') + total('L'), note: `${total('L')} came late` },
      { label: 'Absent, no reason given', value: total('A'), bad: !!total('A') }, { label: 'Ill or excused', value: total('I') + total('E') }]} />}
    <div className="grid items-start gap-4 xl:grid-cols-2">
      {d.classes.length > 0 && <Card title={many ? 'Every class' : 'My class'} action={many && sent.length > 0 && <CodeKey />} flush><ul className="divide-y divide-line">{d.classes.map((c) => {
        const saved = Object.values(drafts).find((x) => x.who === me.membershipId && x.classId === c.id && x.date === d.date);
        const mark = c.canMark && !c.sentAt && !d.closed && c.students > 0;
        return <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1 basis-48"><p className="font-semibold">{c.name} <span className="font-normal text-soft">{c.students}</span></p>{c.counts ? <span className="mt-1.5 block space-y-1.5"><CodeBar counts={c.counts} /><CountLine counts={c.counts} /></span> : <p className="text-sm text-soft">{saved?.send ? 'Waiting for a signal to send' : saved ? 'Started on this phone' : d.closed ? 'No register' : late.includes(c) ? <span className="text-danger">Late. {c.teachers.join(', ') || 'No class teacher'}</span> : 'Not sent yet'}</p>}</div>
          <Link to={`/attendance/${c.id}/${d.date}`} className={`inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold lg:min-h-10 ${mark ? 'bg-brand text-on-brand hover:bg-brand-strong max-sm:w-full max-sm:justify-center' : 'border border-line hover:bg-page'}`}>{mark ? (saved ? 'Finish the register' : 'Mark the register') : 'Open'}</Link>
        </li>;
      })}</ul></Card>}
      <div className="space-y-4">
        {d.away.length > 0 && <Card title="Late or away" flush><ul className="divide-y divide-line">{d.away.map((s) => (
          <li key={s.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:px-5"><Avatar name={s.fullName} photo={photoUrl(s)} />
            <span className="min-w-0 flex-1"><Link to={`/students/${s.id}`} className="font-medium hover:underline">{s.fullName}</Link><span className="block text-sm text-soft">{s.className}{s.note ? ` · ${s.note}` : s.told ? ` · ${toldText(s.told)}` : ''}</span></span><Code code={s.code} /></li>
        ))}</ul></Card>}
        {d.expected.length > 0 && <Card title="Families told us" flush><ul className="divide-y divide-line">{d.expected.map((s) => (
          <li key={s.told.id} className="px-4 py-2.5 sm:px-5"><p className="font-medium">{s.fullName} <span className="font-normal text-soft">{s.className}</span></p><p className="text-sm text-soft">{between(s.told.startsOn, s.told.endsOn)} · {toldText(s.told)}</p></li>
        ))}</ul></Card>}
      </div>
    </div>
  </>;
}

type Month = { month: string; days: string[]; totals: { date: string; sent: number; counts: Counts }[]; className: string | null; classes: ({ id: string; name: string; sent: number; byDay: Record<string, { rate: number | null; away: number }> } & Rate)[] | null; students: (Pupil & Rate & { codes: Record<string, AttendanceCode> })[] | null };
function MonthView() {
  const [month, setMonth] = useState(thisDay().slice(0, 7));
  const [classId, setClass] = useState('');
  const all = useGet<Month>(`/attendance/month?month=${month}`);
  const list = all.data?.classes ?? [];
  const only = list.length === 1 ? list[0]!.id : classId;
  const one = useGet<Month>(`/attendance/month?month=${month}&classId=${only}`, { enabled: !!only });
  const q = only ? one : all, d = q.data;
  const path = `/attendance/month?month=${month}${only ? `&classId=${only}` : ''}&format=xlsx`;
  return <>
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex-1 sm:max-w-52"><Field label="Month" type="month" value={month} max={thisDay().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
      {list.length > 1 && <div className="flex-1 sm:max-w-60"><Select label="Class" value={classId} onChange={(e) => setClass(e.target.value)}><option value="">All classes</option>{list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></div>}
      <Button look="secondary" className="max-sm:w-full" onClick={() => download(path).catch((e: Error) => toast(e.message, true))}><Download className="size-4" aria-hidden />Excel</Button>
    </div>
    {!d ? (q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />) : !d.days.length ? <Card><p className="text-soft">There were no school days in this month.</p></Card> : d.students ? (
      <Card flush title={d.className}>
        {/* A phone has no room for a month of columns, so it gets the totals. The full grid is there from tablets up. */}
        <ul className="divide-y divide-line md:hidden">{d.students.map((s) => <li key={s.id} className="flex items-center gap-3 px-4 py-2.5"><span className="min-w-0 flex-1"><Link to={`/students/${s.id}`} className="font-medium">{s.fullName}</Link><span className="my-1.5 block"><CodeBar counts={s.counts} /></span><CountLine counts={s.counts} /></span><Percent r={s} /></li>)}</ul>
        <div className="overflow-x-auto max-md:hidden" tabIndex={0} role="region" aria-label={`${d.className}, ${month}`}><table className="w-full border-collapse text-sm">
          <thead><tr className="border-b border-line"><th scope="col" className="sticky left-0 z-[1] bg-surface px-5 py-2 text-left">Name</th>{d.days.map((x) => <th key={x} scope="col" className="px-0.5 py-2 text-center text-xs font-medium text-soft"><span className="block">{WEEKDAYS[(new Date(x).getUTCDay() || 7) - 1]!.slice(0, 1)}</span>{Number(x.slice(8))}</th>)}<th scope="col" className="px-5 py-2 text-right">At school</th></tr></thead>
          <tbody>{d.students.map((s) => <tr key={s.id} className="border-b border-line last:border-0"><th scope="row" className="sticky left-0 z-[1] max-w-56 truncate bg-surface px-5 py-1.5 text-left font-medium"><Link to={`/students/${s.id}`} className="hover:underline">{s.fullName}</Link></th>
            {d.days.map((x) => { const c = s.codes[x]; return <td key={x} className="px-0.5 py-1 text-center">{c ? <span title={ATTENDANCE[c].label} className={`mx-auto grid size-6 place-items-center rounded-md text-xs font-bold ${c === 'P' ? 'text-soft' : codeFill[c]}`}>{c}</span> : <span className="text-soft">·</span>}</td>; })}
            <td className="px-5 text-right"><Percent r={s} /></td></tr>)}</tbody>
        </table></div>
        <p className="border-t border-line px-4 py-3 text-sm text-soft sm:px-5">{CODES.map((c) => `${c} ${ATTENDANCE[c].label.toLowerCase()}`).join(' · ')}</p>
      </Card>
    ) : (
      <Card flush title="All classes"><HeatGrid d={d} onPick={setClass} /><ul className="divide-y divide-line md:hidden">{d.classes!.map((c) => (
        <li key={c.id}><button type="button" onClick={() => setClass(c.id)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-page sm:px-5"><span className="flex-1"><strong className="font-semibold">{c.name}</strong> <span className="text-sm text-soft">{c.sent} of {d.days.length} registers</span></span><Percent r={c} /><span className="block w-full space-y-1.5"><CodeBar counts={c.counts} /><CountLine counts={c.counts} /></span></button></li>
      ))}</ul></Card>
    )}
  </>;
}
/** Every class on every school day. One colour, stronger where more children were away; the number says how many. */
const HEAT = ['bg-page', 'bg-danger/15', 'bg-danger/30', 'bg-danger/50', 'bg-danger text-surface'], step = (away: number) => (away <= 0 ? 0 : away <= 5 ? 1 : away <= 10 ? 2 : away <= 20 ? 3 : 4);
function HeatGrid({ d, onPick }: { d: Month; onPick: (id: string) => void }) {
  return <div className="max-md:hidden"><div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Children away, by class and day"><table className="w-full border-separate border-spacing-[3px] px-3 py-2 text-sm">
    <thead><tr><th scope="col" className="sticky left-0 z-[1] bg-surface px-2 text-left">Class</th>{d.days.map((x) => <th key={x} scope="col" className="min-w-7 text-center text-xs font-medium text-soft"><span className="block">{WEEKDAYS[(new Date(x).getUTCDay() || 7) - 1]!.slice(0, 1)}</span>{Number(x.slice(8))}</th>)}<th scope="col" className="px-2 text-right">At school</th></tr></thead>
    <tbody>{d.classes!.map((c) => <tr key={c.id}><th scope="row" className="sticky left-0 z-[1] bg-surface px-2 text-left whitespace-nowrap"><button type="button" onClick={() => onPick(c.id)} className="min-h-9 font-medium hover:underline">{c.name}</button></th>
      {d.days.map((x) => { const v = c.byDay[x]; return <td key={x} title={`${c.name}, ${longDate(x)}: ${v ? `${v.away} away${v.rate === null ? '' : `, ${v.rate}% at school`}` : 'no register'}`} className={`h-9 rounded-md text-center text-xs tabular-nums ${v ? HEAT[step(v.rate === null ? 0 : 100 - v.rate)] : 'border border-dashed border-line'}`}>{v ? v.away || <span className="text-soft">0</span> : <span className="sr-only">no register</span>}</td>; })}
      <td className="px-2 text-right"><Percent r={c} /></td></tr>)}</tbody></table></div>
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-5 py-3 text-sm text-soft"><span>The number is how many children were away.</span>{['None', 'Up to 5%', 'Up to 10%', 'Up to 20%', 'More'].map((x, i) => <span key={x} className="flex items-center gap-1.5"><span aria-hidden className={`size-3.5 rounded border border-line ${HEAT[i]}`} />{x}</span>)}<span className="flex items-center gap-1.5"><span aria-hidden className="size-3.5 rounded border border-dashed border-soft" />No register</span></p></div>;
}
const Percent = ({ r }: { r: Rate }) => <span className={`inline-block min-w-14 text-right font-semibold tabular-nums ${r.low ? 'text-danger' : ''}`}>{r.rate === null ? '–' : `${r.rate}%`}</span>;

function Below() {
  const q = useGet<{ flagBelow: number; students: (Pupil & Rate & { className: string | null })[] }>('/attendance/below');
  if (!q.data) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={4} />;
  const { flagBelow, students } = q.data;
  return <Card flush title={`Below ${flagBelow}% this term`}>{students.length ? <ul className="divide-y divide-line">{students.map((s) => (
    <li key={s.id}><Link to={`/students/${s.id}`} className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-page sm:px-5"><Avatar name={s.fullName} photo={photoUrl(s)} /><span className="min-w-0 flex-1"><span className="font-medium">{s.fullName}</span> <span className="text-soft">{s.className}</span><CountLine counts={s.counts} /></span><Badge tone="red">{s.rate}%</Badge></Link></li>
  ))}</ul> : <p className="px-5 py-8 text-center text-soft">Nobody is below {flagBelow}% this term. A child is listed after at least 5 marked days.</p>}</Card>;
}

function Mine({ only }: { only: string | null }) {
  const { me } = useCurrent();
  const q = useGet<ChildAttendance[]>('/attendance/mine');
  const [kid, choose] = useKid(q.data, only);
  return <Loaded query={q} empty="No children are linked to your account yet. Ask the school office.">{(rows) => <><Kids list={rows} value={kid!.id} onChange={choose} /><AttendanceCard key={kid!.id} c={kid!} title={[!me.studentId && rows.length === 1 && kid!.fullName, kid!.term ?? 'This term'].filter(Boolean).join(', ')} /></>}</Loaded>;
}

type RulesData = AttendanceRules & { closures: { id: string; name: string; startsOn: string; endsOn: string }[] };
function Rules() {
  const q = useGet<RulesData>('/attendance/rules');
  const [adding, setAdding] = useState(false);
  const remove = useSend((id: string) => api('DELETE', `/attendance/closures/${id}`), () => toast('Removed.'));
  if (!q.data) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />;
  const { closures, ...rules } = q.data;
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <RulesForm key={JSON.stringify(rules)} saved={rules} />
      <Card flush title="Holidays during term" action={<Button look="secondary" onClick={() => setAdding(true)}>Add holiday</Button>}>
        {closures.length ? <ul className="divide-y divide-line">{closures.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 sm:px-5"><span className="min-w-0 flex-1"><span className="font-medium">{c.name}</span><span className="block text-sm text-soft">{between(c.startsOn, c.endsOn)}</span></span><Button look="secondary" aria-label={`Remove ${c.name}`} onClick={() => remove.mutate(c.id)}>Remove</Button></li>)}</ul>
          : <p className="px-5 py-6 text-soft">None yet. No register is expected on a holiday. The weeks between terms need no entry.</p>}
        <ErrorNote error={remove.error} />
      </Card>
      {adding && <FormDialog title="Add holiday" onClose={() => setAdding(false)} done="Holiday added." send={(v) => api('POST', '/attendance/closures', { ...v, endsOn: v.endsOn || v.startsOn })}>{(e) => <>
        <Field label="Name" name="name" required maxLength={80} error={e.name} placeholder="Farmers’ Day" />
        <div className="grid gap-4 sm:grid-cols-2"><Field label="First day" name="startsOn" type="date" required error={e.startsOn} /><Field label="Last day" name="endsOn" type="date" error={e.endsOn} hint="Leave empty for one day." /></div>
      </>}</FormDialog>}
    </div>
  );
}
function RulesForm({ saved }: { saved: AttendanceRules }) {
  const [v, setV] = useState(saved);
  const save = useSend(() => api('PUT', '/attendance/rules', v), () => toast('Rules saved.'));
  const e = fieldErrors(save.error);
  const row = (children: ReactNode) => <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
  return (
    <Card title="Rules"><form className="space-y-4" onSubmit={(x) => { x.preventDefault(); save.mutate(); }}>
      {row(<><Field label="Registers due by" type="time" required value={v.dueAt} onChange={(x) => setV({ ...v, dueAt: x.target.value })} error={e.dueAt} />
        <Field label="Flag attendance below (%)" type="number" min={0} max={100} required value={v.flagBelow} onChange={(x) => setV({ ...v, flagBelow: Number(x.target.value) })} error={e.flagBelow} /></>)}
      {row(<Field label="Staff start work at" type="time" required value={v.staffStartAt} onChange={(x) => setV({ ...v, staffStartAt: x.target.value })} error={e.staffStartAt} hint="Signing in after this counts as late." />)}
      <Tick label="Tell parents when their child is marked absent" hint="A notice in the app, as soon as the register is sent." checked={v.tellParents} onChange={(x) => setV({ ...v, tellParents: x.target.checked })} />
      <Checks legend="School days" options={WEEKDAYS.map((label, i) => ({ value: String(i + 1), label }))} value={v.schoolDays.map(String)} onChange={(d) => setV({ ...v, schoolDays: d.map(Number).sort() })} error={e.schoolDays} />
      {!v.schoolDays.length && <Notice>Choose at least one school day.</Notice>}
      <ErrorNote error={save.error} /><Button type="submit" busy={save.isPending}>Save rules</Button>
    </form></Card>
  );
}
