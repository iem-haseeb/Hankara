import { RUN_LABELS, RUNS, type BusRun } from '@hankra/shared';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, useCurrent, useGet, useSend, type Bus, type BusRide } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, ErrorNote, Field, linkStyle, Page, Select, Skeleton, Tabs } from '../ui';
import { shortDay, thisDay } from './attendance-parts';
import { Drive } from './drive';
import { Kids, Steps, useKid } from './figures';
import { Facts, FormDialog, Phone } from './parts';
import { Buses, RoutesTab, Today } from './transport-office';

export function TransportPage() {
  const { can } = useCurrent();
  const [params, setParams] = useSearchParams();
  const office = can('transport.view', 'transport.manage'), family = can('students.view.children', 'students.view.self');
  const tabs = [...(can('transport.drive') ? [{ id: 'drive', label: 'My trips' }] : []), ...(office ? [{ id: 'today', label: 'Today' }, { id: 'routes', label: 'Routes and riders' }, { id: 'buses', label: 'Buses' }] : []), ...(can('transport.manage') ? [{ id: 'drive', label: 'Drive a trip' }] : []), ...(family ? [{ id: 'mine', label: can('students.view.self') ? 'My bus' : 'My children' }] : [])];
  const wanted = params.get('child') && family ? 'mine' : params.get('show'), tab = tabs.find((t) => t.id === wanted)?.id ?? tabs[0]?.id;
  return (
    <Page title={tab === 'drive' ? 'Driver mode' : office ? 'Transport' : 'School bus'}>
      <Tabs tabs={tabs} value={tab ?? ''} onChange={(show) => setParams({ show })} />
      {tab === 'drive' && <Drive />}
      {tab === 'today' && <Today day={params.get('day')} onDay={(day) => setParams({ show: 'today', day })} />}
      {tab === 'routes' && <RoutesTab />}
      {tab === 'buses' && <Buses />}
      {tab === 'mine' && <MyBus first={params.get('child')} />}
    </Page>
  );
}

type Kid = { id: string; fullName: string; photoId: string | null; className: string | null; bus: Bus | null; canTell: boolean };
function MyBus({ first }: { first: string | null }) {
  const q = useGet<Kid[]>('/transport/mine', { every: 20_000 });
  const [kid, choose] = useKid(q.data, first);
  if (!q.data) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={5} />;
  if (!kid) return <Card><p className="text-soft">No children are linked to your account yet. Ask the school office.</p></Card>;
  return <><Kids list={q.data} value={kid.id} onChange={choose} />{kid.bus ? <BusView key={kid.id} id={kid.id} name={kid.fullName} bus={kid.bus} canTell={kid.canTell} /> : <Card><p className="text-soft">{kid.fullName} does not go by school bus. Would you like a seat? <Link className={linkStyle} to={`/requests?new=1&kind=OTHER&child=${kid.id}`}>Ask the school</Link></p></Card>}</>;
}

/** Where the child is on one trip, from the stop to the door. */
export function RideSteps({ r }: { r: BusRide }) {
  const am = r.run === 'MORNING', missed = r.status === 'MISSED', back = r.status === 'RETURNED';
  return <Steps steps={missed ? [{ label: r.text, note: r.doneAt ?? undefined, done: true, bad: true }] : [
    { label: am ? `At the stop, ${r.stop}` : 'At school', note: am && r.dueAt ? `due ${r.dueAt}` : undefined, done: true },
    { label: 'On the bus', note: r.aboardAt, done: !!r.aboardAt },
    { label: back ? 'Back at school' : am ? 'At school' : `Dropped off, ${r.stop}`, note: r.doneAt ?? (!am && r.dueAt ? `due ${r.dueAt}` : undefined), done: !!r.doneAt, bad: back }]} />;
}
export function BusView({ id, name, bus, canTell }: { id: string; name: string; bus: Bus; canTell: boolean }) {
  const [telling, setTelling] = useState(false);
  const undo = useSend((o: Bus['off'][number]) => api('PUT', `/transport/students/${id}/day-off`, { ...o, off: false }), () => toast('The bus will expect your child again.'));
  return <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] xl:gap-6">
    <div className="min-w-0 space-y-4">
      {bus.today.length ? bus.today.map((r) => <Card key={r.tripId} title={RUN_LABELS[r.run]} action={r.running ? <Badge tone="green">Bus is on the way</Badge> : <Badge>Trip finished</Badge>}>
        <p className="mb-4 font-display text-2xl font-bold">{r.text}{(r.doneAt ?? r.aboardAt) && <span className="ml-2 font-sans text-base font-normal text-soft">{r.doneAt ?? r.aboardAt}</span>}</p>
        <RideSteps r={r} />
        {r.delay && <p className="mt-4 rounded-xl bg-warn/20 px-3 py-2.5 text-warn-ink">The bus is about {r.delay.minutes} minutes late{r.delay.why && `: ${r.delay.why}`}.</p>}
        {r.handedTo && <p className="mt-4">Collected by <strong>{r.handedTo}</strong></p>}
      </Card>) : <Card title="Today"><p className="text-soft">No trip has started today. You get a notice when {name.split(' ')[0]} gets on the bus, arrives, and is dropped off.</p></Card>}
      {bus.past.length > 0 && <Card flush title="Earlier trips"><ul className="divide-y divide-line">{bus.past.map((r) => <li key={r.tripId} className="flex flex-wrap items-center gap-x-4 px-4 py-2.5 sm:px-5"><span className="w-28 font-medium">{shortDay(r.date)}</span><span className="w-24 text-sm text-soft">{RUN_LABELS[r.run]}</span><span className="min-w-0 flex-1 basis-40 text-sm">{r.text}{r.handedTo && `, ${r.handedTo}`}</span><span className="text-sm tabular-nums text-soft">{[r.aboardAt, r.doneAt].filter(Boolean).join(' to ')}</span></li>)}</ul></Card>}
    </div>
    <div className="min-w-0 space-y-4">
      <Card title={bus.route}><Facts rows={([['Stop', bus.stop], ['Morning', bus.morning ? bus.morningAt ?? 'Ask the school' : 'Does not ride'], ['Afternoon', bus.afternoon ? bus.afternoonAt ?? 'Ask the school' : 'Does not ride'], ['Bus', bus.vehicle], ['Driver', bus.driver], ['Phone', bus.driverPhone && <Phone n={bus.driverPhone} />]] as [string, React.ReactNode][]).filter(([, v]) => v)} /></Card>
      {canTell && <Card title="Not riding" action={<Button look="secondary" onClick={() => setTelling(true)}>Tell the bus</Button>}>{bus.off.length ? <ul className="divide-y divide-line">{bus.off.map((o) => <li key={o.date + o.run} className="flex min-h-11 items-center gap-3 py-1"><span className="flex-1"><strong>{shortDay(o.date)}</strong> <span className="text-soft">{RUN_LABELS[o.run]}</span></span><Button look="secondary" disabled={undo.isPending} onClick={() => undo.mutate(o)}>Rides again</Button></li>)}</ul> : <p className="text-soft">When your child stays home or you drive them yourself, say so here. The bus then does not wait.</p>}<ErrorNote error={undo.error} /></Card>}
    </div>
    {telling && <DayOff id={id} name={name} onClose={() => setTelling(false)} />}
  </div>;
}
export function DayOff({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  return <FormDialog title={`${name} will not ride`} onClose={onClose} done="The driver has been told." button="Tell the bus" send={async (v) => { for (const run of v.run === 'BOTH' ? RUNS : [v.run as BusRun]) await api('PUT', `/transport/students/${id}/day-off`, { date: v.date, run, off: true }); }}>{(e) => <div className="grid gap-4 sm:grid-cols-2">
    <Field label="Day" name="date" type="date" required min={thisDay()} defaultValue={thisDay()} error={e.date} /><Select label="Which trip" name="run" defaultValue="BOTH"><option value="BOTH">Both trips</option>{RUNS.map((r) => <option key={r} value={r}>{RUN_LABELS[r]}</option>)}</Select></div>}</FormDialog>;
}
/** On the child's own page. Nothing shows for a child who does not go by bus. */
export function StudentBus({ id, name }: { id: string; name: string }) {
  const { can } = useCurrent(), own = can('students.view.children');
  const mine = useGet<Kid[]>('/transport/mine', { enabled: own }).data;
  const canTell = can('transport.manage') || !!mine?.some((k) => k.id === id && k.canTell);
  const q = useGet<{ bus: Bus | null }>(`/transport/students/${id}`, { every: 30_000 });
  if (!q.data) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={4} />;
  return q.data.bus ? <BusView id={id} name={name} bus={q.data.bus} canTell={canTell} /> : <Card><p className="text-soft">{name} does not go by school bus.</p></Card>;
}
