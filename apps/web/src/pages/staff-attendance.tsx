import { STAFF_AWAY } from '@hankra/shared';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { api, download, personPhoto, useCurrent, useGet, useSend } from '../api';
import { toast } from '../state';
import { Avatar, Badge, Button, Card, Dialog, ErrorNote, Field, Notice, Page, Select, Skeleton, Stat, Tabs } from '../ui';
import { longDate, thisDay } from './attendance-parts';
import { hours, type StaffDay } from './clock';
import { FormDialog } from './parts';

type Person = { id: string; fullName: string; jobTitle: string | null; photoId: string | null };
type Day = { date: string; today: string; closed: string | null; startAt: string; screen: boolean; staff: (Person & { day: StaffDay | null; canChange: boolean })[] };
type Month = { month: string; workingDays: number; staff: (Person & Record<'present' | 'late' | 'leave' | 'sick' | 'duty' | 'absent' | 'noRecord', number>)[] };
const COLUMNS = [['present', 'Days in'], ['late', 'Late'], ['leave', 'Leave'], ['sick', 'Sick'], ['duty', 'On duty'], ['absent', 'Absent'], ['noRecord', 'No record']] as const;

export function StaffAttendance() {
  const { can } = useCurrent();
  const [tab, setTab] = useState<'day' | 'month'>('day');
  const [screen, setScreen] = useState(false);
  const view = can('staff.view');
  return (
    <Page title="Staff times" intro="Staff scan a code at the gate when they arrive and leave." action={can('staff.manage', 'users.manage') && <Button look="secondary" onClick={() => setScreen(true)}>Set up the gate screen</Button>}>
      {view ? <><Tabs tabs={[{ id: 'day', label: 'Day' }, { id: 'month', label: 'Month' }]} value={tab} onChange={setTab} />{tab === 'day' ? <DayView /> : <MonthView />}</> : <Card><p className="text-soft">You can set up the screen. The times themselves are for HR, the Headteacher and the Proprietor.</p></Card>}
      {screen && <Screen onClose={() => setScreen(false)} />}
    </Page>
  );
}

function DayView() {
  const [date, setDate] = useState('');
  const [open, setOpen] = useState<Day['staff'][number] | null>(null);
  const q = useGet<Day>(`/staff-attendance/day${date ? `?date=${date}` : ''}`, { every: 60_000 });
  const d = q.data;
  if (!d) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />;
  const n = (f: (x: StaffDay) => unknown) => d.staff.filter((p) => p.day && f(p.day)).length;
  const missing = d.staff.filter((p) => !p.day).length;
  return <>
    <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg">{longDate(d.date)}</h2><p className="text-soft">{d.closed ? `${d.closed}.` : `Work starts at ${d.startAt}.`}</p></div>
      <div className="w-full sm:w-52"><Field label="Day" type="date" value={d.date} onChange={(e) => e.target.value && setDate(e.target.value)} /></div></div>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Signed in" value={n((x) => x.inAt)} note={`of ${d.staff.length} staff`} /><Stat label="Late" value={n((x) => x.late)} warn={!!n((x) => x.late)} /><Stat label="Away" value={n((x) => x.away)} /><Stat label="No record" value={missing} /></div>
    <Card flush><ul className="divide-y divide-line lg:grid lg:grid-cols-2 lg:divide-y-0">{d.staff.map((p) => (
      <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-line px-4 py-2.5 sm:px-5 lg:border-b"><Avatar name={p.fullName} photo={personPhoto(p)} />
        <span className="min-w-0 flex-1"><span className="font-medium">{p.fullName}</span><span className="block text-sm text-soft">{p.day ? hours(p.day) : 'No record'}{p.day?.note && ` · ${p.day.note}`}{p.day?.byHand && ' · typed in'}</span></span>
        {p.day?.late && <Badge tone="gold">Late</Badge>}{p.canChange && <Button look="secondary" aria-label={`Change ${p.fullName}`} onClick={() => setOpen(p)}>Change</Button>}</li>
    ))}</ul></Card>
    {open && <FormDialog title={open.fullName} onClose={() => setOpen(null)} done="Saved." send={(v) => api('PUT', `/staff-attendance/${open.id}/${d.date}`, v)}>{(e) => <>
      <p className="text-soft">{longDate(d.date)}</p>
      <div className="grid grid-cols-2 gap-4"><Field label="In" name="inAt" type="time" defaultValue={open.day?.inAt ?? ''} error={e.inAt} /><Field label="Out" name="outAt" type="time" defaultValue={open.day?.outAt ?? ''} error={e.outAt} /></div>
      <Select label="Or away" name="away" defaultValue={open.day?.away ?? ''}><option value="">Not away</option>{Object.entries(STAFF_AWAY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      {e.away && <p className="text-sm text-danger">{e.away}</p>}
      <Field label="Note (optional)" name="note" maxLength={200} defaultValue={open.day?.note ?? ''} error={e.note} />
      <p className="text-sm text-soft">Leave everything empty to remove the record.</p>
    </>}</FormDialog>}
  </>;
}

function MonthView() {
  const [month, setMonth] = useState(thisDay().slice(0, 7));
  const q = useGet<Month>(`/staff-attendance/month?month=${month}`), d = q.data;
  return <>
    <div className="flex flex-wrap items-end gap-3"><div className="flex-1 sm:max-w-52"><Field label="Month" type="month" value={month} max={thisDay().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
      <Button look="secondary" onClick={() => download(`/staff-attendance/month?month=${month}&format=xlsx`).catch((e: Error) => toast(e.message, true))}><Download className="size-4" aria-hidden />Excel</Button></div>
    {!d ? (q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />) : <Card flush title={`${d.workingDays} working ${d.workingDays === 1 ? 'day' : 'days'}`}>
      <ul className="divide-y divide-line md:hidden">{d.staff.map((p) => <li key={p.id} className="px-4 py-2.5"><p className="font-medium">{p.fullName}</p><p className="flex flex-wrap gap-x-3 text-sm text-soft">{COLUMNS.filter(([k]) => p[k]).map(([k, label]) => <span key={k}><strong className="text-ink">{p[k]}</strong> {label.toLowerCase()}</span>)}</p></li>)}</ul>
      <table className="w-full text-sm max-md:hidden"><thead><tr className="border-b border-line text-left"><th scope="col" className="px-5 py-2.5">Name</th>{COLUMNS.map(([k, label]) => <th key={k} scope="col" className="px-3 py-2.5 text-right">{label}</th>)}</tr></thead>
        <tbody>{d.staff.map((p) => <tr key={p.id} className="border-b border-line last:border-0"><th scope="row" className="px-5 py-2.5 text-left font-medium">{p.fullName}<span className="block text-xs font-normal text-soft">{p.jobTitle}</span></th>{COLUMNS.map(([k]) => <td key={k} className="px-3 text-right tabular-nums">{p[k] || <span className="text-soft">0</span>}</td>)}</tr>)}</tbody></table>
    </Card>}
  </>;
}

function Screen({ onClose }: { onClose: () => void }) {
  const make = useSend(() => api<{ path: string }>('POST', '/staff-attendance/screen'));
  const close = useSend(() => api('DELETE', '/staff-attendance/screen'), () => { toast('Gate sign-in is off.'); onClose(); });
  const link = make.data && location.origin + make.data.path;
  return (
    <Dialog title="Gate screen" onClose={onClose}><div className="space-y-4">
      {link ? <><Notice>The link is ready. It is shown only once.</Notice><p className="rounded-xl border border-line bg-page p-3 font-mono text-sm break-all">{link}</p>
        <div className="flex flex-wrap gap-2"><Button onClick={() => navigator.clipboard.writeText(link).then(() => toast('Link copied.'), () => toast('Copy the link by hand.', true))}>Copy the link</Button><a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 text-sm font-semibold hover:bg-page">Open it here</a></div>
        <p className="text-soft">Open it on a tablet or computer at the gate and leave it on. It needs no sign-in, and shows no names. Anyone who has the link can see the code, so keep it at the gate.</p></>
        : <><p>A screen at the gate shows a code that changes every 30 seconds. Staff scan it with their own phone.</p><p className="text-soft">Making a new link switches the old one off.</p>
          <div className="flex flex-wrap gap-2"><Button busy={make.isPending} onClick={() => make.mutate()}>Make a new link</Button><Button look="danger" busy={close.isPending} onClick={() => close.mutate()}>Switch gate sign-in off</Button></div></>}
      <ErrorNote error={make.error ?? close.error} />
    </div></Dialog>
  );
}
