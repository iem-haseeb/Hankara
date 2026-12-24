import { DISCOUNT_KINDS, DISCOUNTS, money, type DiscountKind, type DiscountRule } from '@hankra/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, useCurrent, useGet, useSend, type Student } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, Dialog, ErrorNote, Field, linkStyle, Select, showDate, Skeleton, Tick } from '../ui';
import type { FeeSettings } from './fee-classes';
import { plural } from './fee-office';
import { FormDialog } from './parts';

type Rule = DiscountRule & { isActive: boolean; setBy: string; setAt: string; given: { amount: number; times: number }; students: { id: string; fullName: string; className: string | null; note: string | null; givenBy: string; givenAt: string }[] };
const size = (r: Rule) => (r.percent ? `${r.percent}% off school fees` : `${money(r.amount!)} off school fees each term`);
const nth = (n: number) => `${n}${n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

export function Discounts() {
  const { can } = useCurrent(), setup = can('fees.setup');
  const q = useGet<Rule[]>('/fees/discounts'), settings = useGet<FeeSettings>('/fees/settings').data;
  const [edit, setEdit] = useState<Rule | 'new' | null>(null), [give, setGive] = useState<Rule | null>(null);
  const combine = useSend((combineDiscounts: boolean) => api('PUT', '/fees/settings', { payHow: settings!.payHow, combineDiscounts }), () => toast('Saved.'));
  const end = useSend(({ r, id }: { r: string; id: string }) => api('DELETE', `/fees/discounts/${r}/students/${id}`), () => toast('Taken off. Bills already sent do not change.'));
  if (!q.data) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={5} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="max-w-2xl text-soft">Discounts are worked out when bills are sent. A change here never touches a bill that has already gone out.</p>{setup && <Button onClick={() => setEdit('new')}>Add a discount</Button>}</div>
      {settings && <Tick label="Add discounts together" hint="Off: a student who could have several gets only the largest one. Together they never come to more than the school fees." checked={settings.combineDiscounts} disabled={!setup || combine.isPending} onChange={(e) => combine.mutate(e.target.checked)} />}
      <ErrorNote error={combine.error ?? end.error} />
      {!q.data.length && <Card><p className="text-soft">No discounts yet. Add one for brothers and sisters, for children of staff, or for students you choose.</p></Card>}
      <div className="grid items-start gap-4 md:grid-cols-2">{q.data.map((r) => (
        <Card key={r.id} title={r.name} action={r.isActive ? <Badge tone="green">In use</Badge> : <Badge>Not in use</Badge>}>
          <div className="space-y-3">
            <p><strong>{size(r)}</strong><span className="block text-soft">{r.kind === 'SIBLING' ? `From the ${nth(r.fromChild!)} child of a family here, the eldest counting first` : r.kind === 'STAFF' ? 'Children with a parent who works here' : `${plural(r.students.length, 'student')} chosen by the school`}</span></p>
            {r.kind === 'CHOSEN' && r.students.length > 0 && <ul className="divide-y divide-line border-y border-line">{r.students.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-2"><div className="min-w-0 flex-1"><Link to={`/students/${s.id}?tab=fees`} className={linkStyle}>{s.fullName}</Link><p className="text-sm break-words text-soft">{[s.className, s.note, `by ${s.givenBy}, ${showDate(s.givenAt)}`].filter(Boolean).join(' · ')}</p></div>
                {setup && <Button look="danger" busy={end.isPending} aria-label={`Take ${s.fullName} off ${r.name}`} onClick={() => end.mutate({ r: r.id, id: s.id })}>Take off</Button>}</li>))}</ul>}
            <p className="text-sm text-soft">{r.given.times ? `${money(r.given.amount)} given this year, on ${plural(r.given.times, 'bill')}.` : 'Not given yet this year.'} Set by {r.setBy} on {showDate(r.setAt)}.</p>
            {setup && <div className="flex flex-wrap gap-2"><Button look="secondary" onClick={() => setEdit(r)}>Change</Button>{r.kind === 'CHOSEN' && r.isActive && <Button look="secondary" onClick={() => setGive(r)}>Add a student</Button>}</div>}
          </div>
        </Card>))}</div>
      {edit && <EditRule r={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {give && <Give r={give} onClose={() => setGive(null)} />}
    </div>
  );
}

function EditRule({ r, onClose }: { r: Rule | null; onClose: () => void }) {
  const [kind, setKind] = useState<DiscountKind>(r?.kind ?? 'SIBLING'), [how, setHow] = useState(r?.amount ? 'AMOUNT' : 'PERCENT'), [isActive, setActive] = useState(r?.isActive ?? true);
  return (
    <FormDialog title={r ? r.name : 'Add a discount'} done="Discount saved." onClose={onClose} send={(v) => api(r ? 'PUT' : 'POST', r ? `/fees/discounts/${r.id}` : '/fees/discounts', { ...v, isActive })}>{(e) => <>
      <Field label="Name" name="name" required maxLength={60} defaultValue={r?.name} placeholder="Brothers and sisters" error={e.name} hint="Parents see this on the bill." />
      <Select label="Who gets it" name="kind" value={kind} onChange={(x) => setKind(x.target.value as DiscountKind)}>{DISCOUNTS.map((k) => <option key={k} value={k}>{DISCOUNT_KINDS[k].label}</option>)}</Select>
      <p className="-mt-2 text-sm text-soft">{DISCOUNT_KINDS[kind].hint}.</p>
      {kind === 'SIBLING' && <Select label="Starting with" name="fromChild" defaultValue={r?.fromChild ?? 2}>{[2, 3, 4, 5].map((n) => <option key={n} value={n}>the {nth(n)} child</option>)}</Select>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="How much" name="how" value={how} onChange={(x) => setHow(x.target.value)}><option value="PERCENT">A percentage of school fees</option><option value="AMOUNT">An amount each term</option></Select>
        {how === 'PERCENT' ? <Field key="p" label="Percent" name="percent" type="number" inputMode="numeric" min={1} max={100} required defaultValue={r?.percent ?? ''} error={e.percent ?? e.value} /> : <Field key="a" label="Amount in GH₵" name="amount" inputMode="decimal" maxLength={12} required defaultValue={r?.amount ? (r.amount / 100).toFixed(2) : ''} error={e.amount ?? e.value} />}
      </div>
      <Tick label="In use" hint="Switch it off to stop giving it. What was given stays." checked={isActive} onChange={(x) => setActive(x.target.checked)} />
    </>}</FormDialog>
  );
}

function Give({ r, onClose }: { r: Rule; onClose: () => void }) {
  const students = useGet<Student[]>('/students');
  const [find, setFind] = useState(''), [picked, setPicked] = useState<Student | null>(null);
  const words = find.trim().toLowerCase(), have = new Set(r.students.map((s) => s.id));
  const found = words.length < 2 ? [] : (students.data ?? []).filter((s) => s.status === 'ACTIVE' && !have.has(s.id) && `${s.fullName} ${s.admissionNo}`.toLowerCase().includes(words)).slice(0, 8);
  if (picked) return <FormDialog title={`${r.name} for ${picked.fullName}`} button="Give this discount" done={`${picked.fullName} gets it from the next bill.`} onClose={onClose} send={(v) => api('POST', `/fees/discounts/${r.id}/students`, { ...v, studentId: picked.id })}>{(e) => <>
    <p>{size(r)}, starting with the next bill.</p><Field label="Reason or approval (optional)" name="note" maxLength={300} error={e.note} placeholder="Approved by the board on 3 December" hint="Only staff see this." /></>}</FormDialog>;
  return (
    <Dialog title={`Add a student to ${r.name}`} onClose={onClose}>
      <div className="space-y-3">
        <Field label="Name or admission number" type="search" autoComplete="off" autoFocus value={find} onChange={(e) => setFind(e.target.value)} />
        <ErrorNote error={students.error} />
        <ul className="divide-y divide-line">{found.map((s) => <li key={s.id}><button type="button" onClick={() => setPicked(s)} className="flex min-h-12 w-full items-center justify-between gap-3 px-2 text-left hover:bg-page"><span className="font-medium">{s.fullName}</span><span className="text-sm text-soft">{s.class?.name ?? 'No class'}</span></button></li>)}</ul>
        {words.length > 1 && students.data && !found.length && <p className="text-soft">Nobody found.</p>}
      </div>
    </Dialog>
  );
}
