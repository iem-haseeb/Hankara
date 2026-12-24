import { METHODS, money, PAY_METHODS, VOUCHER_STATUS, voucherName, type PayMethod, type Voucher, type VoucherStatus } from '@hankra/shared';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError, useCurrent, useGet, useSend, type LearningFile } from '../api';
import { toast } from '../state';
import { Badge, BarList, Button, Card, Dialog, ErrorNote, Field, fieldErrors, Figures, formValues, linkStyle, ListHead, Loaded, Page, Select, showDate, showTime, Skeleton, Tabs, TextArea } from '../ui';
import { Chips, Steps } from './figures';
import { PaperButton, SIDEWAYS } from './paper';
import { ACCEPT, EditFiles, Facts, Files, FormDialog, sendFile } from './parts';
import { ExcelButton, plural, useRange } from './period';
import { today } from './students';

type Kind = { id: string; name: string; isActive: boolean };
type Overview = { total: number; count: number; byCategory: { name: string; amount: number; count: number }[]; byMethod: { method: PayMethod; amount: number }[]; waiting: { count: number; amount: number }; toPay: { count: number; amount: number }; received: number | null };
const TONE = { WAITING: 'gold', APPROVED: 'green', DECLINED: 'red', PAID: 'plain', CANCELLED: 'red' } as const;
const VoucherBadge = ({ status }: { status: VoucherStatus }) => <Badge tone={TONE[status]}>{VOUCHER_STATUS[status]}</Badge>;

/** Money going out: what waits for a yes, what has to be paid, and what was spent. */
export function SpendingPage() {
  const { can } = useCurrent();
  const [params, setParams] = useSearchParams();
  const tabs = [{ id: 'overview', label: 'Overview' }, { id: 'vouchers', label: 'Vouchers' }, ...(can('vouchers.pay') ? [{ id: 'kinds', label: 'Kinds of spending' }] : [])], tab = tabs.find((t) => t.id === params.get('tab'))?.id ?? 'overview';
  return (
    <Page title="Spending" intro="Every payment the school makes starts as a voucher. Someone else approves it before it is paid." action={can('vouchers.create') && <Button onClick={() => setParams({ tab, new: '1' })}><Plus className="size-4" aria-hidden />Ask for a payment</Button>}>
      <Tabs tabs={tabs} value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} />
      {tab === 'overview' ? <OverviewTab /> : tab === 'vouchers' ? <Vouchers /> : <Kinds />}
      {params.has('new') && can('vouchers.create') && <Ask onClose={() => setParams({ tab }, { replace: true })} />}
    </Page>
  );
}

function OverviewTab() {
  const { pick, good, query, label } = useRange('month');
  const q = useGet<Overview>(`/vouchers/overview?${query}`, { enabled: good }), d = q.data;
  const paid = useGet<{ rows: Voucher[] }>(`/vouchers/report?${query}`, { enabled: good });
  if (!d && q.error) return <ErrorNote error={q.error} />;
  return (
    <div className="space-y-4 xl:space-y-6">
      <div className="flex flex-wrap items-end gap-3 *:min-w-36 *:flex-1 sm:*:max-w-56">{pick}<div className="flex !max-w-none !flex-none flex-wrap gap-2"><PaperButton label="Print or PDF" path={`/vouchers/report?${query}&format=pdf`} title="Money spent" file={`money-spent-${today()}`} choice={{ ...SIDEWAYS, options: { portrait: 'Upright', landscape: 'Sideways' }, first: 'portrait' }} /><ExcelButton path={`/vouchers/report?${query}&format=xlsx`} /></div></div>
      {!d ? <Skeleton rows={4} /> : <>
        <Figures items={[
          { label: `Spent, ${label.toLowerCase()}`, value: money(d.total), note: plural(d.count, 'payment') },
          d.received !== null && { label: 'Fees received, same days', value: money(d.received), note: d.received >= d.total ? `${money(d.received - d.total)} more than was spent` : `${money(d.total - d.received)} less than was spent` },
          { label: 'Waiting for approval', value: money(d.waiting.amount), note: plural(d.waiting.count, 'voucher'), to: '/spending?tab=vouchers&show=WAITING' },
          { label: 'Approved, to be paid', value: money(d.toPay.amount), note: plural(d.toPay.count, 'voucher'), to: '/spending?tab=vouchers&show=APPROVED' },
        ]} />
        {d.total > 0 && <div className="grid items-start gap-4 lg:grid-cols-2 xl:gap-6">
          <Card title="What it was spent on"><BarList unit="" show={money} rows={d.byCategory.map((c) => ({ name: c.name, value: c.amount }))} /></Card>
          <Card title="How it was paid"><BarList unit="" show={money} rows={d.byMethod.map((m) => ({ name: PAY_METHODS[m.method], value: m.amount }))} /></Card></div>}
      </>}
      <Card flush title="Payments made"><Loaded query={{ ...paid, data: paid.data && [...paid.data.rows].reverse() }} empty="Nothing was paid in this period.">{(rows) => <VoucherList rows={rows} paid />}</Loaded></Card>
    </div>
  );
}

const COLS = 'xl:grid-cols-[6rem_1.6fr_1fr_7rem_10.5rem_8rem]';
const VoucherList = ({ rows, paid }: { rows: Voucher[]; paid?: boolean }) => <>
  <ListHead wide cols={COLS} names={['Voucher', 'Pay to', 'Kind', paid ? 'Paid on' : 'Asked on', paid ? 'How' : 'Status', '>Amount']} />
  <ul className="divide-y divide-line">{rows.map((v) => (
    <li key={v.id}><Link to={`/spending/${v.id}`} className={`grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-0.5 px-4 py-2.5 hover:bg-page sm:px-5 ${COLS}`}>
      <span className="text-sm tabular-nums max-xl:hidden">{voucherName(v.number)}</span>
      <span className="min-w-0"><span className="font-semibold">{v.payee}</span><span className="block truncate text-sm text-soft">{v.purpose}</span></span>
      <span className="min-w-0 truncate text-sm max-xl:hidden">{v.category.name}</span><span className="text-sm max-xl:hidden">{showDate(paid ? v.paidOn! : v.createdAt)}</span>
      <span className="text-sm max-xl:order-last max-xl:col-span-2">{paid ? <span className="max-xl:text-soft">{PAY_METHODS[v.method!]}<span className="xl:hidden">, {showDate(v.paidOn!)}</span></span> : <VoucherBadge status={v.status} />}<span className="ml-2 text-soft xl:hidden">{voucherName(v.number)}</span></span>
      <strong className={`text-right tabular-nums ${v.status === 'CANCELLED' || v.status === 'DECLINED' ? 'text-soft line-through' : ''}`}>{money(v.amount)}</strong></Link></li>))}</ul></>;

const SHOW = { ALL: 'All', WAITING: 'Waiting', APPROVED: 'To pay', PAID: 'Paid', NO: 'Declined or cancelled' } as const;
type Show = keyof typeof SHOW;
function Vouchers() {
  const [params, setParams] = useSearchParams(), show = (params.get('show') ?? 'ALL') in SHOW ? (params.get('show') ?? 'ALL') as Show : 'ALL';
  const q = useGet<Voucher[]>('/vouchers'), of = (s: Show) => (q.data ?? []).filter((v) => s === 'ALL' || (s === 'NO' ? v.status === 'DECLINED' || v.status === 'CANCELLED' : v.status === s));
  return <div className="space-y-4"><Chips label="Vouchers to show" value={show} onChange={(s) => setParams({ tab: 'vouchers', show: s }, { replace: true })} options={(Object.keys(SHOW) as Show[]).map((s) => ({ id: s, label: SHOW[s], n: q.data && of(s).length }))} />
    <Card flush><Loaded query={{ ...q, data: q.data && of(show) }} empty={show === 'WAITING' ? 'Nothing waits for approval.' : show === 'APPROVED' ? 'Nothing has to be paid.' : 'No vouchers here.'}>{(rows) => <VoucherList rows={rows} />}</Loaded></Card></div>;
}

function Kinds() {
  const q = useGet<Kind[]>('/vouchers/categories'), [open, setOpen] = useState<Kind | 'new' | null>(null);
  const usual = useSend(() => api('POST', '/vouchers/categories/usual'), () => toast('Added.'));
  return <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><p className="max-w-2xl text-soft">Every voucher belongs to one kind, so you can see where the money goes.</p><Button look="secondary" onClick={() => setOpen('new')}>Add a kind</Button></div>
    {q.data?.length === 0 && <Card><p>No kinds yet. Start with the usual ones for a school: salaries, utilities, resources, repairs, transport, food and office supplies.</p><Button className="mt-4" busy={usual.isPending} onClick={() => usual.mutate()}>Add the usual kinds</Button><ErrorNote error={usual.error} /></Card>}
    {q.data?.length !== 0 && <Card flush><Loaded query={q} empty="">{(rows) => <ul className="divide-y divide-line">{rows.map((k) => <li key={k.id} className="flex min-h-13 items-center gap-3 px-4 sm:px-5"><span className={`flex-1 font-medium ${k.isActive ? '' : 'text-soft'}`}>{k.name}</span>{!k.isActive && <Badge>Not in use</Badge>}<button type="button" className={linkStyle} aria-label={`Change ${k.name}`} onClick={() => setOpen(k)}>Change</button></li>)}</ul>}</Loaded></Card>}
    {open && <FormDialog title={open === 'new' ? 'Add a kind of spending' : 'Change'} onClose={() => setOpen(null)} done="Saved." send={(v) => (open === 'new' ? api('POST', '/vouchers/categories', { name: v.name }) : api('PUT', `/vouchers/categories/${open.id}`, { name: v.name, isActive: v.use === 'yes' }))}>{(e) => <>
      <Field label="Name" name="name" required maxLength={60} defaultValue={open === 'new' ? '' : open.name} error={e.name} />{open !== 'new' && <Select label="In use" name="use" defaultValue={open.isActive ? 'yes' : 'no'}><option value="yes">Yes</option><option value="no">No, keep it only for old vouchers</option></Select>}</>}</FormDialog>}
  </div>;
}

/** For a new voucher, or to correct one that nobody has answered yet. */
function Ask({ v, onClose }: { v?: Voucher; onClose: () => void }) {
  const go = useNavigate(), kinds = useGet<Kind[]>('/vouchers/categories').data?.filter((k) => k.isActive || k.id === v?.category.id), { can } = useCurrent();
  const [files, setFiles] = useState<File[]>([]);
  const send = useSend(async (b: Record<string, string>) => {
    const body = { payee: b.payee, payeeDetails: b.payeeDetails, purpose: b.purpose, categoryId: b.categoryId, amount: b.amount, neededOn: b.neededOn || null };
    if (v) { await api('PUT', `/vouchers/${v.id}`, body); return { id: v.id, words: 'Changed.', bad: false }; }
    const { id, number } = await api<{ id: string; number: number }>('POST', '/vouchers', body);
    try { for (const f of files) await sendFile(`/vouchers/${id}/files`, f); return { id, words: `${voucherName(number)} is sent for approval.`, bad: false }; } catch (e) { return { id, words: `Sent, but without the file. ${e instanceof Error ? e.message : ''}`, bad: true }; }
  }, ({ id, words, bad }) => { toast(words, bad); onClose(); if (!v) void go(`/spending/${id}`); });
  const e = fieldErrors(send.error);
  return (
    <Dialog title={v ? `Change ${voucherName(v.number)}` : 'Ask for a payment'} onClose={onClose}>{!kinds ? <Skeleton rows={5} /> : !kinds.length ? <p>There are no kinds of spending yet. {can('vouchers.pay') ? <Link className={linkStyle} to="/spending?tab=kinds">Add them first</Link> : 'Ask the Accounts Officer to add them first.'}</p> : (
      <form className="space-y-4" onSubmit={(x) => { x.preventDefault(); send.mutate(formValues(x.currentTarget)); }}>
        <Field label="Pay to" name="payee" required maxLength={120} autoComplete="off" defaultValue={v?.payee} error={e.payee} hint="A person or a company" />
        <div className="grid items-start gap-4 sm:grid-cols-2"><Field label="Amount in GH₵" name="amount" inputMode="decimal" required maxLength={12} placeholder="450.00" autoComplete="off" defaultValue={v ? (v.amount / 100).toFixed(2) : ''} error={e.amount} />
          <Select label="Kind of spending" name="categoryId" required defaultValue={v?.category.id ?? ''}><option value="" disabled>Choose…</option>{kinds.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</Select></div>
        <TextArea label="What for" name="purpose" required rows={3} maxLength={500} defaultValue={v?.purpose} error={e.purpose} />
        <div className="grid items-start gap-4 sm:grid-cols-2"><Field label="Where to send the money (optional)" name="payeeDetails" maxLength={200} autoComplete="off" defaultValue={v?.payeeDetails ?? ''} error={e.payeeDetails} hint="Mobile Money or bank number" /><Field label="Needed on (optional)" name="neededOn" type="date" defaultValue={v?.neededOn ?? ''} error={e.neededOn} /></div>
        {!v && <Field label="Bill or quotation (optional)" type="file" multiple accept={ACCEPT} hint="A photo is fine. Up to 5 files of 5 MB." error={files.length > 5 ? 'Choose up to 5 files' : undefined} onChange={(x) => setFiles([...(x.target.files ?? [])])} />}
        <ErrorNote error={send.error} /><Button type="submit" busy={send.isPending} disabled={files.length > 5}>{v ? 'Save' : 'Send for approval'}</Button>
      </form>)}</Dialog>
  );
}

type Full = Voucher & { attached: LearningFile[]; mine: boolean; canChange: boolean; canAnswer: boolean; needsOther: boolean; ownApproval: boolean; canPay: boolean; canAttach: boolean; canCancel: boolean };
export function VoucherPage() {
  const { id } = useParams(), q = useGet<Full>(`/vouchers/${id}`), v = q.data;
  const [text, setText] = useState(''), [open, setOpen] = useState<'change' | 'pay' | 'cancel' | null>(null);
  const answer = useSend((approve: boolean) => api('PUT', `/vouchers/${id}/answer`, { approve, decision: text }), () => toast('Saved. The person who asked is told.'));
  const top = <Link to="/spending?tab=vouchers" className={`${linkStyle} inline-block`}>All vouchers</Link>, e = fieldErrors(answer.error);
  if (!v) return <div className="space-y-3">{top}{q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />}</div>;
  const no = v.status === 'DECLINED', gone = v.status === 'CANCELLED';
  return (
    <div className="space-y-5">{top}
      <Page title={`${money(v.amount)} to ${v.payee}`} intro={`${voucherName(v.number)}, ${v.category.name}`} action={<div className="flex flex-wrap items-center gap-3"><VoucherBadge status={v.status} /><PaperButton label="Print voucher" path={`/vouchers/${v.id}/pdf`} title={`Payment voucher ${voucherName(v.number)}`} file={`voucher-${voucherName(v.number)}`} /></div>}>
        <Card><Steps steps={[
          { label: 'Asked', note: `${v.requestedBy}, ${showTime(v.createdAt)}`, done: true },
          { label: no ? 'Declined' : v.decidedAt ? 'Approved' : 'Approval', note: v.decidedAt && `${v.decidedBy}, ${showTime(v.decidedAt)}`, done: !!v.decidedAt, bad: no },
          ...(no ? [] : gone ? [...(v.paidOn ? [{ label: 'Paid', note: showDate(v.paidOn), done: true }] : []), { label: 'Cancelled', note: `${v.cancelledBy}, ${showTime(v.cancelledAt!)}`, done: true, bad: true }] : [{ label: 'Paid', note: v.paidOn && `${showDate(v.paidOn)}, ${PAY_METHODS[v.method!]}`, done: !!v.paidOn }]),
        ]} /></Card>
        <div className="grid items-start gap-4 lg:grid-cols-2 xl:gap-6">
          <Card title="What it is for"><div className="space-y-5"><Facts rows={[['For', v.purpose], ...(v.payeeDetails ? [['Send the money to', v.payeeDetails] as [string, string]] : []), ...(v.neededOn ? [['Needed on', showDate(v.neededOn)] as [string, string]] : []), ...(v.reference ? [['Reference', v.reference] as [string, string]] : []), ...(v.paidBy ? [['Payment recorded by', v.paidBy] as [string, string]] : []), ...(v.decision ? [['Note', v.decision] as [string, string]] : []), ...(v.cancelledWhy ? [['Why cancelled', v.cancelledWhy] as [string, string]] : [])]} />
            <div className="space-y-2"><h3 className="text-sm">Bill and receipt</h3>{v.canAttach ? <EditFiles files={v.attached} path={`/vouchers/${v.id}/files`} /> : v.attached.length ? <Files files={v.attached} /> : <p className="text-sm text-soft">No files.</p>}</div>
            {(v.canChange || v.canCancel) && <div className="flex flex-wrap gap-2 border-t border-line pt-4">{v.canChange && <Button look="secondary" onClick={() => setOpen('change')}>Change</Button>}{v.canCancel && <Button look="danger" onClick={() => setOpen('cancel')}>Cancel this voucher</Button>}</div>}</div></Card>
          {v.canAnswer ? <Card title="Your answer"><div className="space-y-4">{v.ownApproval && <p className="text-sm text-soft">You asked for this yourself. You may approve it because nobody else can. The activity log says so.</p>}
            <TextArea label="Note" rows={3} maxLength={500} value={text} onChange={(x) => setText(x.target.value)} error={e.decision} hint="Needed when you decline." />{!e.decision && <ErrorNote error={answer.error} />}
            <div className="flex flex-wrap gap-2"><Button busy={answer.isPending && answer.variables} disabled={answer.isPending} onClick={() => answer.mutate(true)}>Approve {money(v.amount)}</Button><Button look="danger" busy={answer.isPending && !answer.variables} disabled={answer.isPending} onClick={() => answer.mutate(false)}>Decline</Button></div></div></Card>
            : v.canPay ? <Card title="Ready to pay"><p>Pay {v.payee} first. Then record here how it was paid.</p><Button className="mt-4" onClick={() => setOpen('pay')}>Record the payment</Button></Card>
            : v.status === 'WAITING' ? <Card title="Waiting for approval"><p className="text-soft">{v.needsOther ? 'You asked for this yourself, so someone else has to approve it.' : 'The Proprietor has been told. Do not pay before it is approved.'}</p></Card>
            : v.status === 'APPROVED' ? <Card title="Approved"><p className="text-soft">The Accounts Officer has been told to pay it.</p></Card> : null}
        </div>
      </Page>
      {open === 'change' && <Ask v={v} onClose={() => setOpen(null)} />}{open === 'pay' && <Pay v={v} onClose={() => setOpen(null)} />}
      {open === 'cancel' && <FormDialog title={`Cancel ${voucherName(v.number)}`} button="Cancel the voucher" done="Cancelled." onClose={() => setOpen(null)} send={(x) => api('POST', `/vouchers/${v.id}/cancel`, x)}>{(x) => <><p>{v.status === 'PAID' ? 'It was already paid. Once cancelled it no longer counts as spent, so do this only if the money came back or it was entered by mistake.' : 'It keeps its number, and can no longer be paid.'}</p><TextArea label="Why" name="why" required maxLength={300} error={x.why} /></>}</FormDialog>}
    </div>
  );
}

function Pay({ v, onClose }: { v: Voucher; onClose: () => void }) {
  const [method, setMethod] = useState<PayMethod>('BANK');
  const send = useSend(({ b, again }: { b: Record<string, string>; again: boolean }) => api('PUT', `/vouchers/${v.id}/paid`, { ...b, confirmDuplicate: again }), () => { toast('Payment recorded.'); onClose(); });
  const e = fieldErrors(send.error), twice = send.error instanceof ApiError && send.error.code === 'POSSIBLE_DUPLICATE';
  return (
    <Dialog title={`${money(v.amount)} to ${v.payee}`} onClose={onClose}><form className="space-y-4" onChange={() => { if (send.error) send.reset(); }} onSubmit={(x) => { x.preventDefault(); send.mutate({ b: formValues(x.currentTarget), again: twice }); }}>
      <div className="grid items-start gap-4 sm:grid-cols-2"><Field label="Paid on" name="paidOn" type="date" required min={v.createdAt.slice(0, 10)} max={today()} defaultValue={today()} error={e.paidOn} />
        <Select label="Paid by" name="method" value={method} onChange={(x) => setMethod(x.target.value as PayMethod)}>{METHODS.map((m) => <option key={m} value={m}>{PAY_METHODS[m]}</option>)}</Select></div>
      <Field label={method === 'CHEQUE' ? 'Cheque number' : method === 'CASH' ? 'Reference (optional)' : 'Transaction number'} name="reference" maxLength={80} required={method !== 'CASH'} autoComplete="off" error={e.reference} />
      <ErrorNote error={send.error} /><Button type="submit" busy={send.isPending}>{twice ? 'Yes, save it as another payment' : 'Save'}</Button></form></Dialog>
  );
}
