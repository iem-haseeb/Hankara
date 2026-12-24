import { ACTIVITY_KINDS, type ActivityKind } from '@hankra/shared';
import { Eye, EyeOff, FileCheck, Trophy, UsersRound } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, useCurrent, useGet, useSend, type Activity, type ActivityChild, type ActivityPage as Detail, type ClassSummary } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, Checks, ErrorNote, Field, Figures, linkStyle, Loaded, Menu, Page, Select, showDate, showTime, Skeleton, TextArea, Tick } from '../ui';
import { Chips, DateLeaf, Split } from './figures';
import { EditFiles, Facts, Files, FormDialog, Prose } from './parts';

const when = (a: Activity) => [a.startsOn && (a.endsOn && a.endsOn !== a.startsOn ? `${showDate(a.startsOn)} to ${showDate(a.endsOn)}` : showDate(a.startsOn)), a.timetable].filter(Boolean).join(', ');
const forWhom = (a: Activity) => (a.classes.length ? a.classes.map((c) => c.name).join(', ') : 'Whole school');

function Standing({ a, c }: { a: Pick<Activity, 'kind' | 'open' | 'askAll'>; c: ActivityChild }) {
  const student = !!useCurrent().me.studentId;
  if (c.status === 'YES') return c.stale && a.open && !student ? <Badge tone="gold">Changed, answer again</Badge> : <Badge tone="green">{a.kind === 'PERMISSION' ? 'You said yes' : 'Taking part'}</Badge>;
  if (c.status === 'NO') return <Badge>{a.kind === 'PERMISSION' ? 'You said no' : 'Not taking part'}</Badge>;
  if (!a.open) return <Badge>No answer given</Badge>;
  if (c.status === 'ASKED') return <Badge tone="gold">{student ? 'Waiting for your parent' : 'Would like to join'}</Badge>;
  return a.askAll ? <Badge tone="gold">{student ? 'Waiting for your parent' : 'Needs your answer'}</Badge> : <Badge>Open to join</Badge>;
}

const KINDS = Object.keys(ACTIVITY_KINDS) as ActivityKind[];
/** How the answers stand: yes, no, and nobody has said yet. */
const Answered = ({ s, a }: { s: NonNullable<Activity['staff']>; a: Pick<Activity, 'askAll' | 'capacity'> }) => {
  const rest = a.askAll ? Math.max(0, s.invited - s.yes - s.no) : a.capacity ? Math.max(0, a.capacity - s.yes) : 0;
  return <span className="block min-w-0"><span className="block text-sm"><strong className="tabular-nums">{a.askAll ? s.yes + s.no : s.yes}</strong> <span className="text-soft">{a.askAll ? `of ${s.invited} answered` : a.capacity ? `of ${a.capacity} places taken` : 'taking part'}</span></span>
    {(a.askAll || !!a.capacity) && <span className="mt-1 block"><Split parts={[{ n: s.yes, className: 'bg-mark', label: 'yes' }, { n: a.askAll ? s.no : 0, className: 'bg-ink/60', label: 'no' }, { n: rest, className: 'bg-line', label: a.askAll ? 'no answer yet' : 'free' }]} /></span>}</span>;
};

export function Activities() {
  const { can, me } = useCurrent();
  const list = useGet<Activity[]>('/activities');
  const [adding, setAdding] = useState(false);
  const [past, setPast] = useState<'open' | 'past'>('open');
  const [kind, setKind] = useState<ActivityKind | ''>('');
  const staff = can('activities.manage', 'activities.run'), today = new Date().toISOString().slice(0, 10);
  // The nearest date first. Clubs have no single date, so they come after.
  const near = (x: Activity, y: Activity) => ((x.startsOn && x.startsOn >= today ? x.startsOn : '9') + y.name).localeCompare((y.startsOn && y.startsOn >= today ? y.startsOn : '9') + y.name);
  const row = (a: Activity, mine: boolean) => (
    <li key={a.id}><Link to={`/activities/${a.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-3 hover:bg-page sm:px-5">
      <DateLeaf iso={a.kind === 'CLUB' || a.kind === 'SPORT' ? null : a.startsOn ?? a.replyBy} empty={a.kind === 'SPORT' ? <Trophy className="size-5" /> : a.kind === 'PERMISSION' ? <FileCheck className="size-5" /> : <UsersRound className="size-5" />} />
      <span className="min-w-0 flex-1 basis-44"><span className="block font-semibold">{a.name}</span><span className="block text-sm text-soft">{[ACTIVITY_KINDS[a.kind], when(a), !mine && forWhom(a)].filter(Boolean).join(' · ')}</span>{a.open && a.replyBy && <span className="block text-sm text-soft">Answer by {showDate(a.replyBy)}</span>}</span>
      {mine ? <span className="flex flex-wrap items-center gap-2 text-sm max-sm:w-full max-sm:pl-17">{a.children.map((c) => <span key={c.id}>{!me.studentId && `${c.fullName.split(' ')[0]} `}<Standing a={a} c={c} /></span>)}</span>
        : <span className="w-full max-sm:pl-17 sm:w-52"><Answered s={a.staff!} a={a} />{a.staff!.asked > 0 && <span className="mt-1 block"><Badge tone="gold">{a.staff!.asked} waiting for a parent</Badge></span>}</span>}
    </Link></li>
  );
  const group = ({ title, rows, mine, action }: { title: string; rows: Activity[]; mine: boolean; action?: React.ReactNode }) => <Card key={title} flush title={title} action={action}>{rows.length ? <ul className="divide-y divide-line">{rows.map((a) => row(a, mine))}</ul> : <p className="px-5 py-6 text-soft">Nothing here.</p>}</Card>;
  return (
    <Page title="Activities" intro={staff ? 'Clubs, sports, trips and events, and what you ask parents to approve.' : me.studentId ? 'Clubs, sports, trips and events. A parent says yes before you can take part.' : 'Clubs, sports and trips, and what the school asks you to approve.'}
      action={staff && <Button onClick={() => setAdding(true)}>Add activity or request</Button>}>
      <Loaded query={list} empty={staff ? 'Nothing yet. Add a club, a team, a trip, or a question for parents.' : 'Nothing yet. New clubs, trips and requests appear here.'}>{(all) => {
        const rows = all.filter((a) => !kind || a.kind === kind).sort(near), family = rows.filter((a) => a.children.length), waits = (a: Activity) => !me.studentId && a.children.some((c) => c.waiting), joined = (a: Activity) => a.children.some((c) => c.status === 'YES') && a.open && a.kind !== 'PERMISSION';
        const run = rows.filter((a) => a.staff), open = run.filter((a) => a.open), missing = all.filter((a) => a.staff && a.open && a.askAll);
        const taking = family.filter((a) => !waits(a) && joined(a)), rest = family.filter((a) => !waits(a) && !joined(a) && a.open), over = family.filter((a) => !waits(a) && !a.open);
        return <div className="space-y-5">
          {staff && <Figures items={[
            { label: 'Open now', value: all.filter((a) => a.staff && a.open).length, note: 'activities and requests' }, { label: 'Answers still missing', value: missing.reduce((n, a) => n + Math.max(0, a.staff!.invited - a.staff!.yes - a.staff!.no), 0), note: `on ${missing.length} ${missing.length === 1 ? 'request' : 'requests'}` },
            { label: 'Waiting for a parent', value: all.reduce((n, a) => n + (a.open ? a.staff?.asked ?? 0 : 0), 0), note: 'students who want to join' }, { label: 'Taking part', value: all.reduce((n, a) => n + (a.open && a.kind !== 'PERMISSION' ? a.staff?.yes ?? 0 : 0), 0), note: 'places in clubs, teams and trips' }]} />}
          <Chips label="Kind" value={kind} onChange={setKind} options={[{ id: '' as const, label: 'Everything' }, ...KINDS.filter((k) => all.some((a) => a.kind === k)).map((k) => ({ id: k, label: ACTIVITY_KINDS[k] }))]} />
          {family.some(waits) && group({ title: 'Needs your answer', rows: family.filter(waits), mine: true })}
          {taking.length > 0 && group({ title: 'Taking part', rows: taking, mine: true })}
          {rest.length > 0 && group({ title: staff ? 'For my children' : 'Open now', rows: rest, mine: true })}
          {staff && group({ title: 'At school', rows: past === 'open' ? open : run.filter((a) => !a.open), mine: false, action: <Chips label="Which" value={past} onChange={setPast} options={[{ id: 'open', label: 'Open', n: open.length }, { id: 'past', label: 'Closed or past', n: run.length - open.length }]} /> })}
          {!staff && over.length > 0 && group({ title: 'Past', rows: over, mine: true })}
          {!staff && !family.length && <Card><p className="text-soft">Nothing of this kind.</p></Card>}
        </div>;
      }}</Loaded>
      {adding && <EditActivity onClose={() => setAdding(false)} />}
    </Page>
  );
}

export function ActivityPage() {
  const { id } = useParams();
  const go = useNavigate();
  const { data: a, error } = useGet<Detail>(`/activities/${id}`);
  const [editing, setEditing] = useState(false);
  const close = useSend((closed: boolean) => api('POST', `/activities/${id}/closed`, { closed }), () => toast('Saved.'));
  const remove = useSend(() => api('DELETE', `/activities/${id}`), () => { toast('Removed.'); void go('/activities', { replace: true }); });
  const back = <Link to="/activities" className={`${linkStyle} inline-block`}>All activities</Link>;
  if (!a) return error ? <div className="space-y-3"><ErrorNote error={error} />{back}</div> : <Skeleton rows={6} />;
  const answered = !!a.staff && a.staff.yes + a.staff.no > 0;
  const about = <Card title="About"><div className="space-y-5">{a.details && <Prose>{a.details}</Prose>}<Facts rows={([
    ['When', when({ ...a, children: [] })], ['Where', a.place], ['For', a.staff && forWhom({ ...a, children: [] })], ['Led by', a.leader && <Link to={`/people/${a.leader.id}`} className={linkStyle}>{a.leader.fullName}</Link>], ['Places', a.capacity], ['Answer by', a.replyBy && showDate(a.replyBy)],
  ] as [string, React.ReactNode][]).filter(([, v]) => v)} />
    {(a.files.length > 0 || a.canEdit) && <div><h3 className="mb-2 text-sm">Files{a.canEdit && <span className="ml-1 font-sans font-normal tracking-normal text-soft">such as a letter or a packing list</span>}</h3>{a.canEdit ? <EditFiles files={a.files} path={`/activities/${a.id}/files`} /> : <Files files={a.files} />}</div>}</div></Card>;
  return (
    <div className="space-y-5">
      {back}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl sm:text-[1.75rem]">{a.name}</h1><p className="mt-2 flex flex-wrap gap-2"><Badge tone="green">{ACTIVITY_KINDS[a.kind]}</Badge>{a.closed ? <Badge tone="red">Closed</Badge> : !a.open && <Badge>Past</Badge>}{a.askAll && a.open && <Badge tone="gold">Every family is asked</Badge>}</p></div>
        {a.canEdit && <div className="flex flex-wrap gap-2">
          {!a.closed && <Button look="secondary" onClick={() => setEditing(true)}>Edit</Button>}
          <Menu items={[{ label: a.closed ? 'Open again' : 'Close', onClick: () => { if (a.closed || confirm(`Close “${a.name}”? Families can no longer answer. You can open it again.`)) close.mutate(!a.closed); } }, !answered && { label: 'Remove', danger: true, onClick: () => { if (confirm(`Remove “${a.name}”? This cannot be undone.`)) remove.mutate(); } }]} />
        </div>}
      </header>
      <ErrorNote error={close.error ?? remove.error} />
      {a.answers ? <>{a.children.map((c) => <Answer key={c.id} a={a} c={c} />)}<div className="grid items-start gap-4 xl:grid-cols-[22rem_minmax(0,1fr)] xl:gap-6">{about}<div className="min-w-0 space-y-4"><Answers a={a} rows={a.answers} /></div></div></>
        : <div className="grid items-start gap-4 lg:grid-cols-2 xl:gap-6">{about}<div className="space-y-4">{a.children.map((c) => <Answer key={c.id} a={a} c={c} />)}</div></div>}
      {editing && <EditActivity a={a} onClose={() => setEditing(false)} />}
    </div>
  );
}

/** A parent says yes or no for one child. A student can only ask. */
function Answer({ a, c }: { a: Detail; c: Detail['children'][number] }) {
  const { me } = useCurrent();
  const [again, setAgain] = useState(false);
  const [note, setNote] = useState(c.note ?? '');
  const send = useSend((answer: 'YES' | 'NO') => api('PUT', `/activities/${a.id}/replies/${c.id}`, { answer, note }), () => { setAgain(false); toast('Your answer is saved.'); });
  const ask = useSend(() => api('POST', `/activities/${a.id}/ask`), () => toast('Your parents have been asked.'));
  const given = c.status === 'YES' || c.status === 'NO';
  const permission = a.kind === 'PERMISSION';
  if (me.studentId) return (
    <Card title="Taking part" action={<Standing a={a} c={c} />}>
      {c.status === null && a.open && !a.askAll ? <div className="space-y-3"><p>Would you like to join? A parent has to say yes first.</p><Button busy={ask.isPending} onClick={() => ask.mutate()}>Ask my parents</Button><ErrorNote error={ask.error} /></div>
        : <p>{c.status === 'YES' ? 'You have a place.' : c.status === 'NO' ? 'The answer was no. Talk to your parents if you have questions.' : a.open ? 'Your parents have been asked. You will get a notice when they answer.' : 'This is over.'}</p>}
    </Card>
  );
  return (
    <Card title={c.fullName} action={<Standing a={a} c={c} />}>
      <div className="space-y-4">
        {c.status === 'ASKED' && <p>{c.fullName} would like to join and asked on {showDate(c.at!)}.</p>}
        {given && <p className="text-soft">{c.status === 'YES' ? 'Yes' : 'No'}, answered by {c.by} on {showTime(c.at!)}.{c.note && !again && !c.stale && <span className="mt-1 block text-ink">“{c.note}”</span>}</p>}
        {c.stale && a.open && <p className="rounded-xl bg-warn/20 px-3 py-2.5 text-warn-ink">The school changed the details after you said yes. Please read them and answer again.</p>}
        {a.open ? <div><p className="mb-2 text-sm text-soft">Is there a form to sign, or a paper the school needs? Add a photo of it here.</p><EditFiles files={c.files} path={`/activities/${a.id}/replies/${c.id}/files`} /></div> : <Files files={c.files} />}
        {!a.open ? !given && <p className="text-soft">It is too late to answer here. Contact the school.</p>
          : given && !c.stale && !again ? <Button look="secondary" onClick={() => setAgain(true)}>Change my answer</Button> : <>
            <TextArea label="Note to the school, if needed" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex flex-wrap gap-2"><Button busy={send.isPending} onClick={() => send.mutate('YES')}>{permission ? 'Yes, I agree' : `Yes, ${c.fullName.split(' ')[0]} may take part`}</Button>
              {(a.askAll || c.status) && <Button look="secondary" disabled={send.isPending} onClick={() => send.mutate('NO')}>{permission ? 'No, I do not agree' : 'No'}</Button>}</div>
          </>}
        <ErrorNote error={send.error} />
      </div>
    </Card>
  );
}

type Reply = NonNullable<Detail['answers']>[number];
const SHOW = { all: 'Everyone', YES: 'Yes', NO: 'No', none: 'No answer yet', unread: 'Not opened yet' } as const;
function Answers({ a, rows }: { a: Detail; rows: Reply[] }) {
  const [show, setShow] = useState<keyof typeof SHOW>(a.askAll ? 'all' : 'YES');
  const enter = useSend(({ id, answer }: { id: string; answer: 'YES' | 'NO' }) => api('PUT', `/activities/${a.id}/replies/${id}`, { answer }), () => toast('Answer saved.'));
  const is = (r: Reply, k: keyof typeof SHOW) => k === 'all' || (k === 'unread' ? !r.seenAt && !r.at : k === 'none' ? r.status === null || r.status === 'ASKED' : r.status === k);
  const found = rows.filter((r) => is(r, show));
  return <>
    <Figures items={[{ label: 'Yes', value: a.staff!.yes, note: a.capacity ? `of ${a.capacity} places` : undefined }, { label: 'No', value: a.staff!.no },
      { label: a.askAll ? 'No answer yet' : 'Waiting for a parent', value: a.askAll ? Math.max(0, a.staff!.invited - a.staff!.yes - a.staff!.no) : a.staff!.asked },
      { label: 'Read by families', value: `${rows.filter((r) => r.seenAt).length} of ${rows.filter((r) => r.canSee).length}`, note: rows.some((r) => !r.canSee) ? `${rows.filter((r) => !r.canSee).length} have no account` : undefined }]} />
    <Card flush title="Answers" action={<select aria-label="Show answers" value={show} onChange={(e) => setShow(e.target.value as keyof typeof SHOW)} className="min-h-11 lg:min-h-10 rounded-xl border border-line bg-surface px-3 text-sm">{Object.entries(SHOW).map(([k, v]) => <option key={k} value={k}>{v} ({rows.filter((r) => is(r, k as keyof typeof SHOW)).length})</option>)}</select>}>
      {enter.error && <div className="p-5"><ErrorNote error={enter.error} /></div>}
      {found.length ? <ul className="divide-y divide-line">{found.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
          <span className="min-w-52 flex-1"><Link to={`/students/${r.id}`} className="font-semibold hover:underline">{r.fullName}</Link> <span className="text-sm text-soft">{r.className}</span>
            {r.at && <span className="block text-sm text-soft">{r.status === 'ASKED' ? `Asked to join ${showTime(r.at)}` : `${r.onPaper ? 'Entered' : 'Answered'} by ${r.by}, ${showTime(r.at)}`}</span>}{!r.at && <span className="flex items-center gap-1.5 text-sm text-soft">{r.seenAt ? <><Eye className="size-4" aria-hidden />Read {showTime(r.seenAt)}</> : r.canSee ? <><EyeOff className="size-4" aria-hidden />Not opened yet</> : 'No parent has an account'}</span>}{r.note && <span className="block text-sm">“{r.note}”</span>}{r.files.length > 0 && <span className="mt-2 block max-w-sm"><Files files={r.files} /></span>}</span>
          {r.stale ? <Badge tone="gold">Yes, before the change</Badge> : r.status === 'YES' ? <Badge tone="green">Yes</Badge> : r.status === 'NO' ? <Badge tone="red">No</Badge> : <Badge>{r.status === 'ASKED' ? 'Would like to join' : 'No answer yet'}</Badge>}
          {a.canEdit && !a.closed && <span className="flex gap-2">{(['YES', 'NO'] as const).filter((k) => r.status !== k || r.stale).map((k) => <Button key={k} look="secondary" disabled={enter.isPending} aria-label={`Enter ${k === 'YES' ? 'yes' : 'no'} for ${r.fullName}`} onClick={() => { if (confirm(`Record that a parent of ${r.fullName} said ${k === 'YES' ? 'yes' : 'no'}? Your name is kept with the answer.`)) enter.mutate({ id: r.id, answer: k }); }}>{k === 'YES' ? 'Yes' : 'No'}</Button>)}</span>}
        </li>
      ))}</ul> : <p className="px-5 py-6 text-soft">Nobody here.</p>}
      {a.canEdit && !a.closed && <p className="border-t border-line px-5 py-3 text-sm text-soft">Use the Yes and No buttons only for an answer on paper or by phone. A parent with an account is told about it.</p>}
    </Card>
  </>;
}

function EditActivity({ a, onClose }: { a?: Detail; onClose: () => void }) {
  const { can } = useCurrent();
  const go = useNavigate();
  const office = can('activities.manage');
  const classes = useGet<ClassSummary[]>('/classes').data;
  const leaders = useGet<{ id: string; fullName: string }[]>('/activities/leaders', { enabled: office }).data;
  const [kind, setKind] = useState<ActivityKind>(a?.kind ?? 'CLUB');
  const [classIds, setClassIds] = useState(a?.classes.map((c) => c.id) ?? []);
  if (!classes || (office && !leaders)) return null;
  const permission = kind === 'PERMISSION';
  const options = classes.filter((c) => office || c.mine || classIds.includes(c.id)).map((c) => ({ value: c.id, label: c.name }));
  return (
    <FormDialog title={a ? 'Edit' : 'Add activity or request'} onClose={onClose} done="Saved." button={a ? 'Save' : 'Send to families'}
      send={async (v) => {
        const body = { ...v, kind, classIds, askAll: !!v.askAll };
        if (a) return api('PUT', `/activities/${a.id}`, body);
        const made = await api<{ id: string }>('POST', '/activities', body);
        void go(`/activities/${made.id}`);
      }}>{(e) => <>
        <Select label="What is it?" value={kind} onChange={(x) => setKind(x.target.value as ActivityKind)} disabled={a?.kind === 'PERMISSION'}>{(Object.entries(ACTIVITY_KINDS) as [ActivityKind, string][]).filter(([k]) => !a || a.kind === 'PERMISSION' || k !== 'PERMISSION').map(([k, label]) => <option key={k} value={k}>{k === 'PERMISSION' ? 'Permission only, such as photos or first aid' : label}</option>)}</Select>
        <Field label={permission ? 'What do you ask permission for?' : 'Name'} name="name" required maxLength={120} defaultValue={a?.name} error={e.name} />
        <TextArea label="Details" name="details" rows={4} maxLength={5000} defaultValue={a?.details ?? ''} error={e.details} hint={permission ? 'Say exactly what a parent agrees to, and until when.' : 'What to bring, cost, transport, who goes along.'} />
        {!permission && <div className="grid gap-4 sm:grid-cols-2">
          <Field label={kind === 'TRIP' || kind === 'EVENT' ? 'Date' : 'Starts on'} name="startsOn" type="date" defaultValue={a?.startsOn ?? ''} error={e.startsOn} /><Field label="Ends on" name="endsOn" type="date" defaultValue={a?.endsOn ?? ''} error={e.endsOn} />
          <Field label="Days and times" name="timetable" maxLength={160} defaultValue={a?.timetable ?? ''} error={e.timetable} placeholder="Tuesdays, 3 to 4 pm" /><Field label="Place" name="place" maxLength={160} defaultValue={a?.place ?? ''} error={e.place} />
          <Field label="Places" name="capacity" type="number" min={1} max={5000} defaultValue={a?.capacity ?? ''} error={e.capacity} hint="Empty means no limit." />
          {office && <Select label="Led by" name="leaderId" defaultValue={a?.leader?.id ?? ''}><option value="">Nobody yet</option>{leaders!.map((l) => <option key={l.id} value={l.id}>{l.fullName}</option>)}</Select>}
        </div>}
        <Field label="Answer by" name="replyBy" type="date" defaultValue={a?.replyBy ?? ''} error={e.replyBy} />
        {!permission && <Tick name="askAll" label="Every family must answer" hint="For a trip, for example. Leave it off if children join when they like." defaultChecked={a?.askAll} />}
        <Checks legend={office ? 'Classes. Choose none for the whole school' : 'Classes'} options={options} value={classIds} onChange={setClassIds} error={e.classIds} />
        {a && <p className="text-sm text-soft">If you change the name, details, dates, times or place, parents who said yes are asked to answer again.</p>}
      </>}</FormDialog>
  );
}
