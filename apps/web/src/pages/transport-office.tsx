import { RUN_LABELS, RUNS, type BusRun } from '@hankra/shared';
import { ChevronDown, MapPin, Plus, TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, useCurrent, useGet, useSend } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, Dialog, ErrorNote, Field, fieldErrors, Figures, inputStyle, linkStyle, Menu, Select, showDate, Skeleton, Tick } from '../ui';
import { longDate, shortDay } from './attendance-parts';
import { Split } from './figures';
import { daysLeft, FormDialog } from './parts';
import { SPLIT, type Trip } from './drive';

type DayData = { date: string; today: string; closed: string | null; left: { id: string; route: string; date: string; run: BusRun }[]; routes: { id: string; name: string; vehicle: string | null; driver: string | null; riders: number; trips: Trip[] }[] };
/** The school's own clock, wherever the reader is. Ghana keeps UTC all year. */
const clock = (iso: string) => new Date(iso).toISOString().slice(11, 16);

export function Today({ day, onDay }: { day: string | null; onDay: (d: string) => void }) {
  const q = useGet<DayData>(`/transport/day${day ? `?date=${day}` : ''}`, { every: 15_000 }), d = q.data;
  if (!d) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />;
  const trips = d.routes.flatMap((r) => r.trips), sum = (k: keyof Trip['counts']) => trips.reduce((n, t) => n + t.counts[k], 0), open = trips.filter((t) => !t.closedAt);
  return <>
    <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg">{longDate(d.date)}</h2><p className="text-soft">{d.closed ?? (d.date === d.today ? 'This page follows the buses by itself.' : 'An earlier day.')}</p></div><div className="w-full sm:w-52"><Field label="Day" type="date" value={d.date} max={d.today} onChange={(e) => e.target.value && onDay(e.target.value)} /></div></div>
    {d.left.map((t) => <p key={t.id} role="alert" className="flex items-start gap-2.5 rounded-xl border border-danger/40 bg-surface px-4 py-3"><TriangleAlert className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden /><span><strong>{t.route}, {RUN_LABELS[t.run].toLowerCase()}, {shortDay(t.date)}</strong> was never finished. Ask the driver whether the bus was empty. <button type="button" className={linkStyle} onClick={() => onDay(t.date)}>Look at that day</button></span></p>)}
    <Figures items={[{ label: 'Trips on the road', value: open.length, note: `${trips.length - open.length} finished` }, { label: 'On a bus now', value: sum('ABOARD'), note: 'children' }, { label: 'Delivered', value: sum('DELIVERED'), note: 'safely, over all trips' }, { label: 'Did not ride', value: sum('MISSED'), note: sum('RETURNED') ? `${sum('RETURNED')} brought back to school` : undefined, bad: sum('RETURNED') > 0 }]} />
    {!d.routes.length && <Card><p className="text-soft">There are no routes yet. Add a bus, then a route with its stops.</p></Card>}
    <div className="grid items-start gap-4 xl:grid-cols-2">{d.routes.map((r) => <Card key={r.id} flush title={r.name} action={<span className="text-sm text-soft">{[r.vehicle ?? 'No bus', r.driver ?? 'No driver'].join(' · ')}</span>}><ul className="divide-y divide-line">{RUNS.map((run) => { const t = r.trips.find((x) => x.run === run); return <li key={run}>{t ? <TripRow t={t} /> : <p className="flex min-h-14 items-center justify-between px-4 sm:px-5"><span className="font-semibold">{RUN_LABELS[run]}</span><span className="text-sm text-soft">Not started, {r.riders} riders</span></p>}</li>; })}</ul></Card>)}</div>
  </>;
}
const tone = { WAITING: 'plain', ABOARD: 'gold', DELIVERED: 'green', MISSED: 'plain', RETURNED: 'red' } as const;
function TripRow({ t }: { t: Trip }) {
  const { can } = useCurrent(), [open, setOpen] = useState(false), c = t.counts;
  return <>
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-left hover:bg-page sm:px-5">
      <span className="min-w-0 flex-1 basis-40"><span className="font-semibold">{RUN_LABELS[t.run]}</span> {t.problem && !t.closedAt ? <Badge tone="red">Problem</Badge> : t.closedAt ? <Badge tone="green">Finished</Badge> : <Badge tone="gold">On the road</Badge>}<span className="block text-sm text-soft">{clock(t.startedAt)}{t.closedAt ? ` to ${clock(t.closedAt)}, bus checked by ${t.closedBy}` : `, started by ${t.startedBy}`}{t.delay && !t.closedAt && ` · ${t.delay.minutes} minutes late`}</span></span>
      <span className="w-full sm:w-56"><Split parts={SPLIT(c)} /><span className="mt-1 block text-sm text-soft">{[c.DELIVERED && `${c.DELIVERED} delivered`, c.ABOARD && `${c.ABOARD} on the bus`, c.WAITING && `${c.WAITING} waiting`, c.MISSED && `${c.MISSED} did not ride`, c.RETURNED && `${c.RETURNED} came back`].filter(Boolean).join(', ')}</span></span><ChevronDown className={`size-5 text-soft ${open ? 'rotate-180' : ''}`} aria-hidden /></button>
    {open && <div className="border-t border-line bg-page/50">{t.problem && <p className="px-4 pt-3 text-danger sm:px-5">{t.problem}</p>}<ul className="divide-y divide-line">{t.rides.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 sm:px-5"><span className="min-w-0 flex-1 basis-40">{can('students.view.all') ? <Link to={`/students/${r.id}?tab=bus`} className="font-medium hover:underline">{r.fullName}</Link> : <span className="font-medium">{r.fullName}</span>} <span className="text-sm text-soft">{r.className}</span><span className="block text-sm text-soft">{[r.stop, r.handedTo && `to ${r.handedTo}`, r.status === 'MISSED' && r.by].filter(Boolean).join(' · ')}</span></span><span className="text-sm tabular-nums text-soft">{r.doneAt ?? r.aboardAt ?? r.dueAt}</span><Badge tone={tone[r.status]}>{r.text}</Badge></li>)}</ul></div>}
  </>;
}

type Vehicle = { id: string; name: string; registration: string; seats: number; isActive: boolean; roadworthyTo: string | null; insuredTo: string | null; nextServiceOn: string | null };
type Stop = { id: string; name: string; gps: string | null; morningAt: string | null; afternoonAt: string | null };
type RiderRow = { id: string; fullName: string; className: string | null; stopId: string; morning: boolean; afternoon: boolean };
type Route = { id: string; name: string; isActive: boolean; vehicleId: string | null; vehicle: string | null; seats: number | null; driverId: string | null; driver: string | null; escortId: string | null; escort: string | null; stops: Stop[]; riders: RiderRow[] };
type Setup = { canEdit: boolean; vehicles: Vehicle[]; routes: Route[]; drivers: { id: string; fullName: string }[] };
const useSetup = () => useGet<Setup>('/transport/setup');

const Ends = ({ on }: { on: string | null }) => { if (!on) return <span className="text-soft">Not recorded</span>; const left = daysLeft(on); return <span className={left <= 30 ? 'font-semibold text-danger' : ''}>{showDate(on)}{left < 0 ? ', has run out' : left <= 30 && `, in ${left} days`}</span>; };
export function Buses() {
  const q = useSetup(), d = q.data;
  const [edit, setEdit] = useState<Vehicle | 'new' | null>(null);
  if (!d) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={4} />;
  const v = edit && edit !== 'new' ? edit : null;
  return <>
    {d.canEdit && <div className="flex justify-end"><Button onClick={() => setEdit('new')}>Add bus</Button></div>}
    {!d.vehicles.length && <Card><p className="text-soft">No bus yet.</p></Card>}
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{d.vehicles.map((x) => <Card key={x.id} title={x.name} action={d.canEdit && <Button look="secondary" aria-label={`Edit ${x.name}`} onClick={() => setEdit(x)}>Edit</Button>}><p className="mb-3 text-soft">{x.registration} · {x.seats} seats {!x.isActive && <Badge>Not in use</Badge>}</p>
      <dl className="grid grid-cols-[8.5rem_1fr] gap-y-2 text-sm"><dt className="text-soft">Roadworthy until</dt><dd><Ends on={x.roadworthyTo} /></dd><dt className="text-soft">Insured until</dt><dd><Ends on={x.insuredTo} /></dd><dt className="text-soft">Next service</dt><dd><Ends on={x.nextServiceOn} /></dd><dt className="text-soft">Drives</dt><dd>{d.routes.filter((r) => r.vehicleId === x.id && r.isActive).map((r) => r.name).join(', ') || <span className="text-soft">No route</span>}</dd></dl></Card>)}</div>
    {edit && <FormDialog title={v ? v.name : 'Add bus'} onClose={() => setEdit(null)} done="Saved." send={(f) => api(v ? 'PUT' : 'POST', `/transport/vehicles${v ? `/${v.id}` : ''}`, { ...f, isActive: v ? f.isActive === 'on' : true })}>{(e) => <>
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Name" name="name" required maxLength={40} placeholder="Bus 1" defaultValue={v?.name} error={e.name} /><Field label="Registration" name="registration" required maxLength={20} placeholder="GR 1234-20" defaultValue={v?.registration} error={e.registration} />
        <Field label="Seats for children" name="seats" type="number" min={1} max={200} required defaultValue={v?.seats} error={e.seats} /><Field label="Roadworthy until" name="roadworthyTo" type="date" defaultValue={v?.roadworthyTo ?? ''} error={e.roadworthyTo} /><Field label="Insured until" name="insuredTo" type="date" defaultValue={v?.insuredTo ?? ''} error={e.insuredTo} /><Field label="Next service" name="nextServiceOn" type="date" defaultValue={v?.nextServiceOn ?? ''} error={e.nextServiceOn} /></div>
      {v && <Tick label="In use" name="isActive" defaultChecked={v.isActive} />}</>}</FormDialog>}
  </>;
}

export function RoutesTab() {
  const q = useSetup(), d = q.data;
  const [edit, setEdit] = useState<Route | 'new' | null>(null), [seat, setSeat] = useState<{ route: Route; rider?: RiderRow } | null>(null), [open, setOpen] = useState<string | null>(null);
  const drop = useSend((id: string) => api('DELETE', `/transport/riders/${id}`), () => toast('Taken off the bus.'));
  if (!d) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />;
  return <>
    {d.canEdit && <div className="flex justify-end"><Button onClick={() => setEdit('new')}>Add route</Button></div>}
    <ErrorNote error={drop.error} />
    {!d.routes.length && <Card><p className="text-soft">No routes yet. A route has a bus, a driver, and stops in order.</p></Card>}
    <div className="space-y-4">{d.routes.map((r) => { const am = r.riders.filter((x) => x.morning).length, pm = r.riders.filter((x) => x.afternoon).length, full = r.seats !== null && Math.max(am, pm) >= r.seats, shown = open ?? d.routes[0]!.id;
      return <Card key={r.id} flush title={<>{r.name} {!r.isActive && <Badge>Not in use</Badge>}</>} action={<span className="flex gap-2">{d.canEdit && <><Button look="secondary" disabled={!r.isActive} onClick={() => setSeat({ route: r })}><Plus className="size-4" aria-hidden />Give a seat</Button><Button look="secondary" aria-label={`Edit ${r.name}`} onClick={() => setEdit(r)}>Edit</Button></>}</span>}>
        <dl className="grid grid-cols-2 gap-px bg-line text-sm lg:grid-cols-4">{([['Bus', r.vehicle ?? 'Not chosen'], ['Driver', r.driver ?? 'Not chosen'], ['Escort', r.escort ?? 'Nobody'], ['Seats taken', r.seats === null ? `${Math.max(am, pm)}` : `${Math.max(am, pm)} of ${r.seats}${full ? ', full' : ''}`]] as const).map(([k, v]) => <div key={k} className="bg-surface px-4 py-2.5 sm:px-5"><dt className="text-soft">{k}</dt><dd className="font-semibold">{v}</dd></div>)}</dl>
        <button type="button" aria-expanded={shown === r.id} onClick={() => setOpen(shown === r.id ? '' : r.id)} className="flex min-h-12 w-full items-center justify-between border-t border-line px-4 font-semibold hover:bg-page sm:px-5"><span>{r.stops.length} stops, {r.riders.length} children</span><ChevronDown className={`size-5 text-soft ${shown === r.id ? 'rotate-180' : ''}`} aria-hidden /></button>
        {shown === r.id && <ol className="border-t border-line px-4 py-3 sm:px-5">{r.stops.map((s, i) => { const own = r.riders.filter((x) => x.stopId === s.id); return <li key={s.id} className="relative pb-4 pl-8 last:pb-0"><span aria-hidden className={`absolute top-2 bottom-0 left-[9px] w-0.5 bg-line ${i === r.stops.length - 1 ? 'hidden' : ''}`} /><span aria-hidden className="absolute top-0.5 left-0 grid size-5 place-items-center rounded-full bg-mark"><MapPin className="size-3 text-surface" /></span>
          <p className="flex flex-wrap items-baseline gap-x-3"><strong>{s.name}</strong><span className="text-sm text-soft">{[s.morningAt && `${s.morningAt} morning`, s.afternoonAt && `${s.afternoonAt} afternoon`, s.gps].filter(Boolean).join(' · ')}</span></p>
          {own.length ? <ul className="mt-1.5 grid gap-x-6 sm:grid-cols-2">{own.map((x) => <li key={x.id} className="flex min-h-11 items-center gap-2 border-t border-line text-sm"><span className="min-w-0 flex-1"><span className="font-medium">{x.fullName}</span> <span className="text-soft">{x.className}{x.morning !== x.afternoon && `, ${x.morning ? 'mornings' : 'afternoons'} only`}</span></span>{d.canEdit && <Menu label="" name={`More for ${x.fullName}`} items={[{ label: 'Change stop or trips', onClick: () => setSeat({ route: r, rider: x }) }, { label: 'Take off the bus', danger: true, onClick: () => { if (confirm(`Take ${x.fullName} off the bus?`)) drop.mutate(x.id); } }]} />}</li>)}</ul> : <p className="text-sm text-soft">Nobody gets on here.</p>}</li>; })}</ol>}
      </Card>; })}</div>
    {edit && <EditRoute d={d} r={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    {seat && <Seat d={d} {...seat} onClose={() => setSeat(null)} />}
  </>;
}
function Seat({ d, route, rider, onClose }: { d: Setup; route: Route; rider?: RiderRow; onClose: () => void }) {
  const students = useGet<{ id: string; fullName: string; className: string | null; route: string | null }[]>('/transport/students').data;
  const [q, setQ] = useState(''), [who, setWho] = useState<{ id: string; fullName: string; route: string | null } | null>(rider ? { ...rider, route: route.name } : null);
  const found = q.trim().length < 2 ? [] : (students ?? []).filter((s) => s.fullName.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6);
  return <FormDialog title={who ? `A seat for ${who.fullName}` : 'Who rides on this route?'} onClose={onClose} done="Saved. The family has been told." send={async (v) => { if (!who) throw new Error('Choose a student first.'); return api('PUT', '/transport/riders', { studentId: who.id, stopId: v.stopId, morning: v.morning === 'on', afternoon: v.afternoon === 'on' }); }}>{(e) => <>
    {!who ? <><Field label="Student" type="search" value={q} autoFocus autoComplete="off" placeholder="Type a name" onChange={(x) => setQ(x.target.value)} /><ul className="space-y-1">{found.map((s) => <li key={s.id}><button type="button" onClick={() => setWho(s)} className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-line px-3 text-left hover:bg-page"><span className="flex-1 font-medium">{s.fullName}</span><span className="text-sm text-soft">{[s.className, s.route && `now on ${s.route}`].filter(Boolean).join(', ')}</span></button></li>)}</ul></> : <>
      {who.route && !rider && <p className="rounded-xl bg-warn/20 px-3 py-2.5 text-sm text-warn-ink">{who.fullName} now rides on {who.route}. Saving moves them here.</p>}
      <Select label="Stop" name="stopId" defaultValue={rider?.stopId}>{d.routes.find((r) => r.id === route.id)!.stops.map((s) => <option key={s.id} value={s.id}>{s.name}{s.morningAt && `, ${s.morningAt}`}</option>)}</Select>
      <div className="grid gap-2 sm:grid-cols-2"><Tick name="morning" label="To school" defaultChecked={rider?.morning ?? true} /><Tick name="afternoon" label="Going home" defaultChecked={rider?.afternoon ?? true} /></div>{e.morning && <p className="text-sm text-danger">{e.morning}</p>}</>}
  </>}</FormDialog>;
}
type Draft = { key: number; id?: string; name: string; gps: string; morningAt: string; afternoonAt: string };
function EditRoute({ d, r, onClose }: { d: Setup; r: Route | null; onClose: () => void }) {
  const blank = (key: number): Draft => ({ key, name: '', gps: '', morningAt: '', afternoonAt: '' });
  const [v, setV] = useState({ name: r?.name ?? '', vehicleId: r?.vehicleId ?? '', driverId: r?.driverId ?? '', escortId: r?.escortId ?? '', isActive: r?.isActive ?? true });
  const [stops, setStops] = useState<Draft[]>(() => r?.stops.map((s, key) => ({ key, id: s.id, name: s.name, gps: s.gps ?? '', morningAt: s.morningAt ?? '', afternoonAt: s.afternoonAt ?? '' })) ?? [blank(0)]);
  const save = useSend(() => api(r ? 'PUT' : 'POST', `/transport/routes${r ? `/${r.id}` : ''}`, { ...v, stops: stops.map(({ key: _, ...s }) => s) }), () => { toast('Route saved.'); onClose(); });
  const e = fieldErrors(save.error), set = (key: number, patch: Partial<Draft>) => setStops(stops.map((s) => (s.key === key ? { ...s, ...patch } : s))), move = (i: number, by: number) => { const list = [...stops], [x] = list.splice(i, 1); list.splice(i + by, 0, x!); setStops(list); };
  const people = (label: string, k: 'driverId' | 'escortId') => <div><Select label={label} value={v[k]} onChange={(x) => setV({ ...v, [k]: x.target.value })}><option value="">Not chosen</option>{d.drivers.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</Select>{e[k] && <p className="mt-1.5 text-sm text-danger">{e[k]}</p>}</div>;
  return <Dialog title={r ? r.name : 'Add route'} onClose={onClose} wide><form className="space-y-5" onSubmit={(x) => { x.preventDefault(); save.mutate(); }}>
    <div className="grid gap-4 sm:grid-cols-2"><Field label="Name" required maxLength={60} value={v.name} onChange={(x) => setV({ ...v, name: x.target.value })} placeholder="Madina and Adenta" error={e.name} /><Select label="Bus" value={v.vehicleId} onChange={(x) => setV({ ...v, vehicleId: x.target.value })}><option value="">Not chosen</option>{d.vehicles.filter((x) => x.isActive || x.id === v.vehicleId).map((x) => <option key={x.id} value={x.id}>{x.name}, {x.seats} seats</option>)}</Select>{people('Driver', 'driverId')}{people('Escort (optional)', 'escortId')}</div>
    <p className="text-sm text-soft">Drivers and escorts are people with the role Driver / Escort. Both can use Driver mode on this route.</p>
    <fieldset className="space-y-3"><legend className="mb-2 font-semibold">Stops, in the order of the morning</legend>{stops.map((s, i) => <div key={s.key} className="grid grid-cols-2 gap-2 rounded-xl border border-line p-3 lg:grid-cols-[1fr_9rem_7.5rem_7.5rem_auto] lg:items-end">
      <label className="text-sm max-lg:col-span-2"><span className="mb-1 block font-semibold">Stop {i + 1}</span><input required maxLength={80} value={s.name} onChange={(x) => set(s.key, { name: x.target.value })} className={`${inputStyle} border-line`} /></label><label className="text-sm max-lg:col-span-2"><span className="mb-1 block">GhanaPost GPS</span><input maxLength={20} value={s.gps} placeholder="GM-014-1234" onChange={(x) => set(s.key, { gps: x.target.value })} className={`${inputStyle} border-line`} /></label>
      <label className="text-sm"><span className="mb-1 block">Morning</span><input type="time" value={s.morningAt} onChange={(x) => set(s.key, { morningAt: x.target.value })} className={`${inputStyle} border-line`} /></label><label className="text-sm"><span className="mb-1 block">Afternoon</span><input type="time" value={s.afternoonAt} onChange={(x) => set(s.key, { afternoonAt: x.target.value })} className={`${inputStyle} border-line`} /></label>
      <span className="flex justify-end max-lg:col-span-2"><button type="button" aria-label={`Move ${s.name || 'stop'} up`} disabled={!i} onClick={() => move(i, -1)} className="grid size-11 place-items-center rounded-lg hover:bg-page disabled:opacity-30"><ChevronDown className="size-4 rotate-180" /></button><button type="button" aria-label={`Move ${s.name || 'stop'} down`} disabled={i === stops.length - 1} onClick={() => move(i, 1)} className="grid size-11 place-items-center rounded-lg hover:bg-page disabled:opacity-30"><ChevronDown className="size-4" /></button><button type="button" aria-label={`Remove ${s.name || 'stop'}`} disabled={stops.length === 1} onClick={() => setStops(stops.filter((x) => x.key !== s.key))} className="grid size-11 place-items-center rounded-lg hover:bg-page disabled:opacity-30"><X className="size-4" /></button></span></div>)}
      <Button look="secondary" onClick={() => setStops([...stops, blank(Math.max(...stops.map((s) => s.key)) + 1)])}>Add a stop</Button></fieldset>
    {r && <Tick label="In use" checked={v.isActive} onChange={(x) => setV({ ...v, isActive: x.target.checked })} />}
    <ErrorNote error={save.error} /><Button type="submit" busy={save.isPending}>Save route</Button></form></Dialog>;
}
