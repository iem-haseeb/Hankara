import { FileSpreadsheet } from 'lucide-react';
import { useState } from 'react';
import { download } from '../api';
import { toast } from '../state';
import { Button, Field, Select } from '../ui';
import { today } from './students';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const shift = (days: number) => new Date(Date.parse(today()) + days * 86_400_000).toISOString().slice(0, 10);
const RANGES = { today: 'Today', week: 'Last 7 days', month: 'This month', quarter: 'Last 90 days', own: 'Choose days' } as const;
type Range = keyof typeof RANGES;
/** The days to look at: one of the usual spans, or any two dates. */
export function useRange(first: Range) {
  const [range, setRange] = useState<Range>(first), [own, setOwn] = useState({ from: today(), to: today() });
  const days = range === 'own' ? own : { from: range === 'today' ? today() : range === 'week' ? shift(-6) : range === 'month' ? `${today().slice(0, 7)}-01` : shift(-89), to: today() };
  const good = !!days.from && !!days.to && days.from <= days.to;
  const pick = <>
    <Select label="Period" value={range} onChange={(e) => { setOwn(days); setRange(e.target.value as Range); }}>{(Object.keys(RANGES) as Range[]).map((r) => <option key={r} value={r}>{RANGES[r]}</option>)}</Select>
    {range === 'own' && <><Field label="From" type="date" max={today()} value={own.from} onChange={(e) => setOwn({ ...own, from: e.target.value })} /><Field label="To" type="date" min={own.from} max={today()} value={own.to} onChange={(e) => setOwn({ ...own, to: e.target.value })} error={good ? undefined : 'The last day must not come before the first'} /></>}
  </>;
  return { pick, good, ...days, query: `from=${days.from}&to=${days.to}`, label: RANGES[range] };
}

const excel = (path: string) => download(path).catch((e: Error) => toast(e.message, true));
export const ExcelButton = ({ path }: { path: string }) => <Button look="secondary" onClick={() => void excel(path)}><FileSpreadsheet className="size-4" aria-hidden />Excel</Button>;
