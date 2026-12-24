import { money, REQUEST_KINDS, RUN_LABELS, type Ageing, type AttendanceCode, type BusRun, type Counts, type LessonChange, type RequestKind, type RequestStatus } from '@hankra/shared';
import { Banknote, BookOpen, Bus as BusIcon, CalendarCheck, CalendarClock, ChevronRight, CircleCheck, ClipboardCheck, FileBadge, Megaphone, MessageSquareText, Package, Receipt, ReceiptText, Truck, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { actionText, line } from '../activity';
import { photoUrl, useCurrent, useGet, type Bus, type School } from '../api';
import { Code, CodeBar, CountLine, shortDay, thisDay, type Rate } from './attendance-parts';
import { Split } from './figures';
import { Until } from './person';
import { RequestBadge } from './requests';
import { changeText, type Change } from './timetable';
import { Avatar, Badge, BarList, Card, DayColumns, ErrorNote, Figures, Page, showDate, showTime, Skeleton, Stat, TaskRow, linkStyle } from '../ui';

type TermInfo = { name: string; startsOn: string; endsOn: string; year?: string };
type Dashboard = {
  term?: { current: TermInfo | null; next: TermInfo | null; today: string };
  students?: { total: number; newThisMonth: number; withoutClass: number; withoutParent: number; withoutContact: number; withoutDocuments: number; byClass: { id: string; name: string; students: number; hasTeacher: boolean }[] };
  people?: { staff: number; parents: number; teachers: number; invited: number; online: number };
  signIns?: { day: string; people: number }[];
  activity?: { id: string; actorName: string | null; action: string; detail: Record<string, unknown> | null; createdAt: string }[];
  classes?: { id: string; name: string; students: number }[];
  toMark?: number;
  spending?: { today: number; month: number; waiting: { count: number; amount: number }; toPay: { count: number; amount: number } };
  stock?: { items: number; low: number; lowest: { id: string; name: string; unit: string; quantity: number }[]; waiting: number; ordered: number };
  announcements?: { id: string; title: string; sentBy: string; createdAt: string; isNew: boolean }[];
  fees?: { today: number; month: number; owed: number; students: number };
  expiring?: { id: string; fullName: string; what: string; on: string }[];
  registers?: { date: string; dueAt: string; overdue: boolean; counts: Counts; classes: { id: string; name: string; sent: boolean; mine: boolean }[] };
  toApprove?: { id: string; termId: string; name: string; term: string }[];
  lessons?: { startsAt: string; endsAt: string; className: string; subject: string; room: string | null }[];
  clock?: { inAt: string | null; outAt: string | null };
  requests?: { id: string; kind: RequestKind; fullName: string; className: string | null; createdAt: string; isNew: boolean }[];
  buses?: { id: string; route: string; run: BusRun; date: string; open: boolean; problem: string | null; delay: number | null; aboard: number; children: number }[];
  children?: { today: { closed: string | null; code: AttendanceCode | null }; bus: Bus | null; requests: { id: string; kind: RequestKind; status: RequestStatus; seen: boolean }[]; lessons: { startsAt: string; endsAt: string; what: string; room: string | null }[]; changes: Change[]; marks: { id: string; title: string; subject: string; mark: number; maxMark: number }[]; homework: { id: string; title: string; subject: string; dueOn: string }[]; fees: Ageing | null; attendance: Rate; card: { id: string; term: { name: string } } | null; due: number; toAnswer: number; joined: { id: string; name: string; timetable: string | null }[]; id: string; photoId: string | null; fullName: string; admissionNo: string; className: string | null; teachers: string[] }[];
};

const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function Home() {
  const { me, can } = useCurrent();
  const query = useGet<Dashboard>('/dashboard', { every: 60_000 });
  const d = query.data;
  const hour = new Date().getHours();
  const nothingYet = d && !d.students && !d.people && !d.classes && !d.children && !can('transport.drive', 'transport.manage', 'timetable.manage', 'inventory.view') && !me.isPlatformAdmin && me.school;
  const office = !!(d?.students || d?.people);
  return (
    <Page title={`Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, ${me.fullName}`} intro={d?.term && <TermLine {...d.term} canEdit={can('academics.manage')} />}>
      {!d ? (query.error ? <ErrorNote error={query.error} /> : <Skeleton rows={5} />) : <>
        {d.registers?.classes.filter((c) => c.mine && !c.sent).map((c) => <Link key={c.id} to={`/attendance/${c.id}/${d.registers!.date}`} className="flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-2xl bg-brand px-5 py-3.5 text-on-brand hover:bg-brand-strong"><span className="font-display text-lg font-bold">Mark the {c.name} register</span><span className="font-semibold text-accent-on-brand">{d.registers!.overdue ? `Was due at ${d.registers!.dueAt}` : `Due ${d.registers!.dueAt}`}</span></Link>)}
        {can('transport.drive') && <Link to="/transport" className="flex min-h-20 items-center gap-4 rounded-2xl bg-brand px-5 py-4 text-on-brand hover:bg-brand-strong"><BusIcon className="size-7" aria-hidden /><span className="flex-1"><strong className="block font-display text-xl">Driver mode</strong><span className="text-accent-on-brand">Start a trip, or go on with the one you are on</span></span><ChevronRight className="size-5" aria-hidden /></Link>}
        {!office && <NewsCard list={d.announcements} />}
        {office && <Figures items={[
          d.students && { label: 'Students', value: d.students.total, note: `${d.students.newThisMonth} new in 30 days`, to: '/students' },
          d.people && { label: 'Staff', value: d.people.staff, note: count(d.people.teachers, 'teacher'), to: '/people' },
          d.fees && { label: 'Fees received this month', value: money(d.fees.month), note: d.fees.today ? `${money(d.fees.today)} today` : 'None today', to: '/fees?tab=payments' },
          d.fees ? { label: 'Fees still to pay', value: money(d.fees.owed), note: count(d.fees.students, 'student'), to: '/fees?tab=arrears', bad: d.fees.owed > 0 } : d.people && { label: 'Parents with accounts', value: d.people.parents },
        ]} />}
        {(d.spending || d.stock) && <Figures items={[
          d.spending && { label: 'Spent this month', value: money(d.spending.month), note: d.spending.today ? `${money(d.spending.today)} today` : 'None today', to: '/spending' },
          d.spending && { label: 'Vouchers waiting for approval', value: d.spending.waiting.count, note: money(d.spending.waiting.amount), to: '/spending?tab=vouchers&show=WAITING' },
          d.spending && { label: 'Vouchers to be paid', value: d.spending.toPay.count, note: money(d.spending.toPay.amount), to: '/spending?tab=vouchers&show=APPROVED' },
          d.stock && { label: 'Stock running low', value: d.stock.low, note: `of ${count(d.stock.items, 'item')}`, to: '/stock?tab=items&show=low', bad: d.stock.low > 0 },
          !d.spending && d.stock && { label: 'Orders waiting for approval', value: d.stock.waiting, to: '/stock?tab=orders' },
          !d.spending && d.stock && { label: 'Orders on the way', value: d.stock.ordered, to: '/stock?tab=orders' },
        ]} />}
        <div className={office || d.lessons ? 'grid items-start gap-4 lg:grid-cols-[1fr_20rem] xl:gap-6' : 'space-y-5'}>
          <div className="min-w-0 space-y-4 xl:space-y-6">
            <ToDo d={d} />
            {!office && <Renew list={d.expiring} />}
            {!office && <Low d={d.stock} />}
            {d.classes && <Card flush title="My classes">{d.classes.length ? <ul className="divide-y divide-line">{d.classes.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 sm:px-5"><Link to={`/classes/${c.id}`} className="group min-w-32 flex-1"><span className="block font-semibold group-hover:underline">{c.name}</span><span className="text-sm text-soft">{count(c.students, 'student')}</span></Link>
                <span className="flex gap-5 text-sm"><Link className={`${linkStyle} inline-flex min-h-11 items-center`} to={`/attendance?show=day`}>Register</Link><Link className={`${linkStyle} inline-flex min-h-11 items-center`} to={`/students?class=${encodeURIComponent(c.name)}`}>Students</Link></span></li>))}</ul> : <p className="px-5 py-6 text-soft">No classes are assigned to you yet. Ask the school office.</p>}</Card>}
            {d.children && (d.children.length ? <div className={d.children.length > 1 ? 'grid items-start gap-4 lg:grid-cols-2 xl:gap-6' : ''}>{d.children.map((c) => <Child key={c.id} c={c} alone={d.children!.length === 1 && !d.lessons} />)}</div> : <Card><p className="text-soft">No children are linked to your account yet. Ask the school office.</p></Card>)}
            {d.students && <Card title="Students by class">{d.students.byClass.length
              ? <BarList unit="students" rows={d.students.byClass.map((c) => ({ name: c.name, value: c.students, note: c.hasTeacher ? undefined : 'No teacher' }))} /> : <p className="text-soft">No classes yet.</p>}</Card>}
          </div>
          {(office || d.lessons) && <div className="min-w-0 space-y-4 xl:space-y-6">
            {!!d.lessons && <Card title="My lessons today" action={<Link className={linkStyle} to="/timetable">My week</Link>} flush>{d.lessons.length ? <ol className="divide-y divide-line">{d.lessons.map((l) => <li key={l.startsAt + l.className} className="flex min-h-11 items-center gap-4 px-4 py-2 sm:px-5"><span className="w-12 font-semibold tabular-nums">{l.startsAt}</span><span className="min-w-0 flex-1"><span className="font-medium">{l.subject}</span>, {l.className}</span>{l.room && <span className="text-sm text-soft">{l.room}</span>}</li>)}</ol> : <p className="px-5 py-5 text-soft">No lessons today.</p>}</Card>}
            {office && <NewsCard list={d.announcements} />}
            {office && <Quick />}
            {office && <Low d={d.stock} />}
            {d.buses && <Buses list={d.buses} />}
            {office && <Renew list={d.expiring} />}
            {d.registers && d.registers.classes.length > 1 && <Card title="Registers today" action={<Link className={linkStyle} to="/attendance">Open</Link>}><p><strong>{d.registers.classes.filter((c) => c.sent).length} of {d.registers.classes.length}</strong> sent</p><div className="mt-2 space-y-1.5"><CodeBar counts={d.registers.counts} /><CountLine counts={d.registers.counts} /></div></Card>}
            {d.signIns && <Card title="Signing in, last 14 days"><DayColumns unit="people" rows={d.signIns.map((s) => ({ day: s.day, value: s.people }))} /></Card>}
            {d.activity && <Card flush title="Latest changes" action={<Link className={linkStyle} to="/activity">See all</Link>}>
              {d.activity.length ? <ul className="divide-y divide-line">{d.activity.map((a) => (
                <li key={a.id} className="px-5 py-3 text-sm"><p><strong>{a.actorName ?? 'Hankra'}</strong> {actionText(a.action)} <span className="text-soft">· {showTime(a.createdAt)}</span></p>
                  {a.detail && <p className="truncate text-soft">{Object.entries(a.detail).map(([k, v]) => line(a.action, k, v)).join(' · ')}</p>}</li>
              ))}</ul> : <p className="px-5 py-6 text-soft">Nothing yet.</p>}
            </Card>}
          </div>}
        </div>
        {!office && can('timetable.manage', 'inventory.manage') && <Quick />}
        {!office && d.buses && <Buses list={d.buses} />}
        {!!d.children?.length && can('students.view.children') && <AskSchool />}
        {(d.children || nothingYet) && <Contact />}
        {nothingYet && <Card title="Your tools are on the way">Your account is ready. The screens for your role arrive with their module.</Card>}
      </>}
      {me.isPlatformAdmin && <PlatformSummary />}
      {!me.school && !me.isPlatformAdmin && <Card title="No active school">Your account is not active at any school. Contact the school office.</Card>}
    </Page>
  );
}

/** News from the school, the newest first. What has passed its last day is only on the full list. */
function NewsCard({ list }: { list: Dashboard['announcements'] }) {
  if (!list?.length) return null;
  return <Card flush title="Announcements" action={<Link to="/announcements" className={linkStyle}>All</Link>}><ul className="divide-y divide-line">{list.map((a) => <li key={a.id}><Link to={`/announcements/${a.id}`} className="flex min-h-13 items-center gap-3 px-4 py-2.5 hover:bg-page sm:px-5"><Megaphone className={`size-5 shrink-0 ${a.isNew ? 'text-warn-ink' : 'text-brand-ink'}`} aria-hidden /><span className="min-w-0 flex-1"><span className={a.isNew ? 'font-bold' : 'font-medium'}>{a.title}</span>{a.isNew && <> <Badge tone="gold">New</Badge></>}<span className="block text-sm text-soft">{a.sentBy}, {showDate(a.createdAt)}</span></span><ChevronRight className="size-4 shrink-0 text-soft" aria-hidden /></Link></li>)}</ul></Card>;
}
function Low({ d }: { d: Dashboard['stock'] }) {
  if (!d?.lowest.length) return null;
  return <Card flush title="Running low" action={<Link to="/stock?tab=items&show=low" className={linkStyle}>{d.low > d.lowest.length ? `All ${d.low}` : 'Open'}</Link>}><ul className="divide-y divide-line">{d.lowest.map((i) => <li key={i.id}><Link to={`/stock/items/${i.id}`} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 hover:bg-page sm:px-5"><span className="font-medium">{i.name}</span><span className="text-sm whitespace-nowrap text-danger">{i.quantity ? `${i.quantity} ${i.unit}` : 'None left'}</span></Link></li>)}</ul></Card>;
}

/** Everything that waits for this person, in one list, the most pressing first. */
function ToDo({ d }: { d: Dashboard }) {
  const { can } = useCurrent(), r = d.registers, unsent = r?.overdue ? r.classes.filter((c) => !c.sent && !c.mine) : [], s = can('academics.manage') ? d.students : undefined;
  const noTeacher = s?.byClass.filter((c) => !c.hasTeacher) ?? [], kids = d.children ?? [], many = kids.length > 1;
  const asked = kids.filter((c) => c.toAnswer > 0), late = kids.filter((c) => c.fees && c.fees.late > 0), questions = asked.reduce((n, c) => n + c.toAnswer, 0), names = (list: typeof kids) => list.map((c) => c.fullName).join(', ');
  const rows = [
    unsent.length > 0 && <TaskRow key="r" to="/attendance" n={unsent.length} tone="red" note={unsent.map((c) => c.name).join(', ')}>{unsent.length === 1 ? 'register is' : 'registers are'} late today</TaskRow>,
    ...(d.buses ?? []).filter((b) => b.problem).map((b) => <TaskRow key={b.id} to="/transport?show=today" tone="red" note={b.problem}>Problem on the bus, {b.route}</TaskRow>),
    ...(d.buses ?? []).filter((b) => b.open && b.date < thisDay()).map((b) => <TaskRow key={`o${b.id}`} to="/transport?show=today" tone="red" note={`${b.route}, ${RUN_LABELS[b.run].toLowerCase()}, ${shortDay(b.date)}. Was the bus checked?`}>A bus trip was never finished</TaskRow>),
    !!d.requests?.length && <TaskRow key="q" to={d.requests.length === 1 ? `/requests/${d.requests[0]!.id}` : '/requests'} n={d.requests.length} note={[...new Set(d.requests.map((x) => `${x.fullName}: ${REQUEST_KINDS[x.kind].label.toLowerCase()}`))].slice(0, 3).join(', ')}>{d.requests.length === 1 ? 'request from a family' : 'requests from families'} to answer{d.requests.some((x) => x.isNew) && <> <Badge tone="gold">{d.requests.filter((x) => x.isNew).length} new</Badge></>}</TaskRow>,
    ...(d.toApprove ?? []).map((c) => <TaskRow key={c.id + c.termId} to={`/results/classes/${c.id}?term=${c.termId}`} note={`${c.name}, ${c.term}`}>Reports to approve</TaskRow>),
    can('vouchers.approve') && !!d.spending?.waiting.count && <TaskRow key="v" to="/spending?tab=vouchers&show=WAITING" n={d.spending.waiting.count} note={`${money(d.spending.waiting.amount)} in all`}>{d.spending.waiting.count === 1 ? 'payment' : 'payments'} to approve</TaskRow>,
    can('vouchers.pay') && !!d.spending?.toPay.count && <TaskRow key="p" to="/spending?tab=vouchers&show=APPROVED" n={d.spending.toPay.count} note={`${money(d.spending.toPay.amount)} in all`}>approved {d.spending.toPay.count === 1 ? 'voucher' : 'vouchers'} to pay</TaskRow>,
    can('inventory.approve') && !!d.stock?.waiting && <TaskRow key="po" to="/stock?tab=orders" n={d.stock.waiting}>{d.stock.waiting === 1 ? 'order' : 'orders'} for the store to approve</TaskRow>,
    can('inventory.manage') && !!d.stock?.ordered && <TaskRow key="oo" to="/stock?tab=orders" n={d.stock.ordered} tone="plain">{d.stock.ordered === 1 ? 'order' : 'orders'} on the way, to take in</TaskRow>,
    asked.length > 0 && <TaskRow key="a" to="/activities" n={questions} note={many && `About ${names(asked)}`}>{questions === 1 ? 'question' : 'questions'} from the school to answer</TaskRow>,
    late.length > 0 && <TaskRow key="f" to={late.length > 1 ? '/fees' : `/students/${late[0]!.id}?tab=fees`} note={many && `For ${names(late)}`}><span className="text-danger">{money(late.reduce((n, c) => n + c.fees!.late, 0))} of fees is late</span></TaskRow>,
    can('fees.manage') && !!d.fees?.students && <TaskRow key="o" to="/fees?tab=arrears" n={d.fees.students} note={`${money(d.fees.owed)} in all`}>{d.fees.students === 1 ? 'student has' : 'students have'} fees to pay</TaskRow>,
    !!d.toMark && <TaskRow key="m" to="/learning" n={d.toMark}>{d.toMark === 1 ? 'piece of homework' : 'pieces of homework'} to mark</TaskRow>,
    d.clock && !d.clock.outAt && <TaskRow key="c" to="/clock" note={d.clock.inAt ? 'Scan the gate screen when you leave.' : undefined}>{d.clock.inAt ? `You signed in at ${d.clock.inAt}` : 'You have not signed in at the gate today'}</TaskRow>,
    s && !s.byClass.length && <TaskRow key="k" to="/school?part=classes">Add your classes</TaskRow>,
    noTeacher.length > 0 && <TaskRow key="t" to="/people" n={noTeacher.length} note={noTeacher.map((c) => c.name).join(', ')}>{noTeacher.length === 1 ? 'class has' : 'classes have'} no teacher</TaskRow>,
    !!s?.withoutContact && <TaskRow key="n" to="/students?show=nocontact" n={s.withoutContact} tone="red">{s.withoutContact === 1 ? 'student has' : 'students have'} nobody to call</TaskRow>,
    !!s?.withoutClass && <TaskRow key="w" to="/students?class=none" n={s.withoutClass}>{s.withoutClass === 1 ? 'student is' : 'students are'} not in a class</TaskRow>,
    !!s?.withoutDocuments && <TaskRow key="d" to="/students?show=nodocuments" n={s.withoutDocuments} note="Birth certificate or immunisation card">{s.withoutDocuments === 1 ? 'student has' : 'students have'} documents missing</TaskRow>,
    can('users.manage') && !!d.people?.invited && <TaskRow key="i" to="/people?status=INVITED" n={d.people.invited} tone="plain">{d.people.invited === 1 ? 'invitation' : 'invitations'} not accepted yet</TaskRow>,
  ].filter(Boolean);
  if (!rows.length && !d.students && !d.classes && !d.children && !d.buses && !d.stock) return null;
  return <Card flush title="To do">{rows.length ? <ul className="divide-y divide-line">{rows}</ul> : <p className="flex items-center gap-2.5 px-5 py-5 text-soft"><CircleCheck className="size-5 text-brand-ink" aria-hidden />Nothing is waiting for you.</p>}</Card>;
}

/** Staff papers that run out soon. The first few, so that they never push the day's work off the screen. */
function Renew({ list }: { list: Dashboard['expiring'] }) {
  const [all, setAll] = useState(false);
  if (!list?.length) return null;
  return <Card flush title="Staff papers to renew"><ul className="divide-y divide-line">{(all ? list : list.slice(0, 4)).map((x) => (
    <li key={x.id + x.what}><Link to={`/people/${x.id}`} className="block px-4 py-2.5 hover:bg-page sm:px-5"><span className="block font-medium">{x.fullName}</span><span className="flex flex-wrap items-center gap-x-2 text-sm text-soft">{x.what} <Until on={x.on} /></span></Link></li>))}</ul>
    {list.length > 4 && !all && <div className="border-t border-line px-4 py-1 sm:px-5"><button type="button" className={`${linkStyle} min-h-11 text-sm`} onClick={() => setAll(true)}>Show all {list.length}</button></div>}</Card>;
}

/** The jobs an office starts many times a day. */
function Quick() {
  const { can } = useCurrent();
  const items = [
    can('fees.manage') && { to: '/fees?tab=arrears', label: 'Collect fees', icon: Banknote }, can('students.manage') && { to: '/students/new', label: 'Register a student', icon: UserPlus },
    can('fees.manage') && { to: '/fees?tab=classes', label: 'Send bills', icon: ReceiptText }, can('attendance.view.all') && { to: '/attendance', label: 'See attendance', icon: ClipboardCheck },
    can('timetable.manage') && !can('students.view.all') && { to: '/timetable?show=classes', label: 'Change a class timetable', icon: CalendarClock }, can('timetable.manage') && !can('students.view.all') && { to: '/timetable?show=exams', label: 'Plan the exams', icon: CalendarCheck },
    can('announcements.send') && { to: '/announcements?new=1', label: 'Send an announcement', icon: Megaphone }, can('vouchers.create') && { to: '/spending?new=1', label: 'Ask for a payment', icon: Receipt },
    can('inventory.manage') && !can('students.view.all') && { to: '/stock', label: 'Give out or take in stock', icon: Package }, can('inventory.manage') && !can('students.view.all') && { to: '/stock?tab=orders&new=1', label: 'Order supplies', icon: Truck },
    can('activities.manage') && { to: '/activities', label: 'Ask parents to approve', icon: CalendarCheck },
  ].filter((x) => !!x);
  if (!items.length) return null;
  return <Card flush title="Quick actions"><ul className="p-2">{items.map(({ to, label, icon: Icon }) => <li key={to}><Link to={to} className="flex min-h-11 items-center gap-3 rounded-xl px-3 font-medium hover:bg-page"><Icon className="size-5 text-brand-ink" aria-hidden />{label}</Link></li>)}</ul></Card>;
}

/** What a parent asks first: is my child there, how do they get home, and what is there to do. */
function Child({ c, alone }: { c: NonNullable<Dashboard['children']>[number]; alone: boolean }) {
  const { me } = useCurrent(), pupil = !!me.studentId, change = c.changes[0];
  const ride = c.bus?.today.find((r) => r.running) ?? c.bus?.today.at(-1), now = new Date().toISOString().slice(11, 16);
  const facts = [
    c.attendance.rate !== null && { to: `/attendance?child=${c.id}`, k: 'At school this term', v: `${c.attendance.rate}%`, bad: c.attendance.low },
    { to: `/learning?child=${c.id}`, k: 'Homework to do', v: String(c.due), bad: false },
    c.fees && { to: `/students/${c.id}?tab=fees`, k: c.fees.owed > 0 ? 'Fees to pay' : 'Fees', v: c.fees.owed > 0 ? money(c.fees.owed) : 'Paid', bad: c.fees.late > 0 },
  ].filter((x) => !!x);
  const row = 'flex min-h-13 items-center gap-3 px-4 py-2 hover:bg-page sm:px-5', icon = 'size-5 shrink-0 text-brand-ink';
  const head = (title: string, to: string, more: string) => <div className="flex min-h-11 items-center justify-between gap-3 px-4 pt-2 sm:px-5"><h3 className="text-sm">{title}</h3><Link to={to} className={`${linkStyle} text-sm`}>{more}</Link></div>;
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      <Link to={`/students/${c.id}`} className="flex items-center gap-4 p-4 hover:bg-page sm:p-5">
        {c.photoId ? <img src={photoUrl(c)!} alt="" className="size-14 shrink-0 rounded-full object-cover" /> : <Avatar name={c.fullName} />}
        <span className="min-w-0 flex-1"><span className="block font-display text-lg leading-tight font-bold">{pupil ? 'My page' : c.fullName}</span><span className="block text-sm text-soft">{c.className ?? 'No class yet'}{c.teachers.length > 0 && `, ${c.teachers.join(' and ')}`}</span></span>
        <ChevronRight className="size-5 shrink-0 text-soft" aria-hidden />
      </Link>
      <ul className="divide-y divide-line border-t border-line">
        <li><Link to={`/attendance?child=${c.id}`} className={row}><ClipboardCheck className={icon} aria-hidden /><span className="min-w-0 flex-1">{c.today.code ? 'Register of today' : c.today.closed ? <>No school today <span className="block text-sm text-soft">{c.today.closed}</span></> : 'The register has not been sent yet today'}</span>{c.today.code && <Code code={c.today.code} />}</Link></li>
        {c.bus && <li><Link to={`/transport?child=${c.id}`} className={row}><BusIcon className={icon} aria-hidden />{ride ? <><span className="min-w-0 flex-1">{ride.text}<span className="block text-sm text-soft">{RUN_LABELS[ride.run]}{(ride.doneAt ?? ride.aboardAt) && `, ${ride.doneAt ?? ride.aboardAt}`}{ride.delay && ride.running && `, about ${ride.delay.minutes} minutes late`}</span></span>{ride.running ? <Badge tone="gold">On the road</Badge> : <Badge tone="green">Finished</Badge>}</>
          : <span className="min-w-0 flex-1">{c.today.closed ? 'School bus' : 'The bus has not left yet'}<span className="block text-sm text-soft">{[c.bus.stop, c.bus.morning && c.bus.morningAt && `${c.bus.morningAt} in the morning`, c.bus.afternoon && c.bus.afternoonAt && `${c.bus.afternoonAt} home`].filter(Boolean).join(', ')}</span></span>}</Link></li>}
        {change && <li><Link to="/timetable" className={`${row} bg-warn/10`}><CalendarClock className="size-5 shrink-0 text-warn-ink" aria-hidden /><span className="min-w-0 flex-1 text-sm"><strong className="block text-base font-semibold">The timetable has changed</strong>{(change.changes as LessonChange[]).slice(0, 2).map((x) => <span key={`${x.weekday}${x.startsAt}`} className="block">{changeText(x)}</span>)}{change.changes.length > 2 && <span className="text-soft">and {change.changes.length - 2} more</span>}</span></Link></li>}
        {c.requests.map((r) => <li key={r.id}><Link to={`/requests/${r.id}`} className={row}><MessageSquareText className={icon} aria-hidden /><span className="min-w-0 flex-1">{REQUEST_KINDS[r.kind].label}</span><RequestBadge status={r.status} seen={r.seen} /></Link></li>)}
        {c.card && <li><Link to={`/results/cards/${c.card.id}`} className={row}><FileBadge className={icon} aria-hidden /><span className="flex-1">Report card for {c.card.term.name}</span><ChevronRight className="size-4 text-soft" aria-hidden /></Link></li>}
      </ul>
      <ul className="flex border-y border-line">{facts.map((f) => <li key={f.k} className="min-w-0 flex-auto border-l border-line first:border-0 sm:flex-1"><Link to={f.to} className="block h-full px-2.5 py-3 hover:bg-page sm:px-5"><span className="block text-xs text-soft sm:text-sm">{f.k}</span><strong className={`block font-display text-base tabular-nums sm:text-lg ${f.bad ? 'text-danger' : ''}`}>{f.v}</strong></Link></li>)}</ul>
      {c.fees && c.fees.owed > 0 && !c.fees.late && c.fees.next && <p className="border-b border-line px-4 py-2.5 text-sm text-soft sm:px-5">Fees are due on {showDate(c.fees.next.on)}</p>}
      <div className={alone ? 'lg:grid lg:grid-cols-2' : ''}>
        <div className="min-w-0">
          {c.lessons.length > 0 && <>{head('Lessons today', '/timetable', 'Whole week')}<ol className="pb-2">{c.lessons.map((l) => { const on = l.startsAt <= now && now < l.endsAt; return <li key={l.startsAt} className={`flex min-h-9 items-center gap-4 px-4 text-sm sm:px-5 ${on ? 'bg-brand-ink/8 font-semibold' : l.endsAt <= now ? 'text-soft' : ''}`}><span className="w-10 tabular-nums">{l.startsAt}</span><span className="flex-1">{l.what}</span>{on ? <Badge tone="green">Now</Badge> : l.room && <span className="text-soft">{l.room}</span>}</li>; })}</ol></>}
          {c.homework.length > 0 && <>{head('Next homework', `/learning?child=${c.id}`, 'All homework')}<ul className="pb-2">{c.homework.map((h) => <li key={h.id}><Link to={`/learning/items/${h.id}`} className="flex min-h-11 items-center gap-3 px-4 py-1.5 text-sm hover:bg-page sm:px-5"><BookOpen className="size-4 shrink-0 text-brand-ink" aria-hidden /><span className="min-w-0 flex-1"><span className="font-medium">{h.title}</span><span className="block text-soft">{h.subject}</span></span><span className="whitespace-nowrap">{shortDay(h.dueOn)}</span></Link></li>)}</ul></>}
        </div>
        <div className={`min-w-0 ${alone ? 'lg:border-l lg:border-line' : ''}`}>
          {c.marks.length > 0 && <>{head('Latest marks', `/results?child=${c.id}`, 'Every subject')}<ul className="pb-2">{c.marks.map((m) => <li key={m.id}><Link to={`/learning/items/${m.id}`} className="flex min-h-11 items-center gap-3 px-4 py-1.5 text-sm hover:bg-page sm:px-5"><span className="min-w-0 flex-1"><span className="font-medium">{m.subject}</span><span className="block truncate text-soft">{m.title}</span></span><span aria-hidden className="h-2 w-20 overflow-hidden rounded-full bg-line"><span className="block h-full rounded-full bg-mark" style={{ width: `${Math.min(100, (m.mark / m.maxMark) * 100)}%` }} /></span><strong className="w-14 text-right tabular-nums">{m.mark}/{m.maxMark}</strong></Link></li>)}</ul></>}
          {c.joined.length > 0 && <>{head('Clubs and activities', '/activities', 'All')}<ul className="pb-2">{c.joined.map((a) => <li key={a.id}><Link to={`/activities/${a.id}`} className="flex min-h-11 items-center gap-3 px-4 py-1.5 text-sm hover:bg-page sm:px-5"><CalendarCheck className="size-4 shrink-0 text-brand-ink" aria-hidden /><span><span className="font-medium">{a.name}</span>{a.timetable && <span className="block text-soft">{a.timetable}</span>}</span></Link></li>)}</ul></>}
        </div>
      </div>
    </section>
  );
}

function AskSchool() {
  return <Card title="Ask the school" action={<Link to="/requests" className={linkStyle}>My requests</Link>}><ul className="flex flex-wrap gap-2">{(Object.keys(REQUEST_KINDS) as RequestKind[]).map((k) => <li key={k}><Link to={`/requests?new=1&kind=${k}`} className="inline-flex min-h-11 items-center rounded-full border border-line px-4 text-sm font-semibold hover:bg-page">{REQUEST_KINDS[k].label}</Link></li>)}</ul></Card>;
}

function Buses({ list }: { list: NonNullable<Dashboard['buses']> }) {
  const today = list.filter((b) => b.date === thisDay());
  return <Card flush title="School buses" action={<Link className={linkStyle} to="/transport?show=today">Open</Link>}>{today.length ? <ul className="divide-y divide-line">{today.map((b) => <li key={b.id} className="px-4 py-2.5 sm:px-5"><p className="flex items-center justify-between gap-2"><span className="font-medium">{b.route}</span>{b.problem ? <Badge tone="red">Problem</Badge> : b.open ? <Badge tone="gold">On the road</Badge> : <Badge tone="green">Finished</Badge>}</p><p className="mb-1.5 text-sm text-soft">{RUN_LABELS[b.run]}, {b.open ? `${b.aboard} of ${b.children} on the bus` : `${b.children} children`}{b.delay && `, ${b.delay} minutes late`}</p>{b.open && <Split parts={[{ n: b.aboard, className: 'bg-warn', label: 'on the bus' }, { n: b.children - b.aboard, className: 'bg-line', label: 'not on it' }]} />}</li>)}</ul> : <p className="px-5 py-5 text-soft">No trip today yet.</p>}</Card>;
}

function TermLine({ current, next, today, canEdit }: NonNullable<Dashboard['term']> & { canEdit: boolean }) {
  if (!current) return <>No current term has been chosen. {canEdit && <Link className={linkStyle} to="/school?part=years">Choose one</Link>}</>;
  const over = today > current.endsOn;
  return <>{over ? `${current.name} ended on ${showDate(current.endsOn)}.` : today < current.startsOn ? `${current.name} starts on ${showDate(current.startsOn)}, in ${count(days(today, current.startsOn), 'day')}.` : `${current.name}, ${current.year}: ${count(days(today, current.endsOn), 'day')} left.`}
    {over && next && ` ${next.name} starts in ${count(days(today, next.startsOn), 'day')}.`}{over && canEdit && next && <> <Link className={linkStyle} to="/school?part=years">Change the current term</Link></>}</>;
}

function Contact() {
  const { supportEmail, supportPhone } = useCurrent().me.branding;
  if (!supportEmail && !supportPhone) return null;
  return <Card title="Contact the school"><p className="flex flex-wrap gap-x-6 gap-y-2">{supportEmail && <a className={linkStyle} href={`mailto:${supportEmail}`}>{supportEmail}</a>}{supportPhone && <a className={linkStyle} href={`tel:${supportPhone.replace(/[^+\d]/g, '')}`}>{supportPhone}</a>}</p></Card>;
}

function PlatformSummary() {
  const schools = useGet<(School & { customDomain: string | null })[]>('/platform/schools');
  if (!schools.data) return <Skeleton />;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Stat label="Schools on the platform" value={schools.data.length} note={<Link className={linkStyle} to="/platform">Manage schools</Link>} />
      <Stat label="With their own web address" value={schools.data.filter((s) => s.customDomain).length} note="Set under Schools" />
    </div>
  );
}
