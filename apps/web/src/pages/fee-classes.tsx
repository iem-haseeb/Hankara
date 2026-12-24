import { money } from '@hankra/shared';
import { Plus, Printer, Undo2, X } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, ApiError, useCurrent, useGet, useSend } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, Checks, Dialog, ErrorNote, Field, inputStyle, linkStyle, ListHead, Menu, Select, showDate, Skeleton, TextArea } from '../ui';
import { plural, type ClassFeesData, type FeeClass } from './fee-office';
import { PaperDialog } from './paper';
import { FormDialog } from './parts';

export type FeeSettings = { payHow: string | null; combineDiscounts: boolean };
type Bill = { id: string; fullName: string; classId: string; className: string; lines: { label: string; amount: number }[]; discounts: { label: string; amount: number }[]; total: number; check: string | null };
const sum = (list: { amount: number }[]) => list.reduce((n, x) => n + x.amount, 0);

const COLS = 'xl:grid-cols-[9rem_1fr_7.5rem_7.5rem_9.5rem]';

/** What every class pays for a term, and sending it out as bills. */
export function ClassFees() {
  const { can } = useCurrent(), setup = can('fees.setup');
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<{ what: 'edit' | 'back' | 'print'; c: FeeClass } | 'bill' | 'copy' | 'due' | 'pay' | null>(null);
  const term = params.get('term');
  const q = useGet<ClassFeesData>(`/fees/classes${term ? `?termId=${term}` : ''}`), d = q.data;
  const settings = useGet<FeeSettings>('/fees/settings').data;
  if (!d) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />;
  if (!d.term) return <Card><p>Add an academic year and a term under Settings first.</p></Card>;
  const t = d.term, waiting = d.classes.reduce((n, c) => n + c.waiting, 0), close = () => setOpen(null);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-52 flex-1 sm:max-w-72"><Select label="Term" value={t.id} onChange={(e) => setParams({ tab: 'classes', term: e.target.value }, { replace: true })}>{d.terms.map((x) => <option key={x.id} value={x.id}>{x.name}, {x.year}{x.isCurrent ? ' (now)' : ''}</option>)}</Select></div>
        {setup && <Button look="secondary" onClick={() => setOpen('copy')}>Copy fees</Button>}
        {can('fees.manage') && <Button disabled={!waiting} onClick={() => setOpen('bill')}>{waiting ? `Bill ${plural(waiting, 'student')}` : d.classes.some((c) => c.fees.length) ? 'Everyone is billed' : 'No fees set yet'}</Button>}
      </div>
      <dl className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line md:grid-cols-[1fr_2fr]">
        <div className="flex items-start justify-between gap-4 bg-surface px-4 py-3 sm:px-5"><div><dt className="text-sm text-soft">Fees are due on</dt><dd className="font-semibold">{showDate(t.dueOn ?? t.startsOn)}</dd>{!t.dueOn && <dd className="text-sm text-soft">The first day of term</dd>}</div>{setup && <button type="button" className={`${linkStyle} text-sm`} onClick={() => setOpen('due')}>Change</button>}</div>
        <div className="flex items-start justify-between gap-4 bg-surface px-4 py-3 sm:px-5"><div className="min-w-0"><dt className="text-sm text-soft">How to pay, as parents see it</dt><dd className="line-clamp-3 break-words whitespace-pre-line">{settings?.payHow ?? <span className="text-soft">Not written yet</span>}</dd></div>{setup && settings && <button type="button" className={`${linkStyle} text-sm`} onClick={() => setOpen('pay')}>Change</button>}</div>
      </dl>
      <Card flush title={`${t.name}, ${t.year}`}>
        <ListHead wide cols={COLS} names={['Class', 'What they pay', '>Each student', 'Bills', false]} />
        <ul className="divide-y divide-line">{d.classes.map((c) => {
          const billed = c.fees.some((f) => f.billed > 0);
          return <li key={c.id} className={`grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 sm:px-5 xl:py-2.5 ${COLS}`}>
            <p className="font-semibold">{c.name} <span className="block text-sm font-normal text-soft">{plural(c.students, 'student')}</span></p>
            <p className="text-sm text-soft max-xl:order-3 max-xl:col-span-2" title={c.setBy ? `Set by ${c.setBy} on ${showDate(c.setAt!)}` : undefined}>{c.fees.length ? c.fees.map((f) => `${f.label} ${money(f.amount)}`).join(' + ') : 'No fees set'}</p>
            <p className="text-right font-semibold tabular-nums">{c.fees.length > 0 && money(sum(c.fees))}</p>
            <p className="max-xl:order-4">{c.fees.length > 0 && c.students > 0 && <Badge tone={c.waiting ? 'gold' : 'green'}>{c.waiting ? `${c.waiting} not billed` : 'Billed'}</Badge>}</p>
            <div className="flex justify-end gap-1 max-xl:order-5">
              {setup && <Button look="secondary" aria-label={`${c.fees.length ? 'Change' : 'Set'} fees of ${c.name}`} onClick={() => setOpen({ what: 'edit', c })}>{c.fees.length ? 'Change' : 'Set fees'}</Button>}
              {billed && <Menu label="" name={`More for ${c.name}`} items={[{ label: 'Print statements', icon: <Printer className="size-4" aria-hidden />, onClick: () => setOpen({ what: 'print', c }) }, setup && { label: 'Take the bill back', icon: <Undo2 className="size-4" aria-hidden />, danger: true, onClick: () => setOpen({ what: 'back', c }) }]} />}
            </div></li>;
        })}</ul>
      </Card>
      {open && typeof open === 'object' && open.what === 'print' && <PaperDialog path={`/fees/classes/${open.c.id}/pdf?termId=${t.id}`} title={`Statements for ${open.c.name}, ${t.name}`} file={`fee-statements-${open.c.name}`} onClose={close} />}
      {open === 'bill' && <BillDialog termId={t.id} term={`${t.name}, ${t.year}`} onClose={close} />}
      {open === 'copy' && <CopyDialog d={d} onClose={close} />}
      {open === 'due' && <FormDialog title={`${t.name} fees are due on`} done="Saved." onClose={close} send={(v) => api('PUT', `/fees/terms/${t.id}/due`, v)}>{(e) => <Field label="Day" name="dueOn" type="date" defaultValue={t.dueOn ?? ''} error={e.dueOn} hint="Whatever is unpaid after this day counts as late. Empty means the first day of term." />}</FormDialog>}
      {open === 'pay' && settings && <FormDialog title="How to pay" done="Saved." onClose={close} send={(v) => api('PUT', '/fees/settings', { ...v, combineDiscounts: settings.combineDiscounts })}>{(e) => <TextArea label="What parents should do" name="payHow" rows={5} maxLength={600} defaultValue={settings.payHow ?? ''} error={e.payHow} hint="The mobile money number and name, bank account, opening hours, and what to write as the reference." />}</FormDialog>}
      {open && typeof open === 'object' && open.what === 'edit' && <EditClass c={open.c} termId={t.id} term={t.name} onClose={close} />}
      {open && typeof open === 'object' && open.what === 'back' && <FormDialog title={`Take back the ${t.name} bill of ${open.c.name}`} button="Take it back" done="The bill was taken back. Correct the fees, then bill the class again." onClose={close} send={(v) => api('POST', `/fees/classes/${open.c.id}/take-back`, { ...v, termId: t.id })}>{(e) => <>
        <p>The class fees and automatic discounts of this term are crossed out on every account in {open.c.name}. Payments stay. Parents are told that the school is correcting the bill.</p><Field label="Reason" name="why" required maxLength={300} error={e.why} hint="Only staff see this." /></>}</FormDialog>}
    </div>
  );
}

type Draft = { key: number; id?: string; kind: 'FEES' | 'EXTRA'; label: string; amount: string; locked: boolean };
let nextKey = 1;
function EditClass({ c, termId, term, onClose }: { c: FeeClass; termId: string; term: string; onClose: () => void }) {
  const [rows, setRows] = useState<Draft[]>(() => c.fees.length ? c.fees.map((f) => ({ key: nextKey++, id: f.id, kind: f.kind, label: f.label, amount: (f.amount / 100).toFixed(2), locked: f.billed > 0 })) : [{ key: nextKey++, kind: 'FEES', label: 'School fees', amount: '', locked: false }]);
  const save = useSend(() => api('PUT', `/fees/classes/${c.id}`, { termId, fees: rows.map(({ id, kind, label, amount }) => ({ id, kind, label, amount })) }), () => { toast('Fees saved.'); onClose(); });
  const change = (key: number, o: Partial<Draft>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...o } : r)));
  const errors = save.error instanceof ApiError ? save.error.fields : {};
  return (
    <Dialog title={`${c.name}, ${term}`} onClose={onClose} wide>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {rows.some((r) => r.locked) && <p className="text-soft">Lines already on students’ accounts cannot be changed here. You can add new ones, or take the bill back.</p>}
        <ul className="space-y-3">{rows.map((r, i) => (
          <li key={r.key} className="grid grid-cols-[1fr_auto] gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1.4fr_1fr_8rem_auto] sm:border-0 sm:p-0">
            <input aria-label={`Name of line ${i + 1}`} placeholder="What for" required maxLength={80} disabled={r.locked} value={r.label} onChange={(e) => change(r.key, { label: e.target.value })} className={`${inputStyle} border-line max-sm:col-start-1 disabled:bg-page`} />
            <select aria-label={`Kind of line ${i + 1}`} disabled={r.locked} value={r.kind} onChange={(e) => change(r.key, { kind: e.target.value as Draft['kind'] })} className={`${inputStyle} border-line max-sm:col-span-2 max-sm:row-start-2 disabled:bg-page`}><option value="FEES">School fees</option><option value="EXTRA">Additional charge</option></select>
            <input aria-label={`Amount of line ${i + 1} in GH₵`} placeholder="GH₵" inputMode="decimal" required maxLength={12} disabled={r.locked} value={r.amount} onChange={(e) => change(r.key, { amount: e.target.value })} aria-invalid={!!errors[`fees.${i}.amount`]} className={`${inputStyle} text-right tabular-nums max-sm:col-span-2 disabled:bg-page ${errors[`fees.${i}.amount`] ? 'border-danger' : 'border-line'}`} />
            <button type="button" aria-label={`Remove ${r.label || `line ${i + 1}`}`} disabled={r.locked} onClick={() => setRows(rows.filter((x) => x.key !== r.key))} className="grid size-11 place-items-center rounded-lg hover:bg-page disabled:invisible max-sm:col-start-2 max-sm:row-start-1"><X className="size-4" /></button>
          </li>))}</ul>
        <Button look="secondary" onClick={() => setRows([...rows, { key: nextKey++, kind: 'EXTRA', label: '', amount: '', locked: false }])}><Plus className="size-4" aria-hidden />Add a line</Button>
        <p className="text-sm text-soft">Percentage discounts are taken off school fees only, never off additional charges.</p>
        <ErrorNote error={save.error && Object.keys(errors).length ? new Error(Object.values(errors)[0]) : save.error} />
        <Button type="submit" busy={save.isPending}>Save</Button>
      </form>
    </Dialog>
  );
}

function CopyDialog({ d, onClose }: { d: ClassFeesData; onClose: () => void }) {
  const t = d.term!, others = d.terms.filter((x) => x.id !== t.id);
  const [from, setFrom] = useState(others[0]?.id ?? t.id), [source, setSource] = useState('');
  const empty = d.classes.filter((c) => !c.fees.length);
  const [to, setTo] = useState(empty.map((c) => c.id));
  // Within one term there has to be a class to copy from.
  const needsSource = from === t.id, sources = d.classes.filter((c) => !needsSource || c.fees.length);
  const copy = useSend(() => api<{ done: string[]; kept: string[] }>('POST', '/fees/classes/copy', { fromTermId: from, fromClassId: source || null, termId: t.id, classIds: to }), (r) => {
    toast(r.done.length ? `Copied to ${r.done.join(', ')}.` : 'There were no fees to copy.', !r.done.length); if (r.done.length) onClose();
  });
  return (
    <Dialog title={`Copy fees into ${t.name}, ${t.year}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); copy.mutate(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="From term" value={from} onChange={(e) => { setFrom(e.target.value); setSource(''); }}>{d.terms.map((x) => <option key={x.id} value={x.id}>{x.name}, {x.year}</option>)}</Select>
          <Select label="From class" required={needsSource} value={source} onChange={(e) => setSource(e.target.value)}><option value="">{needsSource ? 'Choose a class' : 'Each class from itself'}</option>{sources.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        </div>
        {empty.length ? <Checks legend="Into these classes" value={to} onChange={setTo} options={empty.map((c) => ({ value: c.id, label: c.name }))} /> : <p>Every class already has fees for this term. Nothing is ever copied over them.</p>}
        <ErrorNote error={copy.error} />
        <Button type="submit" disabled={!to.length} busy={copy.isPending}>Copy</Button>
      </form>
    </Dialog>
  );
}

/** Shows every bill before it goes out. What is on screen is exactly what is sent. */
function BillDialog({ termId, term, onClose }: { termId: string; term: string; onClose: () => void }) {
  const [classId, setClassId] = useState('');
  const q = useGet<Bill[]>(`/fees/bill?termId=${termId}`);
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const rows = (q.data ?? []).filter((b) => !classId || b.classId === classId), classes = [...new Map((q.data ?? []).map((b) => [b.classId, b.className]))];
  // Anyone the office should look at first starts without a tick.
  const isOn = (b: Bill) => changed[b.id] ?? !b.check, chosen = rows.filter(isOn), total = chosen.reduce((n, b) => n + b.total, 0), off = chosen.reduce((n, b) => n + sum(b.discounts), 0), checks = rows.filter((b) => b.check);
  const send = useSend(() => api<{ students: number; total: number }>('POST', '/fees/bill', { termId, studentIds: chosen.map((b) => b.id), total }), (r) => { toast(`${plural(r.students, 'student')} billed, ${money(r.total)} in all. Parents were told.`); onClose(); });
  const Row = (b: Bill) => (
    <li key={b.id}><label className="flex cursor-pointer items-start gap-3 px-1 py-2.5"><input type="checkbox" className="mt-1 size-4 shrink-0 accent-brand" checked={isOn(b)} onChange={(e) => setChanged({ ...changed, [b.id]: e.target.checked })} />
      <span className="min-w-0 flex-1"><span className="font-medium">{b.fullName}</span> <span className="text-sm text-soft">{b.className}</span>{b.check && <span className="block text-sm font-medium text-danger">{b.check}</span>}
        <span className="block text-sm text-soft">{b.lines.map((l) => `${l.label} ${money(l.amount)}`).join(' + ')}</span>{b.discounts.map((x) => <span key={x.label} className="block text-sm text-brand-ink">{x.label} −{money(x.amount)}</span>)}</span>
      <strong className="shrink-0 tabular-nums">{money(b.total)}</strong></label></li>);
  return (
    <Dialog title={`Bills for ${term}`} onClose={onClose} wide>
      {!q.data ? (q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />) : (
        <div className="space-y-4">
          <Select label="Class" value={classId} onChange={(e) => setClassId(e.target.value)}><option value="">All classes that are not billed yet</option>{classes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select>
          {checks.length > 0 && <section className="rounded-xl border border-danger/30 px-3 py-2"><h3 className="font-semibold">Look at these first</h3><p className="text-sm text-soft">They are left out unless you tick them.</p><ul className="divide-y divide-line">{checks.map(Row)}</ul></section>}
          <ul className="divide-y divide-line">{rows.filter((b) => !b.check).map(Row)}</ul>
          <ErrorNote error={send.error} />
          <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3 sm:-mx-5 sm:px-5">
            <p><strong className="tabular-nums">{money(total)}</strong> for {plural(chosen.length, 'student')}{off > 0 && <span className="block text-sm text-soft">after {money(off)} of discounts</span>}</p>
            <Button disabled={!chosen.length} busy={send.isPending} onClick={() => send.mutate()}>Send these bills</Button>
          </div>
        </div>)}
    </Dialog>
  );
}
