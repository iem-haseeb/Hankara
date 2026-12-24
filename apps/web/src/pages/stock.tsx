import { isLow, money, MOVE_KINDS, ORDER_STATUS, orderName, STOCK_KINDS, type MoveKind, type OrderStatus, type StockKind } from '@hankra/shared';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, useCurrent, useGet, useSend } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, Dialog, ErrorNote, Field, fieldErrors, inputStyle, linkStyle, ListHead, Loaded, Page, Select, showDate, showTime, Skeleton, Tabs, TextArea } from '../ui';
import { Chips, Steps } from './figures';
import { PaperButton } from './paper';
import { FormDialog, Phone } from './parts';
import { ExcelButton, plural, useRange } from './period';
import { today } from './students';

type Item = { id: string; name: string; kind: StockKind; unit: string; place: string | null; quantity: number; lowAt: number; isActive: boolean };
type Move = { id: string; itemId: string; item: string; unit: string; kind: MoveKind; change: number; left: number; department: string | null; person: string | null; note: string | null; order: { id: string; number: number } | null; by: string; at: string };
type Supplier = { id: string; name: string; phone: string | null; email: string | null; address: string | null; supplies: string | null; isActive: boolean; orders: number };
type Order = { id: string; number: number; status: OrderStatus; note: string | null; askedBy: string; createdAt: string; decidedBy: string | null; decidedAt: string | null; decision: string | null; closedBy: string | null; closedAt: string | null; supplier: { id: string; name: string; phone: string | null }; total: number; lines: { itemId: string; name: string; unit: string; quantity: number; received: number; price: number }[] };
const TABS = [{ id: 'items', label: 'In stock' }, { id: 'orders', label: 'Orders' }, { id: 'moves', label: 'In and out' }, { id: 'suppliers', label: 'Suppliers' }] as const;
type TabId = (typeof TABS)[number]['id'];
const TONE = { WAITING: 'gold', ORDERED: 'green', RECEIVED: 'plain', DECLINED: 'red', CANCELLED: 'red' } as const;
const OrderBadge = ({ status }: { status: OrderStatus }) => <Badge tone={TONE[status]}>{ORDER_STATUS[status]}</Badge>;
const kinds = Object.entries(STOCK_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>);

export function StockPage() {
  const { can } = useCurrent(), manages = can('inventory.manage');
  const [params, setParams] = useSearchParams(), tab = TABS.find((t) => t.id === params.get('tab'))?.id ?? 'items', make = params.has('new');
  const close = () => setParams({ tab }, { replace: true });
  const words = { items: 'Add an item', orders: 'Order supplies', suppliers: 'Add a supplier', moves: null }[tab];
  return (
    <Page title="Stock" action={manages && words && <Button onClick={() => setParams({ tab, new: '1' })}><Plus className="size-4" aria-hidden />{words}</Button>}>
      <Tabs<TabId> tabs={TABS} value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} />
      {tab === 'items' ? <Items /> : tab === 'orders' ? <Orders /> : tab === 'moves' ? <Moves /> : <Suppliers />}
      {make && manages && (tab === 'items' ? <ItemForm onClose={close} /> : tab === 'orders' ? <OrderForm onClose={close} /> : tab === 'suppliers' && <SupplierForm onClose={close} />)}
    </Page>
  );
}

// ---- Items ----

const ITEM = 'xl:grid-cols-[1.6fr_1fr_1.2fr_9rem_7rem]';
function Items() {
  const q = useGet<Item[]>('/inventory/items'), [params, setParams] = useSearchParams(), [find, setFind] = useState(''), [kind, setKind] = useState('');
  const show = params.get('show') === 'low' ? 'low' : params.get('show') === 'old' ? 'old' : 'all', all = q.data ?? [];
  const of = (s: 'all' | 'low' | 'old') => all.filter((i) => (s === 'old' ? !i.isActive : i.isActive && (s === 'all' || isLow(i))));
  const rows = q.data && of(show).filter((i) => (!kind || i.kind === kind) && `${i.name} ${i.place ?? ''}`.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3"><div className="min-w-44 flex-1 sm:max-w-xs"><Field label="Find" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or place" /></div><div className="min-w-40 flex-1 sm:max-w-52"><Select label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Every kind</option>{kinds}</Select></div>
        <div className="flex flex-wrap gap-2"><PaperButton label="Print or PDF" path="/inventory/items?format=pdf" title="Stock list" file={`stock-${today()}`} /><ExcelButton path="/inventory/items?format=xlsx" /></div></div>
      <Chips label="Items to show" value={show} onChange={(s) => setParams({ tab: 'items', show: s }, { replace: true })} options={[{ id: 'all', label: 'All', n: of('all').length }, { id: 'low', label: 'Running low', n: of('low').length }, ...(of('old').length ? [{ id: 'old' as const, label: 'Not in use', n: of('old').length }] : [])]} />
      <Card flush><Loaded query={{ ...q, data: rows }} empty={!all.length ? 'Nothing in the store yet. Add the first item.' : show === 'low' ? 'Nothing is running low.' : 'Nothing matches.'}>{(list) => <><ListHead wide cols={ITEM} names={['Item', 'Kind', 'Where', '>In stock', '>Low at']} />
        <ul className="divide-y divide-line">{list.map((i) => <li key={i.id}><Link to={`/stock/items/${i.id}`} className={`grid grid-cols-[1fr_auto] items-center gap-x-4 px-4 py-2.5 hover:bg-page sm:px-5 ${ITEM}`}>
          <span className="min-w-0"><span className="font-semibold">{i.name}</span>{isLow(i) && <> <Badge tone="red">{i.quantity ? 'Low' : 'None left'}</Badge></>}<span className="block text-sm text-soft xl:hidden">{[STOCK_KINDS[i.kind], i.place].filter(Boolean).join(' · ')}</span></span>
          <span className="text-sm max-xl:hidden">{STOCK_KINDS[i.kind]}</span><span className="truncate text-sm max-xl:hidden">{i.place ?? '–'}</span>
          <span className="text-right"><strong className={`tabular-nums ${isLow(i) ? 'text-danger' : ''}`}>{i.quantity}</strong> <span className="text-sm text-soft">{i.unit}</span></span><span className="text-right text-sm text-soft tabular-nums max-xl:hidden">{i.lowAt || '–'}</span></Link></li>)}</ul></>}</Loaded></Card>
    </div>
  );
}
function ItemForm({ i, onClose }: { i?: Item; onClose: () => void }) {
  return <FormDialog title={i ? `Change ${i.name}` : 'Add an item'} onClose={onClose} done="Saved." send={({ use, ...v }) => api(i ? 'PUT' : 'POST', i ? `/inventory/items/${i.id}` : '/inventory/items', { ...v, lowAt: v.lowAt || 0, isActive: use !== 'no' })}>{(e) => <>
    <Field label="Name" name="name" required maxLength={100} defaultValue={i?.name} error={e.name} placeholder="Exercise books, A5" />
    <div className="grid items-start gap-4 sm:grid-cols-2"><Select label="Kind" name="kind" defaultValue={i?.kind ?? 'STATIONERY'}>{kinds}</Select><Field label="Counted in" name="unit" required maxLength={20} defaultValue={i?.unit} error={e.unit} placeholder="boxes, pieces, reams" />
      <Field label="Where it is kept (optional)" name="place" maxLength={80} defaultValue={i?.place ?? ''} error={e.place} placeholder="Main store, shelf 2" /><Field label="Tell me when there are only" name="lowAt" type="number" min={0} defaultValue={i?.lowAt ?? ''} error={e.lowAt} hint="Leave empty for no warning." /></div>
    {i ? <Select label="In use" name="use" defaultValue={i.isActive ? 'yes' : 'no'}><option value="yes">Yes</option><option value="no">No, keep it only for the records</option></Select> : <p className="text-sm text-soft">Next, open the item and take in what you have.</p>}</>}</FormDialog>;
}

export function StockItemPage() {
  const { id } = useParams(), { can } = useCurrent(), manages = can('inventory.manage');
  const q = useGet<Item & { moves: Move[]; coming: { id: string; number: number; quantity: number }[] }>(`/inventory/items/${id}`), i = q.data;
  const [open, setOpen] = useState<MoveKind | 'edit' | null>(null);
  const top = <Link to="/stock" className={`${linkStyle} inline-block`}>All stock</Link>;
  if (!i) return <div className="space-y-3">{top}{q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />}</div>;
  return (
    <div className="space-y-5">{top}
      <Page title={i.name} intro={[STOCK_KINDS[i.kind], i.place].filter(Boolean).join(', ')} action={manages && <Button look="secondary" onClick={() => setOpen('edit')}>Change details</Button>}>
        <div className="grid items-start gap-4 lg:grid-cols-[20rem_1fr] xl:gap-6">
          <Card><p className="text-sm text-soft">In stock</p><p className={`font-display text-4xl font-bold tabular-nums ${isLow(i) ? 'text-danger' : ''}`}>{i.quantity} <span className="text-lg font-semibold">{i.unit}</span></p>
            {i.lowAt > 0 && <p className={`mt-1 text-sm ${isLow(i) ? 'font-medium text-danger' : 'text-soft'}`}>{isLow(i) ? 'Running low.' : ''} Warning at {i.lowAt}</p>}
            {i.coming.map((o) => <p key={o.id} className="mt-1 text-sm">{o.quantity} more on the way, <Link className={linkStyle} to={`/stock/orders/${o.id}`}>{orderName(o.number)}</Link></p>)}
            {manages && (i.isActive ? <div className="mt-5 grid grid-cols-2 gap-2"><Button disabled={!i.quantity} onClick={() => setOpen('ISSUED')}>Give out</Button><Button look="secondary" onClick={() => setOpen('RECEIVED')}>Take in</Button><Button look="secondary" onClick={() => setOpen('RETURNED')}>Brought back</Button><Button look="secondary" onClick={() => setOpen('COUNTED')}>Count</Button><Button look="danger" disabled={!i.quantity} onClick={() => setOpen('DAMAGED')}>Damaged</Button><Button look="danger" disabled={!i.quantity} onClick={() => setOpen('MISSING')}>Missing</Button></div> : <p className="mt-4 text-soft">Not in use any more.</p>)}</Card>
          <Card flush title="In and out">{i.moves.length ? <MoveList rows={i.moves} /> : <p className="px-5 py-8 text-center text-soft">Nothing recorded yet.</p>}</Card>
        </div>
      </Page>
      {open === 'edit' ? <ItemForm i={i} onClose={() => setOpen(null)} /> : open && <MoveForm i={i} kind={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
const MOVE_TITLE: Record<MoveKind, string> = { RECEIVED: 'Take in', ISSUED: 'Give out', RETURNED: 'Brought back', DAMAGED: 'Damaged', MISSING: 'Missing', COUNTED: 'Count' };
function MoveForm({ i, kind, onClose }: { i: Item; kind: MoveKind; onClose: () => void }) {
  const departments = useGet<{ id: string; name: string; isActive?: boolean }[]>('/school/departments', { enabled: kind === 'ISSUED' || kind === 'RETURNED' }).data ?? [], gives = kind === 'ISSUED' || kind === 'RETURNED', out = MOVE_KINDS[kind].sign < 0;
  return <FormDialog title={`${MOVE_TITLE[kind]}: ${i.name}`} onClose={onClose} done="Recorded." send={(v) => api('POST', `/inventory/items/${i.id}/moves`, { ...v, kind, departmentId: v.departmentId || null })}>{(e) => <>
    <Field label={kind === 'COUNTED' ? `How many ${i.unit} are really there?` : `How many ${i.unit}?`} name="quantity" type="number" inputMode="numeric" min={kind === 'COUNTED' ? 0 : 1} max={out ? i.quantity : undefined} required autoFocus error={e.quantity} hint={kind === 'COUNTED' ? `The list says ${i.quantity}.` : `${i.quantity} in stock now.`} />
    {gives && <div className="grid items-start gap-4 sm:grid-cols-2"><Select label="Department" name="departmentId" defaultValue=""><option value="">None</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select><Field label={kind === 'ISSUED' ? 'Who took it' : 'Who brought it'} name="person" maxLength={120} error={e.person} hint={kind === 'ISSUED' ? 'A department, a person, or both' : undefined} /></div>}
    {kind === 'RECEIVED' && <Field label="From (optional)" name="person" maxLength={120} error={e.person} hint="For goods on an order, take them in on the order." />}
    <TextArea label={kind === 'DAMAGED' || kind === 'MISSING' ? 'What happened' : 'Note (optional)'} name="note" required={kind === 'DAMAGED' || kind === 'MISSING'} maxLength={300} error={e.note} /></>}</FormDialog>;
}
const MoveList = ({ rows, names }: { rows: Move[]; names?: boolean }) => <ul className="divide-y divide-line">{rows.map((m) => (
  <li key={m.id} className="flex items-center gap-4 px-4 py-2.5 sm:px-5"><strong className={`w-14 shrink-0 text-right text-lg tabular-nums ${m.change < 0 ? 'text-ink' : 'text-brand-ink'}`}>{m.change > 0 ? `+${m.change}` : m.change < 0 ? `−${-m.change}` : '0'}</strong>
    <span className="min-w-0 flex-1"><span className="font-medium">{names && <><Link to={`/stock/items/${m.itemId}`} className="font-semibold hover:underline">{m.item}</Link>, </>}{names ? MOVE_KINDS[m.kind].label.toLowerCase() : MOVE_KINDS[m.kind].label}</span>{[m.department, m.person].filter(Boolean).length > 0 && <span> · {[m.department, m.person].filter(Boolean).join(', ')}</span>}{m.order && <> · <Link className={linkStyle} to={`/stock/orders/${m.order.id}`}>{orderName(m.order.number)}</Link></>}
      <span className="block text-sm break-words text-soft">{[m.note, m.by, showTime(m.at)].filter(Boolean).join(' · ')}</span></span>
    <span className="shrink-0 text-right text-sm text-soft">{m.left} left</span></li>))}</ul>;

function Moves() {
  const { pick, good, query } = useRange('month'), q = useGet<Move[]>(`/inventory/moves?${query}`, { enabled: good });
  return <div className="space-y-4"><div className="flex flex-wrap items-end gap-3 *:min-w-36 *:flex-1 sm:*:max-w-56">{pick}<div className="!flex-none"><ExcelButton path={`/inventory/moves?${query}&format=xlsx`} /></div></div>
    <Card flush><Loaded query={q} empty="Nothing came in or went out in this period.">{(rows) => <><MoveList rows={rows} names />{rows.length === 500 && <p className="border-t border-line px-5 py-3 text-sm text-soft">The latest 500 are shown. The Excel file has them all.</p>}</>}</Loaded></Card></div>;
}

// ---- Suppliers ----

function Suppliers() {
  const { can } = useCurrent(), q = useGet<Supplier[]>('/inventory/suppliers'), [open, setOpen] = useState<Supplier | null>(null);
  return <><Card flush><Loaded query={q} empty="No suppliers yet.">{(rows) => <ul className="divide-y divide-line">{rows.map((s) => (
    <li key={s.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-3 sm:px-5"><span className="min-w-0 flex-1 basis-52"><span className="font-semibold">{s.name}</span>{!s.isActive && <> <Badge>Not in use</Badge></>}<span className="block text-sm text-soft">{s.supplies ?? s.address ?? ''}</span></span>
      <span className="text-sm">{s.phone && <Phone n={s.phone} />}{s.email && <span className="block break-all text-soft">{s.email}</span>}</span><span className="w-20 text-sm text-soft">{plural(s.orders, 'order')}</span>{can('inventory.manage') && <button type="button" className={linkStyle} aria-label={`Change ${s.name}`} onClick={() => setOpen(s)}>Change</button>}</li>))}</ul>}</Loaded></Card>
    {open && <SupplierForm s={open} onClose={() => setOpen(null)} />}</>;
}
function SupplierForm({ s, onClose }: { s?: Supplier; onClose: () => void }) {
  return <FormDialog title={s ? `Change ${s.name}` : 'Add a supplier'} onClose={onClose} done="Saved." send={({ use, ...v }) => api(s ? 'PUT' : 'POST', s ? `/inventory/suppliers/${s.id}` : '/inventory/suppliers', { ...v, isActive: use !== 'no' })}>{(e) => <>
    <Field label="Name" name="name" required maxLength={120} defaultValue={s?.name} error={e.name} /><div className="grid items-start gap-4 sm:grid-cols-2"><Field label="Phone" name="phone" type="tel" defaultValue={s?.phone ?? ''} error={e.phone} /><Field label="Email" name="email" type="email" defaultValue={s?.email ?? ''} error={e.email} /></div>
    <Field label="Address" name="address" maxLength={200} defaultValue={s?.address ?? ''} error={e.address} /><Field label="What they supply" name="supplies" maxLength={200} defaultValue={s?.supplies ?? ''} error={e.supplies} />
    {s && <Select label="In use" name="use" defaultValue={s.isActive ? 'yes' : 'no'}><option value="yes">Yes</option><option value="no">No, keep it only for old orders</option></Select>}</>}</FormDialog>;
}

// ---- Orders ----

const ORDER = 'xl:grid-cols-[6rem_1.4fr_1.6fr_7rem_10.5rem_8rem]';
function Orders() {
  const q = useGet<Order[]>('/inventory/orders'), { pick, good, from, to, query } = useRange('quarter');
  const rows = q.data?.filter((o) => o.createdAt.slice(0, 10) >= from && o.createdAt.slice(0, 10) <= to);
  return <div className="space-y-4"><div className="flex flex-wrap items-end gap-3 *:min-w-36 *:flex-1 sm:*:max-w-56">{pick}<div className="!flex-none">{good && <ExcelButton path={`/inventory/orders/report?${query}`} />}</div></div>
    <Card flush><Loaded query={{ ...q, data: rows }} empty={q.data?.length ? 'No orders in this period.' : 'No orders yet.'}>{(rows) => <><ListHead wide cols={ORDER} names={['Order', 'Supplier', 'What', 'Asked on', 'Status', '>Total']} /><ul className="divide-y divide-line">{rows.map((o) => (
    <li key={o.id}><Link to={`/stock/orders/${o.id}`} className={`grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-0.5 px-4 py-2.5 hover:bg-page sm:px-5 ${ORDER}`}><span className="text-sm tabular-nums max-xl:hidden">{orderName(o.number)}</span><span className="font-semibold">{o.supplier.name}</span>
      <span className="min-w-0 truncate text-sm text-soft max-xl:order-3 max-xl:col-span-2">{o.lines.map((l) => l.name).join(', ')}</span><span className="text-sm max-xl:hidden">{showDate(o.createdAt)}</span>
      <span className="text-sm max-xl:order-last max-xl:col-span-2"><OrderBadge status={o.status} /><span className="ml-2 text-soft xl:hidden">{orderName(o.number)}</span></span><strong className="text-right tabular-nums">{money(o.total)}</strong></Link></li>))}</ul></>}</Loaded></Card></div>;
}

type Line = { itemId: string; quantity: string; price: string };
function OrderForm({ onClose }: { onClose: () => void }) {
  const go = useNavigate(), items = useGet<Item[]>('/inventory/items').data?.filter((i) => i.isActive), suppliers = useGet<Supplier[]>('/inventory/suppliers').data?.filter((s) => s.isActive);
  const [supplierId, setSupplier] = useState(''), [note, setNote] = useState(''), [lines, setLines] = useState<Line[]>([{ itemId: '', quantity: '', price: '' }]);
  const send = useSend(() => api<{ id: string; number: number }>('POST', '/inventory/orders', { supplierId, note, lines }), ({ id, number }) => { toast(`${orderName(number)} is sent for approval.`); void go(`/stock/orders/${id}`, { replace: true }); });
  const e = fieldErrors(send.error), set = (n: number, p: Partial<Line>) => setLines(lines.map((l, i) => (i === n ? { ...l, ...p } : l)));
  const total = lines.reduce((n, l) => n + (Number(l.quantity) || 0) * Math.round((Number(l.price.replace(/,/g, '')) || 0) * 100), 0);
  if (!items || !suppliers) return <Dialog title="Order supplies" onClose={onClose}><Skeleton rows={4} /></Dialog>;
  if (!items.length || !suppliers.length) return <Dialog title="Order supplies" onClose={onClose}><p>First <Link className={linkStyle} to={`/stock?tab=${items.length ? 'suppliers' : 'items'}&new=1`}>{items.length ? 'add a supplier' : 'add the item'}</Link>.</p></Dialog>;
  const cols = 'grid grid-cols-[1fr_1fr_2.75rem] gap-2 sm:grid-cols-[1fr_6rem_8rem_2.75rem]';
  return (
    <Dialog title="Order supplies" wide onClose={onClose}><form className="space-y-4" onSubmit={(x) => { x.preventDefault(); send.mutate(); }}>
      <Select label="Supplier" required value={supplierId} onChange={(x) => setSupplier(x.target.value)}><option value="" disabled>Choose…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
      <fieldset className="space-y-3"><legend className="mb-1.5 text-sm font-semibold">What to order</legend>
        <div aria-hidden className={`${cols} text-sm text-soft max-sm:hidden`}><span>Item</span><span>How many</span><span>Price for one, GH₵</span><span /></div>
        {lines.map((l, n) => { const i = items.find((x) => x.id === l.itemId); return <div key={n} className={`${cols} max-sm:rounded-xl max-sm:border max-sm:border-line max-sm:p-2.5`}>
          <select aria-label={`Item ${n + 1}`} required value={l.itemId} onChange={(x) => set(n, { itemId: x.target.value })} className={`${inputStyle} border-line max-sm:col-span-3`}><option value="" disabled>Choose an item…</option>{items.filter((x) => x.id === l.itemId || !lines.some((y) => y.itemId === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name} ({x.quantity} {x.unit} left)</option>)}</select>
          <input aria-label={`How many${i ? ` ${i.unit} of ${i.name}` : ''}`} required type="number" min={1} inputMode="numeric" placeholder={i?.unit ?? 'How many'} value={l.quantity} onChange={(x) => set(n, { quantity: x.target.value })} className={`${inputStyle} border-line`} />
          <input aria-label={`Price for one${i ? `, ${i.name}` : ''}`} required inputMode="decimal" placeholder="Price for one" value={l.price} onChange={(x) => set(n, { price: x.target.value })} className={`${inputStyle} border-line`} />
          <button type="button" aria-label={`Remove line ${n + 1}`} disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, k) => k !== n))} className="grid size-11 place-items-center rounded-lg hover:bg-page disabled:opacity-40"><X className="size-4" /></button></div>; })}
        <div className="flex flex-wrap items-center justify-between gap-3"><Button look="secondary" disabled={lines.length >= Math.min(60, items.length)} onClick={() => setLines([...lines, { itemId: '', quantity: '', price: '' }])}>Add another item</Button><p>Total <strong className="font-display text-xl tabular-nums">{money(total)}</strong></p></div>
        {e.lines && <p className="text-sm text-danger">{e.lines}</p>}</fieldset>
      <TextArea label="Note (optional)" maxLength={500} value={note} onChange={(x) => setNote(x.target.value)} hint="It is printed on the order." /><ErrorNote error={send.error} /><Button type="submit" busy={send.isPending}>Send for approval</Button></form></Dialog>
  );
}

export function OrderPage() {
  const { id } = useParams(), q = useGet<Order & { canAnswer: boolean; needsOther: boolean; canReceive: boolean; canCancel: boolean }>(`/inventory/orders/${id}`), o = q.data;
  const [text, setText] = useState(''), [open, setOpen] = useState<'receive' | 'cancel' | null>(null);
  const answer = useSend((approve: boolean) => api('PUT', `/inventory/orders/${id}/answer`, { approve, decision: text }), () => toast('Saved. The person who asked is told.')), e = fieldErrors(answer.error);
  const top = <Link to="/stock?tab=orders" className={`${linkStyle} inline-block`}>All orders</Link>;
  if (!o) return <div className="space-y-3">{top}{q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />}</div>;
  const no = o.status === 'DECLINED', gone = o.status === 'CANCELLED', some = o.lines.some((l) => l.received), cols = 'grid grid-cols-[1fr_1fr_1.5fr] gap-x-3 px-4 sm:grid-cols-[1fr_7rem_7rem_8rem] sm:px-5';
  return (
    <div className="space-y-5">{top}
      <Page title={`${orderName(o.number)} from ${o.supplier.name}`} intro={o.supplier.phone && <Phone n={o.supplier.phone} />} action={<div className="flex flex-wrap items-center gap-3"><OrderBadge status={o.status} /><PaperButton label="Print order" path={`/inventory/orders/${o.id}/pdf`} title={`Purchase order ${orderName(o.number)}`} file={`order-${orderName(o.number)}`} /></div>}>
        <Card><Steps steps={[{ label: 'Asked', note: `${o.askedBy}, ${showTime(o.createdAt)}`, done: true }, { label: no ? 'Declined' : o.decidedAt ? 'Approved' : 'Approval', note: o.decidedAt && `${o.decidedBy}, ${showTime(o.decidedAt)}`, done: !!o.decidedAt, bad: no },
          ...(no ? [] : [{ label: gone ? 'Cancelled' : o.status === 'RECEIVED' ? 'Received' : some ? 'Partly received' : 'Received', note: o.closedAt && `${o.closedBy}, ${showTime(o.closedAt)}`, done: gone || o.status === 'RECEIVED', bad: gone }])]} /></Card>
        <div className="grid items-start gap-4 xl:grid-cols-[1fr_22rem] xl:gap-6">
          <Card flush title="What is ordered"><div aria-hidden className={`${cols} border-b border-line bg-page/60 py-2 text-[13px] font-semibold text-soft`}><span className="max-sm:hidden">Item</span><span className="sm:text-right">Ordered</span><span className="text-right">Came</span><span className="text-right">Price</span></div>
            <ul className="divide-y divide-line">{o.lines.map((l) => <li key={l.itemId} className={`${cols} items-center py-2.5`}><span className="min-w-0 max-sm:col-span-3"><Link to={`/stock/items/${l.itemId}`} className="font-medium hover:underline">{l.name}</Link><span className="block text-sm text-soft">{money(l.price)} each</span></span><span className="tabular-nums sm:text-right">{l.quantity} <span className="text-xs text-soft sm:block">{l.unit}</span></span><span className={`text-right tabular-nums ${l.received === l.quantity ? 'text-brand-ink' : ''}`}>{l.received}</span><span className="text-right font-medium tabular-nums">{money(l.price * l.quantity)}</span></li>)}</ul>
            <p className="flex justify-between border-t border-line px-4 py-3 font-semibold sm:px-5"><span>Total</span><span className="font-display text-lg tabular-nums">{money(o.total)}</span></p></Card>
          <div className="space-y-4">
            {(o.note || o.decision) && <Card title="Notes"><div className="space-y-2">{o.note && <p className="break-words whitespace-pre-line">{o.note}</p>}{o.decision && <p className="break-words"><span className="text-soft">{gone ? 'Why cancelled' : 'Answer'}: </span>{o.decision}</p>}</div></Card>}
            {o.canAnswer && <Card title="Your answer"><div className="space-y-4"><TextArea label="Note" rows={3} maxLength={500} value={text} onChange={(x) => setText(x.target.value)} error={e.decision} hint="Needed when you decline." />{!e.decision && <ErrorNote error={answer.error} />}<div className="flex flex-wrap gap-2"><Button busy={answer.isPending && answer.variables} disabled={answer.isPending} onClick={() => answer.mutate(true)}>Approve</Button><Button look="danger" busy={answer.isPending && !answer.variables} disabled={answer.isPending} onClick={() => answer.mutate(false)}>Decline</Button></div></div></Card>}
            {o.status === 'WAITING' && !o.canAnswer && <Card><p className="text-soft">{o.needsOther ? 'You asked for this yourself, so someone else has to approve it.' : 'Waiting for the Proprietor’s approval. Do not order before that.'}</p></Card>}
            {o.canReceive && <Card title="Has it come?"><p>Count what was delivered. It is then added to the stock.</p><Button className="mt-4" onClick={() => setOpen('receive')}>Take in goods</Button></Card>}
            {o.canCancel && <Button look="danger" onClick={() => setOpen('cancel')}>{some ? 'Cancel the rest' : 'Cancel this order'}</Button>}
          </div>
        </div>
      </Page>
      {open === 'receive' && <Receive o={o} onClose={() => setOpen(null)} />}
      {open === 'cancel' && <FormDialog title={some ? 'Cancel the rest' : `Cancel ${orderName(o.number)}`} button="Cancel the order" done="Cancelled." onClose={() => setOpen(null)} send={(v) => api('POST', `/inventory/orders/${o.id}/cancel`, v)}>{(x) => <>{some && <p>What has already come stays in the stock.</p>}<TextArea label="Why" name="why" required maxLength={300} error={x.why} /></>}</FormDialog>}
    </div>
  );
}
function Receive({ o, onClose }: { o: Order; onClose: () => void }) {
  const left = o.lines.filter((l) => l.received < l.quantity);
  return <FormDialog title="Take in goods" button="Add to the stock" done="Added to the stock." onClose={onClose} send={({ note, ...v }) => api('POST', `/inventory/orders/${o.id}/receive`, { note, lines: left.map((l) => ({ itemId: l.itemId, quantity: v[l.itemId] || 0 })) })}>{(e) => <>
    <p className="text-soft">Change a number if fewer came. The order stays open for the rest.</p>
    {left.map((l) => <Field key={l.itemId} label={`${l.name}, ${l.unit}`} name={l.itemId} type="number" inputMode="numeric" min={0} max={l.quantity - l.received} defaultValue={l.quantity - l.received} hint={`${l.quantity - l.received} still to come`} />)}{e.lines && <p className="text-sm text-danger">{e.lines}</p>}
    <Field label="Note (optional)" name="note" maxLength={300} error={e.note} placeholder="Delivery note number" /></>}</FormDialog>;
}
