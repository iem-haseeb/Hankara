import { AGES, METHODS, money, PAY_METHODS, receiptName, type Age, type Ageing, type PayMethod } from '@hankra/shared';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, useCurrent, useGet, useSend } from '../api';
import { toast } from '../state';
import { ActionBar, Badge, BarList, Button, Card, ErrorNote, Field, linkStyle, ListHead, Loaded, Page, Select, showDate, Skeleton, Stat, Tabs } from '../ui';
import { ClassFees } from './fee-classes';
import { Discounts } from './fee-discounts';
import { Reminders } from './fee-reminders';
import { Due, owed } from './fees';
import { PaperButton, SIDEWAYS } from './paper';
import { ExcelButton, plural, useRange } from './period';
import { FormDialog, Phone } from './parts';
import { today } from './students';

export type FeeClass = { id: string; name: string; students: number; waiting: number; setBy: string | null; setAt: string | null; fees: { id: string; kind: 'FEES' | 'EXTRA'; label: string; amount: number; billed: number }[] };
export type ClassFeesData = { term: { id: string; name: string; year: string; startsOn: string; dueOn: string | null } | null; terms: { id: string; name: string; year: string; isCurrent: boolean }[]; classes: FeeClass[] };
type Owing = { id: string; fullName: string; admissionNo: string; className: string | null; left: boolean; ages: Ageing; lastPaid: string | null; contact: { fullName: string; phone: string | null } | null };
type Paid = { id: string; studentId: string; receiptNo: number; on: string; fullName: string; className: string | null; method: PayMethod; reference: string | null; payer: string | null; by: string; amount: number; cancelled: boolean };
type Overview = { collected: number; payments: number; byMethod: { method: PayMethod; amount: number }[]; owed: number; late: number; students: number; ages: Record<Age, number>; byClass: { name: string; owed: number; late: number; students: number }[] };
const TABS = [{ id: 'overview', label: 'Overview' }, { id: 'classes', label: 'Class fees' }, { id: 'discounts', label: 'Discounts' }, { id: 'arrears', label: 'Still to pay' }, { id: 'payments', label: 'Payments' }, { id: 'reminders', label: 'Reminders' }] as const;
type TabId = (typeof TABS)[number]['id'];
export { plural };

export function FeesPage() {
  const { can } = useCurrent();
  const [params, setParams] = useSearchParams();
  if (!can('fees.view')) return <MyFees />;
  const tab = TABS.find((t) => t.id === params.get('tab'))?.id ?? 'overview';
  return (
    <Page title="Fees">
      <Tabs<TabId> tabs={TABS} value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} />
      {tab === 'overview' ? <OverviewTab /> : tab === 'classes' ? <ClassFees /> : tab === 'discounts' ? <Discounts /> : tab === 'arrears' ? <Arrears /> : tab === 'payments' ? <Payments /> : <Reminders />}
    </Page>
  );
}

// ---- For parents ----

function MyFees() {
  const q = useGet<{ payHow: string | null; children: { id: string; fullName: string; className: string | null; balance: number; ages: Ageing }[] }>('/fees/mine'), d = q.data;
  const total = d?.children.reduce((n, c) => n + Math.max(0, c.balance), 0) ?? 0;
  return (
    <Page title="Fees" intro="What is still to pay for your children, with every receipt.">
      {!d ? (q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={4} />) : !d.children.length ? <Card><p className="text-soft">No children are linked to your account yet. Ask the school office.</p></Card> : <>
        {d.children.length > 1 && <Stat label="For all your children" value={money(total)} note={total ? 'still to pay' : 'Nothing to pay'} />}
        <div className="grid gap-4 md:grid-cols-2">{d.children.map((c) => (
          <Card key={c.id} title={c.fullName} action={<span className="text-sm text-soft">{c.className}</span>}>
            <p><strong className={`font-display text-2xl ${c.balance > 0 ? 'text-danger' : ''}`}>{money(Math.abs(c.balance))}</strong> <span className="text-soft">{owed(c.balance)}</span></p>
            <Due a={c.ages} />
            <div className="mt-4 flex flex-wrap items-center gap-3"><Link to={`/students/${c.id}?tab=fees`} className={`${linkStyle} inline-flex min-h-11 items-center`}>Bills and receipts</Link>
              <PaperButton label="Statement" path={`/fees/students/${c.id}/pdf`} title={`Fee statement for ${c.fullName}`} file="fee-statement" /></div>
          </Card>))}</div>
        {d.payHow && <Card title="How to pay"><p className="break-words whitespace-pre-line">{d.payHow}</p></Card>}
      </>}
    </Page>
  );
}

// ---- Money in, and money still out ----

function OverviewTab() {
  const { pick, good, query, label } = useRange('month');
  const q = useGet<Overview>(`/fees/overview?${query}`, { enabled: good }), d = q.data, max = Math.max(1, ...(d?.byClass.map((c) => c.owed) ?? []));
  if (!d && q.error) return <ErrorNote error={q.error} />;
  return (
    <div className="space-y-4 xl:space-y-6">
      <div className="grid items-stretch gap-4 lg:grid-cols-2 xl:gap-6">
        <Card title="Still to pay" action={<Link to="/fees?tab=arrears" className={linkStyle}>See who</Link>}>{!d ? <Skeleton rows={4} /> : <>
          <p className="font-display text-3xl font-bold tabular-nums">{money(d.owed)}</p>
          <p className="mt-1 mb-5 text-soft">{d.owed ? <>{plural(d.students, 'student')}. {d.late > 0 && <span className="font-medium text-danger">{d.late === d.owed ? 'All of it is late.' : `${money(d.late)} is late.`}</span>}</> : 'Nothing is owed.'}</p>
          {d.owed > 0 && <BarList unit="" show={money} rows={(Object.keys(AGES) as Age[]).filter((a) => d.ages[a]).map((a) => ({ name: AGES[a], value: d.ages[a] }))} />}</>}</Card>
        <Card title="Received">
          <div className="mb-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">{pick}</div>
          {!d ? <Skeleton rows={3} /> : <>
            <p className="font-display text-3xl font-bold tabular-nums">{money(d.collected)}</p>
            <p className="mt-1 text-soft">{d.payments ? `${plural(d.payments, 'payment')}, ${label.toLowerCase()}` : 'No payments in this period.'}</p>
            {d.collected > 0 && <div className="mt-5"><BarList unit="" show={money} rows={d.byMethod.map((m) => ({ name: PAY_METHODS[m.method], value: m.amount }))} /></div>}</>}</Card>
      </div>
      {!!d?.byClass.length && <Card flush title="Still to pay, by class">
        <ListHead cols={OWED} names={['Class', false, '>Late', '>Still to pay']} />
        <ul className="divide-y divide-line">{d.byClass.map((c) => (
          <li key={c.name} className={`grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 sm:px-5 ${OWED}`}>
            <span><span className="font-medium">{c.name}</span> <span className="text-sm text-soft">{plural(c.students, 'student')}</span></span>
            <span className="h-2.5 max-md:order-last max-md:col-span-2" aria-hidden><span className="block h-full rounded-r bg-mark" style={{ width: `${(c.owed / max) * 100}%` }} /></span>
            <span className={`text-right text-sm tabular-nums max-md:hidden ${c.late ? 'text-danger' : 'text-soft'}`}>{c.late ? money(c.late) : 'None'}</span>
            <strong className="text-right tabular-nums">{money(c.owed)}</strong></li>))}</ul></Card>}
    </div>
  );
}
const OWED = 'md:grid-cols-[14rem_1fr_8rem_8rem]';

// ---- Still to pay ----

const DEBT = 'md:grid-cols-[1.3fr_1.2fr_7rem_7.5rem_8.5rem]';
/** A name in a list. It is plainly a name, so it needs no line under it. */
export const nameLink = 'font-semibold hover:underline max-lg:relative max-lg:after:absolute max-lg:after:inset-x-0 max-lg:after:-inset-y-2.5';

function Arrears() {
  const { can } = useCurrent();
  const [params, setParams] = useSearchParams();
  const classId = params.get('class') ?? '', late = params.get('late') === '1';
  const [picked, setPicked] = useState<string[]>([]), [charging, setCharging] = useState(false);
  const classes = useGet<ClassFeesData>('/fees/classes').data;
  const query = `${classId ? `classId=${classId}&` : ''}${late ? 'late=true&' : ''}`;
  const q = useGet<Owing[]>(`/fees/arrears?${query}`), rows = q.data ?? [];
  const set = (o: Record<string, string>) => { setPicked([]); setParams((p) => { for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true }); };
  // Someone who has paid in the meantime drops out of the list, and so out of the choice.
  const chosen = rows.filter((r) => picked.includes(r.id));
  const remind = useSend(() => api<{ sent: number; already: number; nobody: number }>('POST', '/fees/remind', { studentIds: chosen.map((c) => c.id) }), (r) => {
    toast([r.sent && `${plural(r.sent, 'family', 'families')} reminded.`, r.already && `${r.already} already reminded today.`, r.nobody && `${r.nobody} without a parent account: call them instead.`].filter(Boolean).join(' ') || 'Nobody to remind.', !r.sent);
    setPicked([]);
  });
  const sum = (f: (r: Owing) => number) => rows.reduce((n, r) => n + f(r), 0);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-40 flex-1 sm:max-w-60"><Select label="Class" value={classId} onChange={(e) => set({ class: e.target.value })}><option value="">All classes</option>{classes?.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></div>
        <div className="min-w-40 flex-1 sm:max-w-60"><Select label="Show" value={late ? '1' : ''} onChange={(e) => set({ late: e.target.value })}><option value="">Everything owed</option><option value="1">Late only</option></Select></div>
        <div className="flex flex-wrap gap-2"><PaperButton label="Print or PDF" path={`/fees/arrears?${query}format=pdf`} title="Fees still to pay" file={`fees-to-pay-${today()}`} choice={SIDEWAYS} /><ExcelButton path={`/fees/arrears?${query}format=xlsx`} /></div>
      </div>
      <Card flush title={q.data ? <>{money(sum((r) => r.ages.owed))} <span className="font-sans text-sm font-normal tracking-normal text-soft">from {plural(rows.length, 'student')}, longest overdue first</span></> : 'Still to pay'} action={can('fees.manage') && rows.length > 0 && <button type="button" className={linkStyle} onClick={() => setPicked(chosen.length === rows.length ? [] : rows.map((r) => r.id))}>{chosen.length === rows.length ? 'Choose none' : 'Choose all'}</button>}>
        <Loaded query={q} empty={late ? 'Nothing is late.' : 'Nobody owes anything.'}>{(list) => <><ListHead cols={`${DEBT} ${can('fees.manage') ? 'pl-12' : ''}`} names={['Student', 'Who to call', 'Last paid', '>Late since', '>Still to pay']} /><ul className="divide-y divide-line">{list.map((r) => (
          <li key={r.id} className="flex items-start gap-1 pr-4 sm:pr-5">
            {can('fees.manage') && <label className="grid min-h-14 w-12 shrink-0 cursor-pointer place-items-center self-stretch"><input type="checkbox" className="size-5 accent-brand" aria-label={`Choose ${r.fullName}`} checked={picked.includes(r.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, r.id] : picked.filter((x) => x !== r.id))} /></label>}
            <div className={`grid min-w-0 flex-1 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-0.5 py-2.5 ${DEBT} ${can('fees.manage') ? '' : 'pl-4 sm:pl-5'}`}>
              <div className="min-w-0"><Link to={`/students/${r.id}?tab=fees`} className={nameLink}>{r.fullName}</Link><p className="text-sm text-soft">{r.left ? 'Has left the school' : r.className ?? 'No class'}</p></div>
              <p className="min-w-0 text-sm break-words max-md:order-3 max-md:col-span-2">{r.contact ? <>{r.contact.fullName}{r.contact.phone && <span className="md:block"><span className="md:hidden"> </span><Phone n={r.contact.phone} /></span>}</> : <span className="text-soft">Nobody to call</span>}</p>
              <p className="text-sm text-soft max-md:hidden">{r.lastPaid ? showDate(r.lastPaid) : 'Never'}</p>
              <p className="text-sm max-md:hidden md:text-right">{r.ages.late ? <span className="text-danger">{showDate(r.ages.since!)}</span> : r.ages.next && <span className="text-soft">Due {showDate(r.ages.next.on)}</span>}</p>
              <p className="text-right"><strong className="tabular-nums">{money(r.ages.owed)}</strong>{r.ages.late > 0 && r.ages.late !== r.ages.owed && <span className="block text-sm text-danger max-md:hidden">{money(r.ages.late)} late</span>}{r.ages.late > 0 && <span className="block text-sm text-danger md:hidden">since {showDate(r.ages.since!)}</span>}</p>
            </div>
          </li>))}</ul></>}</Loaded>
      </Card>
      <ErrorNote error={remind.error} />
      {chosen.length > 0 && <ActionBar><p className="font-semibold">{plural(chosen.length, 'student')}</p><div className="flex flex-wrap gap-2"><Button look="secondary" onClick={() => setCharging(true)}>Add a charge</Button><Button busy={remind.isPending} onClick={() => remind.mutate()}>Send a reminder</Button></div></ActionBar>}
      {charging && classes && <FormDialog title={`Charge for ${plural(chosen.length, 'student')}`} button="Add to each account" done="Added. Anyone who already had this charge was left out." onClose={() => setCharging(false)} send={(v) => api('POST', '/fees/charges', { ...v, studentIds: chosen.map((c) => c.id) })}>{(e) => <>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Kind" name="kind"><option value="PENALTY">Penalty</option><option value="EXTRA">Additional charge</option></Select>
          <Field label="Amount in GH₵ for each" name="amount" inputMode="decimal" required maxLength={12} error={e.amount} />
          <Select label="For term" name="termId" defaultValue={classes.terms.find((t) => t.isCurrent)?.id}>{classes.terms.map((t) => <option key={t.id} value={t.id}>{t.name}, {t.year}</option>)}</Select>
        </div>
        <Field label="What for" name="label" required maxLength={80} defaultValue="Late payment" error={e.label} hint="Parents see this." /></>}</FormDialog>}
    </div>
  );
}

// ---- Payments ----

const PAID = 'md:grid-cols-[1.4fr_6rem_7rem_1fr_1fr_8rem]';

function Payments() {
  const { pick, good, query, label } = useRange('month');
  const [method, setMethod] = useState('');
  const path = `/fees/payments?${query}${method ? `&method=${method}` : ''}`;
  const q = useGet<Paid[]>(path, { enabled: good }), counted = (q.data ?? []).filter((p) => !p.cancelled);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 *:min-w-36 *:flex-1 sm:*:max-w-56">{pick}<Select label="Paid by" value={method} onChange={(e) => setMethod(e.target.value)}><option value="">Any way</option>{METHODS.map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}</Select><div className="flex !max-w-none !flex-none flex-wrap gap-2"><PaperButton label="Print or PDF" path={`${path}&format=pdf`} title="Payments received" file={`payments-${today()}`} choice={{ ...SIDEWAYS, options: { portrait: 'Upright', landscape: 'Sideways' }, first: 'portrait' }} /><ExcelButton path={`${path}&format=xlsx`} /></div></div>
      <Card flush title={q.data ? <>{money(counted.reduce((n, p) => n + p.amount, 0))} <span className="font-sans text-sm font-normal tracking-normal text-soft">from {plural(counted.length, 'payment')}, {label.toLowerCase()}</span></> : 'Payments'}><Loaded query={q} empty="No payments in this period.">{(rows) => <>
        <ListHead cols={PAID} names={['Student', 'Receipt', 'Day', 'Paid by', 'Recorded by', '>Amount']} />
        <ul className="divide-y divide-line">{rows.slice(0, 300).map((p) => (
          <li key={p.id}><Link to={`/fees/receipts/${p.id}`} className={`grid grid-cols-[1fr_auto] items-center gap-x-4 px-4 py-2.5 hover:bg-page sm:px-5 ${PAID}`}>
            <span className="min-w-0"><span className="font-semibold">{p.fullName}</span> {p.cancelled && <Badge tone="red">Cancelled</Badge>}<span className="block text-sm text-soft max-md:hidden">{p.className}</span></span>
            <span className="text-sm break-words text-soft max-md:order-last max-md:col-span-2 md:hidden">{[receiptName(p.receiptNo), showDate(p.on), PAY_METHODS[p.method], p.className].filter(Boolean).join(' · ')}</span>
            <span className="text-sm tabular-nums max-md:hidden">{receiptName(p.receiptNo)}</span><span className="text-sm max-md:hidden">{showDate(p.on)}</span>
            <span className="min-w-0 text-sm max-md:hidden">{PAY_METHODS[p.method]}{p.reference && <span className="block truncate text-soft">{p.reference}</span>}</span><span className="text-sm text-soft max-md:hidden">{p.by}</span>
            <span className={`text-right font-semibold tabular-nums ${p.cancelled ? 'text-soft line-through' : ''}`}>{money(p.amount)}</span></Link></li>))}</ul>
        {rows.length > 300 && <p className="px-5 py-4 text-soft">The latest 300 of {rows.length}. Print or download the list to see them all.</p>}</>}</Loaded></Card>
    </div>
  );
}
