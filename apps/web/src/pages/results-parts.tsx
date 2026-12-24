import { Link } from 'react-router';
import { api, useGet, type Year } from '../api';
import { Badge, Select, showDate, TextArea } from '../ui';
import { FormDialog } from './parts';

export type Stage = 'OPEN' | 'SENT' | 'PUBLISHED';
export const StageBadge = ({ stage }: { stage: Stage }) => (stage === 'PUBLISHED' ? <Badge tone="green">Published</Badge> : stage === 'SENT' ? <Badge tone="gold">Waiting for approval</Badge> : <Badge>Being written</Badge>);
export type CardBrief = { id: string; studentId: string; fullName: string; className: string; term: string; year: string; average: number | null; issuedAt: string; isNew: boolean };
export type TermRef = { id: string; name: string; year: string };

export function TermPicker({ value, onChange }: { value?: string; onChange: (id: string) => void }) {
  const years = useGet<Year[]>('/school/years');
  const started = (years.data ?? []).map((y) => ({ ...y, terms: y.terms.filter((t) => t.isCurrent || t.startsOn <= new Date().toISOString().slice(0, 10)) })).filter((y) => y.terms.length);
  if (!started.length) return null;
  return <Select label="Term" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>{started.map((y) => <optgroup key={y.id} label={y.name}>{y.terms.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isCurrent ? ' (now)' : ''}</option>)}</optgroup>)}</Select>;
}

export function CardList({ rows, names }: { rows: CardBrief[]; names?: boolean }) {
  return <ul className="grid gap-3 sm:grid-cols-[repeat(auto-fill,minmax(17rem,1fr))]">{rows.map((c) => (
    <li key={c.id}><Link to={`/results/cards/${c.id}`} className="flex h-full items-center gap-4 rounded-2xl border border-line bg-surface p-4 hover:bg-page">
      <span className="min-w-0 flex-1">{names && <span className="block font-semibold">{c.fullName}</span>}<span className={names ? 'text-soft' : 'block font-semibold'}>{c.term}, {c.year}</span>{names && c.isNew && <> <Badge tone="gold">New</Badge></>}<span className="block text-sm text-soft">{c.className} · {showDate(c.issuedAt)}</span></span>
      {c.average !== null && <span className="text-right"><span className="block font-display text-2xl font-bold">{c.average}%</span><span className="text-xs text-soft">average</span></span>}
    </Link></li>
  ))}</ul>;
}

export function SendBack({ title, path, termId, done, warn, onClose }: { title: string; path: string; termId: string; done: string; warn?: string; onClose: () => void }) {
  return <FormDialog title={title} onClose={onClose} done={done} button="Confirm" send={(v) => api('POST', path, { termId, note: v.note })}>{(e) => <>{warn && <p>{warn}</p>}<TextArea label="What needs another look?" name="note" required maxLength={300} error={e.note} hint="The teacher sees this." /></>}</FormDialog>;
}
