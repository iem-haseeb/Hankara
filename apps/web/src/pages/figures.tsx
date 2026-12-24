import { useState, type ReactNode } from 'react';
import { photoUrl } from '../api';
import { Avatar } from '../ui';

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');

/** Which child the page is about. Nothing to choose with one child. */
export function Kids({ list, value, onChange }: { list: { id: string; fullName: string; photoId?: string | null; className: string | null }[]; value: string; onChange: (id: string) => void }) {
  if (list.length < 2) return null;
  return <div role="group" aria-label="Child" className="-mx-4 flex gap-2.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">{list.map((k) => (
    <button key={k.id} type="button" aria-pressed={k.id === value} onClick={() => onChange(k.id)} className={cx('flex min-h-14 shrink-0 items-center gap-3 rounded-2xl border px-3 py-2 text-left', k.id === value ? 'border-brand-ink bg-surface shadow-[inset_0_0_0_1px_var(--c-brand-ink)]' : 'border-line bg-surface hover:bg-page')}>
      <Avatar name={k.fullName} photo={photoUrl({ id: k.id, photoId: k.photoId ?? null })} /><span className="pr-1"><span className="block font-semibold leading-tight">{k.fullName}</span><span className="text-sm text-soft">{k.className ?? 'No class yet'}</span></span></button>))}</div>;
}
/** Keeps the chosen child in one place, and falls back to the first. */
export function useKid<T extends { id: string }>(list: T[] | undefined, first?: string | null) {
  const [id, setId] = useState(first ?? '');
  return [list?.find((k) => k.id === id) ?? list?.[0], setId] as const;
}

/** Filters over a list. */
export function Chips<T extends string>({ options, value, onChange, label }: { options: { id: T; label: string; n?: number }[]; value: T; onChange: (id: T) => void; label: string }) {
  if (options.length < 2) return null;
  return <div role="group" aria-label={label} className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">{options.map((o) => (
    <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)} className={cx('min-h-11 min-w-11 shrink-0 rounded-full border px-4 text-sm font-semibold whitespace-nowrap lg:min-h-9', o.id === value ? 'border-brand bg-brand text-on-brand' : 'border-line bg-surface hover:bg-page')}>{o.label}{o.n !== undefined && <span className={cx('ml-1.5 tabular-nums', o.id !== value && 'text-soft')}>{o.n}</span>}</button>))}</div>;
}

/** How far something has come. The words beside it say the same. */
export function Meter({ n, of, children }: { n: number; of: number; children?: ReactNode }) {
  return <span className="block min-w-0"><span className="block text-sm tabular-nums"><strong>{n}</strong> <span className="text-soft">of {of}{children && <> {children}</>}</span></span>
    <span aria-hidden className="mt-1 block h-1.5 overflow-hidden rounded-full bg-line"><span className="block h-full rounded-full bg-mark" style={{ width: `${of ? Math.min(100, (n / of) * 100) : 0}%` }} /></span></span>;
}
/** Parts of a whole, side by side, with a small gap between them. The legend or the text beside it carries the names. */
export function Split({ parts, thick }: { parts: { n: number; className: string; label: string }[]; thick?: boolean }) {
  const list = parts.filter((p) => p.n > 0);
  return <span role="img" aria-label={list.map((p) => `${p.n} ${p.label}`).join(', ') || 'Nothing yet'} className={cx('flex w-full gap-0.5 overflow-hidden rounded-full', thick ? 'h-3' : 'h-2')}>{list.length ? list.map((p) => <span key={p.label} title={`${p.n} ${p.label}`} className={cx('block h-full min-w-1', p.className)} style={{ flexGrow: p.n, flexBasis: 0 }} />) : <span className="block h-full w-full bg-line" />}</span>;
}

/** A result between 0 and 100, with a line where the class average is. */
export function ScoreBar({ value, average }: { value: number | null; average: number | null }) {
  return <span aria-hidden className="relative block h-3 rounded-full bg-line/70">{value !== null && <span className="absolute inset-y-0 left-0 rounded-full bg-mark" style={{ width: `${value}%` }} />}
    {average !== null && <span className="absolute -inset-y-1 w-0.5 rounded bg-ink shadow-[0_0_0_2px_var(--c-surface)]" style={{ left: `calc(${average}% - 1px)` }} />}</span>;
}
/** One result over time. A tap, a click or the keyboard shows the numbers of a term; the table has them all. */
export function Trend({ points, name }: { points: { label: string; note: string; value: number | null; average: number | null }[]; name: string }) {
  const [at, setAt] = useState<number | null>(null);
  const got = points.flatMap((p) => [p.value, p.average]).filter((x) => x !== null);
  if (points.filter((p) => p.value !== null).length < 2) return null;
  const low = Math.max(0, Math.floor((Math.min(...got) - 8) / 10) * 10), high = Math.min(100, Math.ceil((Math.max(...got) + 8) / 10) * 10), W = innerWidth < 640 ? 340 : 640, H = 190, L = 28, R = 8, T = 14, B = 34;
  const x = (i: number) => L + ((W - L - R) * (i + 0.5)) / points.length, y = (v: number) => T + (H - T - B) * (1 - (v - low) / (high - low));
  const path = (k: 'value' | 'average') => points.map((p, i) => (p[k] === null ? '' : `${points.slice(0, i).some((q) => q[k] !== null) ? 'L' : 'M'}${x(i)} ${y(p[k]!)}`)).join('');
  const ticks = [low, (low + high) / 2, high], classLine = points.some((p) => p.average !== null), now = at ?? points.length - 1, shown = points[now]!;
  return <figure>
    <figcaption className="mb-1 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm"><span className="flex items-center gap-2"><span aria-hidden className="h-0.5 w-5 rounded bg-mark" />{name}</span>{classLine && <span className="flex items-center gap-2"><span aria-hidden className="w-5 border-t-2 border-dashed border-soft" />Class average</span>}
      <span className="ml-auto text-soft" aria-live="polite">{shown.label}, {shown.note}: <strong className="text-ink">{shown.value ?? '–'}%</strong>{shown.average !== null && ` · class ${shown.average}%`}</span></figcaption>
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full max-w-3xl touch-manipulation" onMouseLeave={() => setAt(null)} aria-hidden>
      {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--c-line)" /><text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="12" fill="var(--c-soft)">{t}</text></g>)}
      <line x1={x(now)} x2={x(now)} y1={T} y2={H - B} stroke="var(--c-line)" strokeWidth="2" />
      {classLine && <path d={path('average')} fill="none" stroke="var(--c-soft)" strokeWidth="2" strokeDasharray="5 5" />}
      <path d={path('value')} fill="none" stroke="var(--c-mark)" strokeWidth="2.5" strokeLinejoin="round" />
      {points.map((p, i) => p.value !== null && <circle key={i} cx={x(i)} cy={y(p.value)} r={i === now ? 6 : 4.5} fill="var(--c-mark)" stroke="var(--c-surface)" strokeWidth="2" />)}
      {points.map((p, i) => <g key={i}><text x={x(i)} y={H - 17} textAnchor="middle" fontSize="12" fill="var(--c-ink)">{p.label}</text><text x={x(i)} y={H - 3} textAnchor="middle" fontSize="11" fill="var(--c-soft)">{p.note}</text>
        <rect x={x(i) - (W - L - R) / points.length / 2} y={0} width={(W - L - R) / points.length} height={H} fill="transparent" onMouseEnter={() => setAt(i)} onClick={() => setAt(i)} /></g>)}
    </svg>
    <table className="sr-only"><caption>{name} by term</caption><thead><tr><th>Term</th><th>{name}</th><th>Class average</th></tr></thead><tbody>{points.map((p, i) => <tr key={i}><th scope="row">{p.label}, {p.note}</th><td>{p.value ?? 'none'}</td><td>{p.average ?? 'not shown'}</td></tr>)}</tbody></table>
  </figure>;
}

/** A day as a small calendar leaf. */
export function DateLeaf({ iso, empty }: { iso: string | null; empty?: ReactNode }) {
  const d = iso ? new Date(iso) : null;
  return <span aria-hidden className="grid size-13 shrink-0 place-content-center rounded-xl bg-brand-ink/8 text-center text-brand-ink">{d ? <><span className="block text-[11px] font-semibold leading-none">{d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })}</span><span className="block font-display text-xl font-bold leading-tight">{d.getUTCDate()}</span></> : empty}</span>;
}
/** Where something stands on its way. */
export function Steps({ steps }: { steps: { label: string; note?: ReactNode; done: boolean; bad?: boolean }[] }) {
  return <ol className="flex">{steps.map((s, i) => (
    <li key={i} className="relative min-w-0 flex-1 text-center text-xs sm:text-sm">
      {i > 0 && <span aria-hidden className={cx('absolute top-2 right-1/2 h-0.5 w-full', s.done ? (s.bad ? 'bg-danger' : 'bg-mark') : 'bg-line')} />}
      <span aria-hidden className={cx('relative z-[1] mx-auto block size-4.5 rounded-full border-2', s.done ? (s.bad ? 'border-danger bg-danger' : 'border-mark bg-mark') : 'border-line bg-surface')} />
      <span className={cx('mt-1.5 block px-1 leading-tight', s.done ? 'font-semibold' : 'text-soft')}>{s.label}<span className="sr-only">{s.done ? ', done' : ', not yet'}</span></span>{s.note && <span className="block px-1 text-soft">{s.note}</span>}</li>))}</ol>;
}
