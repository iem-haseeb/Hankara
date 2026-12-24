import { RUN_LABELS, RUNS, type BusRun, type RideStatus } from '@hankra/shared';
import { Bus as BusIcon, Check, CircleAlert, Clock, Phone as PhoneIcon, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { api, photoUrl, useGet, useSend, type BusRide } from '../api';
import { toast } from '../state';
import { Avatar, Button, Card, Dialog, ErrorNote, Field, Skeleton, TextArea } from '../ui';
import { Split } from './figures';
import { FormDialog } from './parts';

type DriveData = { date: string; closed: string | null; routes: { id: string; name: string; vehicle: { name: string; registration: string; seats: number } | null; stops: { name: string; morningAt: string | null; afternoonAt: string | null }[]; morning: number; afternoon: number; trips: { id: string; run: BusRun; date: string; closedAt: string | null }[] }[] };
export type Rider = Omit<BusRide, 'tripId'> & { id: string; fullName: string; photoId: string | null; className: string | null; by: string | null };
type Person = { fullName: string; relationship: string; phone: string | null; mayCollect: boolean };
type Counts = Record<RideStatus, number>;
export type Trip = { id: string; run: BusRun; date: string; startedAt: string; startedBy: string; closedAt: string | null; closedBy: string | null; problem: string | null; delay: { minutes: number; why: string | null } | null; counts: Counts; rides: Rider[] };
type Running = Trip & { route: string; vehicle: string | null; canDrive: boolean; people: Record<string, Person[]>; today: Record<string, string> };

export const SPLIT = (c: Counts) => [{ n: c.DELIVERED, className: 'bg-mark', label: 'delivered' }, { n: c.ABOARD, className: 'bg-warn', label: 'on the bus' }, { n: c.WAITING, className: 'bg-line', label: 'waiting' }, { n: c.MISSED + c.RETURNED, className: 'bg-ink/60', label: 'not riding' }];
const big = 'min-h-13 flex-1 text-base lg:min-h-13';

/** Made for one hand, outside, in the sun: large buttons, one stop at a time. */
export function Drive() {
  const q = useGet<DriveData>('/transport/drive'), d = q.data;
  const [tripId, setTrip] = useState<string | null>(null);
  const start = useSend(({ route, run }: { route: string; run: BusRun }) => api<{ id: string }>('POST', `/transport/routes/${route}/trips`, { run }), (t) => setTrip(t.id));
  if (!d) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={4} />;
  const open = tripId ?? d.routes.flatMap((r) => r.trips).find((t) => !t.closedAt)?.id;
  if (open) return <OnTheRoad id={open} onLeave={() => setTrip(null)} />;
  return <div className="mx-auto max-w-2xl space-y-4">
    {d.closed && <p className="rounded-xl bg-warn/20 px-4 py-3 text-warn-ink">{d.closed}. Start a trip only if the bus really runs today.</p>}
    <ErrorNote error={start.error} />
    {d.routes.length ? d.routes.map((r) => <Card key={r.id} title={r.name} action={r.vehicle && <span className="text-sm text-soft">{r.vehicle.name}, {r.vehicle.registration}</span>}>
      <div className="grid gap-3 sm:grid-cols-2">{RUNS.map((run) => { const t = r.trips.find((x) => x.run === run && x.date === d.date), n = run === 'MORNING' ? r.morning : r.afternoon, times = r.stops.map((s) => (run === 'MORNING' ? s.morningAt : s.afternoonAt)).filter((x) => x !== null).sort();
        return t ? <div key={run} className="flex min-h-22 items-center justify-between gap-2 rounded-2xl border border-line px-4"><span><strong className="block text-lg">{RUN_LABELS[run]}</strong><span className="text-soft">Finished</span></span><Check className="size-6 text-brand-ink" aria-hidden /></div>
          : <button key={run} type="button" disabled={!n || start.isPending} onClick={() => start.mutate({ route: r.id, run })} className="min-h-22 rounded-2xl bg-brand px-4 text-left text-on-brand hover:bg-brand-strong disabled:opacity-55"><strong className="block text-lg">Start: {RUN_LABELS[run].toLowerCase()}</strong><span className="text-accent-on-brand">{n} {n === 1 ? 'child' : 'children'}{times.length > 0 && `, first stop ${times[0]}`}</span></button>; })}</div>
    </Card>) : <Card><p className="flex items-center gap-3 text-soft"><BusIcon className="size-5" aria-hidden />You are not on a route yet. The transport office puts you on one.</p></Card>}
  </div>;
}

function OnTheRoad({ id, onLeave }: { id: string; onLeave: () => void }) {
  const q = useGet<Running>(`/transport/trips/${id}`, { every: 20_000 }), t = q.data;
  const [ask, setAsk] = useState<'delay' | 'problem' | 'close' | { hand: Rider } | null>(null);
  const tap = useSend(({ r, status, handedTo }: { r: Rider; status: RideStatus; handedTo?: string }) => api('PUT', `/transport/trips/${id}/riders/${r.id}`, { status, handedTo }), () => setAsk((a) => (a && typeof a === 'object' ? null : a)));
  const arrived = useSend(() => api('POST', `/transport/trips/${id}/arrived`), () => toast('Every family has been told.'));
  if (!t) return q.error ? <div className="space-y-3"><ErrorNote error={q.error} /><Button look="secondary" onClick={() => q.refetch()}>Try again</Button></div> : <Skeleton rows={6} />;
  const am = t.run === 'MORNING', waiting = t.rides.filter((r) => r.status === 'WAITING'), aboard = t.rides.filter((r) => r.status === 'ABOARD'), done = t.rides.filter((r) => !['WAITING', 'ABOARD'].includes(r.status));
  if (t.closedAt) return <div className="mx-auto max-w-2xl space-y-4"><Card><p className="flex items-center gap-3 font-display text-xl font-bold"><Check className="size-6 text-brand-ink" aria-hidden />Trip finished</p><p className="mt-1 text-soft">{t.counts.DELIVERED} {am ? 'arrived at school' : 'handed over'}, {t.counts.MISSED} did not ride{t.counts.RETURNED ? `, ${t.counts.RETURNED} back at school` : ''}.</p></Card><Button onClick={onLeave}>Back to my trips</Button></div>;
  // In the morning children get on stop by stop. Going home they all get on at school, then leave stop by stop.
  const boarding = am ? waiting : waiting, next = am ? waiting[0]?.stop : waiting.length ? null : aboard[0]?.stop, here = am ? waiting.filter((r) => r.stop === next) : waiting.length ? waiting : aboard.filter((r) => r.stop === next);
  const later = (am ? waiting : waiting.length ? [] : aboard).filter((r) => r.stop !== next);
  const busy = (r: Rider) => tap.isPending && tap.variables?.r.id === r.id;
  const go = (r: Rider, status: RideStatus) => tap.mutate({ r, status });
  const person = (r: Rider) => <div className="flex items-center gap-3"><Avatar name={r.fullName} photo={photoUrl(r)} /><p className="min-w-0 flex-1"><strong className="block text-lg leading-tight">{r.fullName}</strong><span className="text-sm text-soft">{r.className}</span></p>{t.people[r.id]?.filter((p) => p.phone).slice(0, 1).map((p) => <a key={p.phone} href={`tel:${p.phone}`} aria-label={`Call ${p.fullName}, ${p.relationship} of ${r.fullName}`} className="grid size-12 shrink-0 place-items-center rounded-xl border border-line"><PhoneIcon className="size-5" aria-hidden /></a>)}</div>;
  return <div className="mx-auto max-w-2xl space-y-4">
    <Card><div className="flex flex-wrap items-baseline justify-between gap-x-4"><p className="font-display text-xl font-bold">{t.route}, {RUN_LABELS[t.run].toLowerCase()}</p><p className="text-soft">{t.vehicle}</p></div>
      <p className="mt-2 mb-2 text-sm"><strong className="text-lg tabular-nums">{aboard.length}</strong> on the bus · <strong className="tabular-nums">{waiting.length}</strong> {am ? 'to pick up' : 'to get on'} · <strong className="tabular-nums">{t.counts.DELIVERED}</strong> {am ? 'at school' : 'home'}</p><Split thick parts={SPLIT(t.counts)} />
      {t.delay && <p className="mt-3 text-sm text-warn-ink">Families know the bus is {t.delay.minutes} minutes late.</p>}{t.problem && <p className="mt-3 text-sm text-danger">Reported: {t.problem}</p>}</Card>
    <ErrorNote error={tap.error ?? arrived.error ?? q.error} />
    {here.length > 0 && <section className="overflow-hidden rounded-2xl border-2 border-brand-ink bg-surface">
      <header className="flex items-center justify-between gap-3 bg-brand px-4 py-3 text-on-brand"><div><p className="text-sm text-accent-on-brand">{next ? 'Next stop' : 'At school'}</p><h2 className="text-xl">{next ?? 'Everyone gets on'}</h2></div>{next && here[0]!.dueAt && <p className="font-display text-2xl font-bold tabular-nums">{here[0]!.dueAt}</p>}</header>
      <ul className="divide-y divide-line">{here.map((r) => <li key={r.id} className="space-y-3 p-4">{person(r)}
        {t.today[r.id] && <p className="rounded-xl bg-warn/20 px-3 py-2 text-sm text-warn-ink">Today, approved by the school: {t.today[r.id]}</p>}
        {!am && r.status === 'ABOARD' ? <><p className="text-sm">May collect: <strong>{t.people[r.id]?.filter((p) => p.mayCollect).map((p) => `${p.fullName} (${p.relationship.toLowerCase()})`).join(', ') || 'nobody is recorded, call the school'}</strong></p>
          <div className="flex gap-2"><Button className={big} disabled={tap.isPending} onClick={() => setAsk({ hand: r })}>Hand over</Button><Button look="danger" className={big} busy={busy(r)} disabled={tap.isPending} onClick={() => { if (confirm(`Nobody is here for ${r.fullName}? They go back to school, and the family and the office are told.`)) go(r, 'RETURNED'); }}>Nobody is here</Button></div></>
          : <div className="flex gap-2"><Button className={big} busy={busy(r) && tap.variables?.status === 'ABOARD'} disabled={tap.isPending} onClick={() => go(r, 'ABOARD')}>On the bus</Button><Button look="secondary" className={big} busy={busy(r) && tap.variables?.status === 'MISSED'} disabled={tap.isPending} onClick={() => { if (confirm(am ? `${r.fullName} is not at the stop? The family is told.` : `${r.fullName} does not ride home? The family is told.`)) go(r, 'MISSED'); }}>{am ? 'Not here' : 'Not riding'}</Button></div>}</li>)}</ul></section>}
    {am && !boarding.length && aboard.length > 0 && <Button className="min-h-15 w-full text-lg lg:min-h-15" busy={arrived.isPending} onClick={() => arrived.mutate()}>We are at school: {aboard.length} arrived</Button>}
    {!waiting.length && !aboard.length && <Button className="min-h-15 w-full text-lg lg:min-h-15" onClick={() => setAsk('close')}>Finish the trip</Button>}
    {later.length > 0 && <Card flush title="After that"><ul className="divide-y divide-line">{[...new Set(later.map((r) => r.stop))].map((s) => { const own = later.filter((r) => r.stop === s); return <li key={s} className="flex min-h-13 items-center gap-4 px-4 py-2 sm:px-5"><span className="w-12 tabular-nums">{own[0]!.dueAt}</span><span className="min-w-0 flex-1"><strong>{s}</strong><span className="block text-sm text-soft">{own.map((r) => r.fullName).join(', ')}</span></span></li>; })}</ul></Card>}
    {(am ? aboard.length > 0 : done.length > 0) || done.length > 0 ? <Card flush title="Marked"><ul className="divide-y divide-line">{[...(am || waiting.length ? aboard : []), ...done].map((r) => <li key={r.id} className="flex min-h-13 items-center gap-3 px-4 py-1.5 sm:px-5"><span className="min-w-0 flex-1"><span className="font-medium">{r.fullName}</span><span className="block text-sm text-soft">{[r.text, r.doneAt ?? r.aboardAt, r.handedTo, r.status === 'MISSED' && r.by?.endsWith('told the school') && r.by].filter(Boolean).join(', ')}</span></span><Button look="secondary" aria-label={`Undo for ${r.fullName}`} disabled={tap.isPending} onClick={() => { if (confirm(`Undo the last tap for ${r.fullName}? The family is told if they have read it.`)) go(r, 'WAITING'); }}><Undo2 className="size-4" aria-hidden />Undo</Button></li>)}</ul></Card> : null}
    <div className="flex gap-2"><Button look="secondary" className={big} onClick={() => setAsk('delay')}><Clock className="size-5" aria-hidden />Bus is late</Button><Button look="danger" className={big} onClick={() => setAsk('problem')}><CircleAlert className="size-5" aria-hidden />Problem</Button></div>
    {ask === 'delay' && <FormDialog title="How late is the bus?" onClose={() => setAsk(null)} button="Tell the families" done="The families have been told." send={(v) => api('POST', `/transport/trips/${id}/delay`, v)}>{(e) => <><Field label="Minutes" name="minutes" type="number" min={5} max={240} required defaultValue={15} error={e.minutes} /><Field label="Why (optional)" name="why" maxLength={200} placeholder="Traffic" error={e.why} /></>}</FormDialog>}
    {ask === 'problem' && <FormDialog title="What happened?" onClose={() => setAsk(null)} button="Tell the school" done="The school has been told." send={(v) => api('POST', `/transport/trips/${id}/problem`, v)}>{(e) => <><p className="text-soft">In danger, call 112 first. The office and the Headteacher get this at once.</p><TextArea label="Say it in a few words" name="problem" rows={3} required maxLength={500} error={e.problem} /></>}</FormDialog>}
    {ask === 'close' && <Finish id={id} onClose={() => setAsk(null)} />}
    {ask && typeof ask === 'object' && <HandOver r={ask.hand} people={(t.people[ask.hand.id] ?? []).filter((p) => p.mayCollect)} today={t.today[ask.hand.id]} busy={tap.isPending} error={tap.error} onClose={() => setAsk(null)} onGive={(handedTo) => tap.mutate({ r: ask.hand, status: 'DELIVERED', handedTo })} />}
  </div>;
}
function HandOver({ r, people, today, busy, error, onClose, onGive }: { r: Rider; people: Person[]; today?: string; busy: boolean; error: Error | null; onClose: () => void; onGive: (to: string) => void }) {
  const [other, setOther] = useState('');
  return <Dialog title={`Who collects ${r.fullName}?`} onClose={onClose}><div className="space-y-3">
    {people.map((p) => <Button key={p.fullName} className="min-h-15 w-full justify-start text-base lg:min-h-15" busy={busy} onClick={() => onGive(`${p.fullName}, ${p.relationship.toLowerCase()}`)}>{p.fullName}<span className="font-normal text-accent-on-brand">{p.relationship}</span></Button>)}
    {today && <div className="space-y-3 rounded-xl border border-line p-3"><p className="text-sm">The school approved for today: <strong>{today}</strong></p><form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); onGive(`${other.trim()}, approved for today`); }}><div className="min-w-0 flex-1 basis-48"><Field label="Their name" value={other} required maxLength={80} onChange={(e) => setOther(e.target.value)} /></div><Button type="submit" busy={busy}>Hand over</Button></form></div>}
    <p className="text-sm text-soft">Someone else is here? Do not hand the child over. Call the school first.</p><ErrorNote error={error} /></div></Dialog>;
}
function Finish({ id, onClose }: { id: string; onClose: () => void }) {
  const [sure, setSure] = useState(false);
  const close = useSend(() => api('POST', `/transport/trips/${id}/close`), () => { toast('Trip finished. Thank you.'); onClose(); });
  return <Dialog title="Is the bus empty?" onClose={onClose}><div className="space-y-4"><p>Walk through the whole bus. Look on and under every seat, to the last row.</p>
    <label className="flex min-h-15 cursor-pointer items-center gap-4 rounded-xl border border-line px-4 py-3 font-semibold"><input type="checkbox" className="size-6 accent-brand" checked={sure} onChange={(e) => setSure(e.target.checked)} />I walked through the bus and every seat is empty</label>
    <ErrorNote error={close.error} /><Button className="min-h-13 w-full text-base lg:min-h-13" disabled={!sure} busy={close.isPending} onClick={() => close.mutate()}>Finish the trip</Button></div></Dialog>;
}
