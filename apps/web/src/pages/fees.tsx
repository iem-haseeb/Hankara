import { CHARGE_KINDS, FEE_KINDS, METHODS, money, PAY_METHODS, RECEIPT_PAPER, receiptName, type Ageing, type FeeEntry, type FeeTerm, type Receipt } from '@hankra/shared';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, ApiError, useCurrent, useGet, useSend, type Year } from '../api';
import { toast } from '../state';
import { Badge, BrandMark, Button, Card, Dialog, ErrorNote, Field, fieldErrors, formValues, linkStyle, Page, Select, showDate, Skeleton } from '../ui';
import { PaperButton } from './paper';
import { Facts, FormDialog } from './parts';
import { today } from './students';

type Statement = { id: string; fullName: string; balance: number; ages: Ageing; payHow: string | null; discounts: string[]; terms: (FeeTerm & { dueOn: string })[]; can: { record: boolean; setup: boolean; approve: boolean } };
export const owed = (n: number) => (n > 0 ? 'still to pay' : n < 0 ? 'paid in advance' : 'nothing to pay');

/** One student's fee account. The office and the parents see the same figures. */
export function FeeAccount({ id }: { id: string }) {
  const { me } = useCurrent();
  const q = useGet<Statement>(`/fees/students/${id}`);
  const [open, setOpen] = useState<'pay' | 'charge' | FeeEntry | null>(null);
  const s = q.data;
  if (!s) return q.error ? <ErrorNote error={q.error} /> : <Card flush title="Fees"><Skeleton rows={4} /></Card>;
  const terms = [...s.terms].reverse(), close = () => setOpen(null);
  return (
    <div className="space-y-4">
      <Card title="Fee account" action={<div className="flex flex-wrap gap-2"><PaperButton label="Statement" path={`/fees/students/${id}/pdf`} title={`Fee statement for ${s.fullName}`} file="fee-statement" send={{ studentId: id, path: `/fees/students/${id}/send` }}
          words={`Fee statement for ${s.fullName}, ${me.school?.name}: ${money(Math.abs(s.balance))} ${owed(s.balance)}.${s.ages.late > 0 ? ` ${money(s.ages.late)} of this is late.` : ''}${s.payHow && s.balance > 0 ? `\n\nHow to pay: ${s.payHow}` : ''}`} />
        {s.can.record && <><Button look="secondary" onClick={() => setOpen('charge')}>{s.can.setup ? 'Charge or discount' : 'Add a charge'}</Button><Button onClick={() => setOpen('pay')}>Record a payment</Button></>}</div>}>
        <p className="flex flex-wrap items-baseline gap-x-3"><strong className={`font-display text-3xl ${s.balance > 0 ? 'text-danger' : ''}`}>{money(Math.abs(s.balance))}</strong><span className="text-soft">{owed(s.balance)}</span></p>
        <Due a={s.ages} />
        {s.discounts.length > 0 && <p className="mt-2 text-sm text-soft">Discounts chosen for this student: {s.discounts.join(', ')}</p>}
        {s.payHow && s.balance > 0 && <div className="mt-4 rounded-xl bg-page px-4 py-3"><p className="font-semibold">How to pay</p><p className="break-words whitespace-pre-line">{s.payHow}</p></div>}
      </Card>
      {terms.map((t) => (
        <Card key={t.id} flush title={`${t.name}, ${t.year}`} action={<span className="flex items-center gap-2 text-sm text-soft">Due {showDate(t.dueOn)} {t.current && <Badge tone="green">Now</Badge>}</span>}>
          <dl className="grid gap-x-8 px-5 py-4 sm:grid-cols-2 xl:grid-cols-3">{([['Previous balance', t.before], ['Charged this term', t.charged], ['Discounts', -t.discounts], ['Total due', t.before + t.charged - t.discounts], ['Paid', t.paid], [t.balance < 0 ? 'Paid in advance' : 'Still to pay', Math.abs(t.balance)]] as const).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 border-b border-line py-2"><dt className="text-soft">{k}</dt><dd className="font-semibold tabular-nums">{money(v || 0)}</dd></div>))}</dl>
          {t.entries.length ? <ul className="divide-y divide-line border-t border-line">{[...t.entries].reverse().map((e) => <Line key={e.id} e={e} onCancel={(e.payment ? s.can.approve : s.can.setup) && !e.cancelled ? () => setOpen(e) : undefined} />)}</ul> : <p className="px-5 pb-5 text-soft">Nothing charged or paid this term yet.</p>}
        </Card>
      ))}
      {open === 'pay' && <Pay s={s} onClose={close} />}
      {open === 'charge' && <Charge s={s} onClose={close} />}
      {open && typeof open === 'object' && <FormDialog title={open.payment ? `Cancel receipt ${receiptName(open.payment.receiptNo)}` : `Cancel “${open.label}”`} button="Cancel it" done="Cancelled." onClose={close} send={(v) => api('POST', `/fees/entries/${open.id}/cancel`, v)}>{(e) => <>
        <p>{money(open.amount)} will no longer count. The line stays on the statement, crossed out.{open.payment && ' The parents are told.'}</p><Field label="Reason" name="why" required maxLength={300} error={e.why} hint="Only staff see this." /></>}</FormDialog>}
    </div>
  );
}

/** What is late, and what comes next. */
export function Due({ a }: { a: Ageing }) {
  if (!a.late && !a.next) return null;
  return <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{a.late > 0 && <span className="font-semibold text-danger">{money(a.late)} late since {showDate(a.since!)}</span>}{a.next && <span>{money(a.next.amount)} due on {showDate(a.next.on)}</span>}</p>;
}

function Line({ e, onCancel }: { e: FeeEntry; onCancel?: () => void }) {
  const less = !FEE_KINDS[e.kind].owes, p = e.payment;
  return (
    <li className="px-5 py-3">
      <div className="flex items-start justify-between gap-4">
        <p className="min-w-0"><span className={`font-semibold ${e.cancelled ? 'line-through' : ''}`}>{p ? `Payment, ${PAY_METHODS[p.method].toLowerCase()}` : e.label}</span> {e.cancelled && <Badge tone="red">Cancelled</Badge>}
          <span className="block text-sm break-words text-soft">{[showDate(e.on), p ? p.reference : FEE_KINDS[e.kind].label, p?.payer && `paid by ${p.payer}`, e.by && `recorded by ${e.by}`].filter(Boolean).join(' · ')}</span></p>
        <p className={`shrink-0 font-semibold tabular-nums ${e.cancelled ? 'text-soft line-through' : ''}`}>{less && '−'}{money(e.amount)}</p>
      </div>
      {(e.note || e.cancelledWhy) && <p className="text-sm">{e.cancelledWhy ? `${e.cancelledWhy} (${e.cancelledBy})` : e.note}</p>}
      {(p || onCancel) && <p className="flex gap-x-5 text-sm">{p && <Link to={`/fees/receipts/${e.id}`} className={`${linkStyle} inline-flex min-h-11 items-center`}>Receipt {receiptName(p.receiptNo)}</Link>}{onCancel && <button type="button" className={`${linkStyle} min-h-11`} aria-label={`Cancel ${e.label}, ${money(e.amount)}`} onClick={onCancel}>Cancel</button>}</p>}
    </li>
  );
}

function TermField() {
  const years = useGet<Year[]>('/school/years').data ?? [];
  const now = years.flatMap((y) => y.terms).find((t) => t.isCurrent);
  return <Select key={now?.id} label="For term" name="termId" required defaultValue={now?.id}>{years.map((y) => <optgroup key={y.id} label={y.name}>{y.terms.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isCurrent ? ' (now)' : ''}</option>)}</optgroup>)}</Select>;
}
const Amount = ({ error }: { error?: string }) => <Field label="Amount in GH₵" name="amount" inputMode="decimal" required maxLength={12} placeholder="1500.00" autoComplete="off" error={error} />;

function Pay({ s, onClose }: { s: Statement; onClose: () => void }) {
  const [method, setMethod] = useState<string>('MOMO');
  const send = useSend(({ v, again }: { v: Record<string, string>; again: boolean }) => api<{ receiptNo: number }>('POST', `/fees/students/${s.id}/payments`, { ...v, confirmDuplicate: again }), (r) => { toast(`Payment saved. Receipt ${receiptName(r.receiptNo)}.`); onClose(); });
  const e = fieldErrors(send.error), twice = send.error instanceof ApiError && send.error.code === 'POSSIBLE_DUPLICATE';
  return (
    <Dialog title={`Payment for ${s.fullName}`} onClose={onClose}>
      {/* Changing anything after the warning asks again. */}
      <form className="space-y-4" onChange={() => { if (send.error) send.reset(); }} onSubmit={(x) => { x.preventDefault(); send.mutate({ v: formValues(x.currentTarget), again: twice }); }}>
        <p className="text-soft">{money(Math.abs(s.balance))} {owed(s.balance)}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Amount error={e.amount} />
          <Field label="Paid on" name="on" type="date" required max={today()} defaultValue={today()} error={e.on} />
          <Select label="Paid by" name="method" value={method} onChange={(x) => setMethod(x.target.value)}>{METHODS.map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}</Select>
          <Field label={method === 'CHEQUE' ? 'Cheque number' : method === 'CASH' ? 'Reference (optional)' : 'Transaction number'} name="reference" maxLength={60} required={method !== 'CASH'} autoComplete="off" error={e.reference} />
          <Field label="Who paid (optional)" name="payer" maxLength={120} autoComplete="off" error={e.payer} />
          <TermField />
        </div>
        <Field label="Note (optional)" name="note" maxLength={300} error={e.note} hint="Only staff see this." />
        <ErrorNote error={send.error} />
        <Button type="submit" busy={send.isPending}>{twice ? 'Yes, save it as another payment' : 'Save and make receipt'}</Button>
      </form>
    </Dialog>
  );
}
function Charge({ s, onClose }: { s: Statement; onClose: () => void }) {
  const [kind, setKind] = useState<(typeof CHARGE_KINDS)[number]>('FEES');
  return (
    <FormDialog title={`Charge for ${s.fullName}`} onClose={onClose} done="Added to the account." button="Add" send={(v) => api('POST', `/fees/students/${s.id}/charges`, v)}>{(e) => <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Kind" name="kind" value={kind} onChange={(x) => setKind(x.target.value as typeof kind)}>{CHARGE_KINDS.filter((k) => k !== 'DISCOUNT' || s.can.setup).map((k) => <option key={k} value={k}>{FEE_KINDS[k].label}</option>)}</Select>
        <Amount error={e.amount} />
        <TermField />
        <Field label="Date" name="on" type="date" required max={today()} defaultValue={today()} error={e.on} />
      </div>
      <Field label="What for" name="label" required maxLength={80} placeholder={kind === 'DISCOUNT' ? 'Brother or sister here' : kind === 'PREVIOUS' ? 'Owed from last year' : 'Term fees'} error={e.label} hint="Parents see this." />
      <Field label="Note (optional)" name="note" maxLength={300} error={e.note} hint="Only staff see this." />
    </>}</FormDialog>
  );
}

export function ReceiptPage() {
  const { id } = useParams();
  const { me: { branding } } = useCurrent();
  const q = useGet<Receipt>(`/fees/receipts/${id}`), r = q.data;
  if (!r) return <Page title="Receipt">{q.error ? <ErrorNote error={q.error} /> : <Card flush><Skeleton rows={6} /></Card>}</Page>;
  return (
    <div className="mx-auto max-w-2xl space-y-4 print:max-w-none">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden"><Link to={`/students/${r.student.id}?tab=fees`} className={linkStyle}>Back to the fee account</Link><PaperButton path={`/fees/receipts/${r.id}/pdf`} title={`Receipt ${receiptName(r.receiptNo)}`} file={`receipt-${receiptName(r.receiptNo)}`} choice={{ name: 'size', options: RECEIPT_PAPER, first: 'A5' }} send={r.cancelled ? undefined : { studentId: r.student.id, path: `/fees/receipts/${r.id}/send` }}
      words={`${r.school.name} received ${money(r.amount)} for ${r.student.fullName} on ${showDate(r.on)}. Receipt ${receiptName(r.receiptNo)}. Thank you.`} /></div>
      <article className="overflow-hidden rounded-2xl border border-line bg-surface print:rounded-none print:border-0">
        <header className="flex flex-wrap items-center gap-4 border-b-4 border-brand p-5 print:px-0">
          {(branding.logoUrl || branding.iconUrl) && <BrandMark brand={branding} compact={!branding.logoUrl} />}
          <div className="min-w-0 flex-1 basis-52"><p className="font-display text-xl font-bold">{r.school.name}</p><p className="text-sm text-soft">{[r.school.address, r.school.phone, r.school.email].filter(Boolean).join(' · ')}</p></div>
          <div><h1 className="text-xl">Receipt</h1><p className="font-semibold tabular-nums">{receiptName(r.receiptNo)}</p></div>
        </header>
        <div className="space-y-5 p-5 print:px-0">
          {r.cancelled && <p className="rounded-xl border-2 border-danger px-4 py-3 text-lg font-bold text-danger">Cancelled. This receipt is not valid.</p>}
          <p><span className="block text-soft">Received</span><strong className={`font-display text-4xl ${r.cancelled ? 'line-through' : ''}`}>{money(r.amount)}</strong></p>
          <Facts rows={[['Student', `${r.student.fullName}, ${r.student.admissionNo}`], ['Class', r.student.className], ['For', r.term], ['Paid on', showDate(r.on)], ['Paid by', PAY_METHODS[r.method]], ['Reference', r.reference], ['Payer', r.payer], ['Received by', r.by]]} />
          <p className="border-t border-line pt-4">{r.balance > 0 ? 'Still to pay' : r.balance < 0 ? 'Paid in advance' : 'Account'} on {showDate(today())}: <strong>{r.balance ? money(Math.abs(r.balance)) : 'nothing to pay'}</strong></p>
        </div>
      </article>
    </div>
  );
}
