import type * as React from 'react';
import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ChevronRight, CircleAlert, CircleCheck, Ellipsis, X } from 'lucide-react';
import { Link } from 'react-router';
import { ApiError } from './api';
import { useToasts, type Brand } from './state';

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');

export function Glyph({ className }: { className?: string }) {
  return (
    <svg viewBox="8 9 32 30" className={className} aria-hidden="true" fill="none">
      <path d="M20 35h-4a4 4 0 0 1-4-4V17a4 4 0 0 1 4-4h16a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4h-4" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
      <rect x="20" y="20" width="8" height="8" rx="2" fill="currentColor" />
    </svg>
  );
}

/** A school's logo if it has one, otherwise its app name beside the Hankra mark. */
export function BrandMark({ brand, size = 'normal', compact }: { brand: Brand; size?: 'normal' | 'large'; compact?: boolean }) {
  const large = size === 'large';
  if (brand.logoUrl && !compact) return <span className="inline-block rounded-xl bg-[#fff] p-2"><img src={brand.logoUrl} alt={brand.appName} className={cx('w-auto max-w-full object-contain', large ? 'max-h-16 lg:max-h-28' : 'max-h-10')} /></span>;
  return (
    <span className={cx('flex items-center gap-2.5 font-display font-bold', large ? 'text-2xl lg:flex-col lg:items-start lg:gap-5 lg:text-5xl' : 'text-xl')}>
      {brand.iconUrl ? <img src={brand.iconUrl} alt="" className={cx('rounded-lg object-cover', large ? 'size-9 lg:size-20' : 'size-8')} /> : <Glyph className={cx('shrink-0', large ? 'size-9 lg:size-20' : 'size-8')} />}
      {!compact && <span className="break-words">{brand.appName}</span>}
    </span>
  );
}

const looks = {
  primary: 'bg-brand text-on-brand hover:bg-brand-strong',
  secondary: 'border border-line bg-surface text-ink hover:bg-page',
  danger: 'border border-danger/40 bg-surface text-danger hover:bg-danger/5',
};
export function Button({ look = 'primary', busy, className, children, ...p }: ComponentProps<'button'> & { look?: keyof typeof looks; busy?: boolean }) {
  return (
    <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy}
      className={cx('inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors lg:min-h-10 disabled:opacity-55', looks[look], className)}>
      {busy ? 'Please wait…' : children}
    </button>
  );
}

/** 16 px on phones: with anything smaller, an iPhone zooms in every time a field is tapped. */
export const inputStyle = 'min-h-11 w-full min-w-0 rounded-xl border bg-surface px-3 text-base sm:text-[15px]';
export function Field({ label, hint, error, ...p }: ComponentProps<'input'> & { label: string; hint?: string; error?: string }) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">{label}</label>
      <input id={id} {...p} aria-invalid={!!error} aria-describedby={note ? `${id}-note` : undefined} className={cx(inputStyle, p.type === 'file' && 'py-2.5', error ? 'border-danger' : 'border-line')} />
      {note && <p id={`${id}-note`} className={cx('mt-1.5 text-sm', error ? 'text-danger' : 'text-soft')}>{note}</p>}
    </div>
  );
}
export function Select({ label, children, ...p }: ComponentProps<'select'> & { label: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">{label}</label>
      <select id={id} {...p} className={cx(inputStyle, 'border-line')}>{children}</select>
    </div>
  );
}
export function Checks<T extends string>({ legend, options, value, onChange, error }: { legend: string; options: { value: T; label: string; hint?: string }[]; value: T[]; onChange: (v: T[]) => void; error?: string }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-semibold">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label key={o.value} className={cx('flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm', value.includes(o.value) ? 'border-brand-ink bg-page font-medium' : 'border-line')}>
            <input type="checkbox" className="size-4 accent-brand" checked={value.includes(o.value)}
              onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))} />
            <span>{o.label}{o.hint && <span className="block text-xs font-normal text-soft">{o.hint}</span>}</span>
          </label>
        ))}
      </div>
      {error && <p className="mt-1.5 text-sm text-danger">{error}</p>}
    </fieldset>
  );
}

export function TextArea({ label, hint, error, ...p }: ComponentProps<'textarea'> & { label: string; hint?: string; error?: string }) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">{label}</label>
      <textarea id={id} rows={2} {...p} aria-invalid={!!error} aria-describedby={note ? `${id}-note` : undefined} className={cx(inputStyle, 'py-2', error ? 'border-danger' : 'border-line')} />
      {note && <p id={`${id}-note`} className={cx('mt-1.5 text-sm', error ? 'text-danger' : 'text-soft')}>{note}</p>}
    </div>
  );
}
export function Tick({ label, hint, ...p }: Omit<ComponentProps<'input'>, 'type'> & { label: string; hint?: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-line px-3 py-2 text-sm">
      <input type="checkbox" className="size-4 accent-brand" {...p} /><span>{label}{hint && <span className="block text-xs text-soft">{hint}</span>}</span>
    </label>
  );
}
/** On touch screens the space above and below a link counts as the link. */
export const linkStyle = 'relative font-semibold text-brand-ink underline underline-offset-4 max-lg:after:absolute max-lg:after:inset-x-0 max-lg:after:-inset-y-2.5';

export const fieldErrors = (e: Error | null): Record<string, string> => (e instanceof ApiError ? e.fields : {});
export function ErrorNote({ error }: { error: Error | null | undefined }) {
  if (!error) return null;
  return <p role="alert" className="rounded-xl border border-danger/30 bg-danger/5 px-3 py-2.5 text-sm text-danger">{error.message}</p>;
}
export function Notice({ children }: { children: ReactNode }) {
  return <p role="status" className="rounded-xl border border-brand-ink/20 bg-surface px-3 py-2.5 text-sm text-brand-ink">{children}</p>;
}

export function Card({ title, action, children, flush }: { title?: ReactNode; action?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-surface">
      {(title || action) && (
        <header className={cx('flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 sm:px-5', flush ? 'min-h-14 border-b border-line py-2.5' : 'pt-4 sm:pt-5')}>
          <h2 className="text-base sm:text-lg">{title}</h2>{action}
        </header>
      )}
      <div className={flush ? '' : cx('p-4 sm:p-5', !!(title || action) && 'pt-3 sm:pt-3')}>{children}</div>
    </section>
  );
}
export function Page({ title, intro, action, children }: { title: string; intro?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-5 sm:space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0"><h1 className="text-2xl break-words sm:text-[1.75rem]">{title}</h1>{intro && <p className="mt-1 max-w-3xl text-soft">{intro}</p>}</div>
        {action}
      </header>
      {children}
    </div>
  );
}

/** One part of a page that already has its own title. */
export function Section({ title, intro, action, children }: { title: string; intro?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3"><div className="min-w-0"><h2 className="text-xl">{title}</h2>{intro && <p className="mt-1 max-w-3xl text-soft">{intro}</p>}</div>{action}</header>
      {children}
    </section>
  );
}

const tones = { green: 'bg-brand-ink/10 text-brand-ink', gold: 'bg-warn/20 text-warn-ink', red: 'bg-danger/10 text-danger', plain: 'bg-ink/7 text-soft' };
export function Badge({ tone = 'plain', children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return <span className={cx('inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold', tones[tone])}>{children}</span>;
}

/** Loading, error and empty states for a list, so no screen forgets one. */
export function Loaded<T>({ query, empty, children }: { query: { data?: T[]; error: Error | null; refetch: () => unknown }; empty: string; children: (rows: T[]) => ReactNode }) {
  if (query.data) return query.data.length ? children(query.data) : <p className="px-5 py-8 text-center text-soft">{empty}</p>;
  if (query.error) return <div className="space-y-3 p-5"><ErrorNote error={query.error} /><Button look="secondary" onClick={() => query.refetch()}>Try again</Button></div>;
  return <Skeleton rows={4} />;
}

/** With `print`, printing the page prints only what is in the dialog. */
export function Dialog({ title, onClose, children, print, wide }: { title: string; onClose: () => void; children: ReactNode; print?: boolean; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; d?.showModal(); return () => d?.close(); }, []);
  return (
    <dialog ref={ref} aria-label={title} data-print={print || undefined} onCancel={(e) => { e.preventDefault(); onClose(); }} className={cx('m-auto max-h-[92dvh] overflow-auto overscroll-contain rounded-2xl bg-surface p-0 text-ink shadow-xl max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none', wide ? 'sm:w-[min(56rem,94vw)]' : 'sm:w-[min(36rem,94vw)]')}>
      <header className="sticky top-0 z-10 flex items-center gap-2 bg-surface justify-between border-b border-line px-4 py-2.5 sm:px-5 sm:py-3.5">
        <h2 className="min-w-0 text-lg break-words">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-page"><X className="size-5" /></button>
      </header>
      <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5">{children}</div>
    </dialog>
  );
}

/** Reads a submitted form into plain strings. */
export const formValues = (form: HTMLFormElement) => Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v)]));
export const showDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(iso.length === 10 ? { timeZone: 'UTC' } : {}) });
export const showTime = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return <div role="status" aria-label="Loading" className="space-y-3 p-5">{Array.from({ length: rows }, (_, i) => <div key={i} className="h-9 rounded-lg bg-line/60 motion-safe:animate-pulse" />)}</div>;
}
export function Avatar({ name, photo, large }: { name: string; photo?: string | null; large?: boolean }) {
  if (photo) return <img src={photo} alt="" loading="lazy" className={cx('shrink-0 object-cover', large ? 'size-24 rounded-2xl' : 'size-9 rounded-full')} />;
  const parts = name.split(/\s+/);
  return <span aria-hidden className={cx('grid shrink-0 place-items-center bg-brand-ink/10 font-bold text-brand-ink', large ? 'size-24 rounded-2xl text-3xl' : 'size-9 rounded-full text-xs')}>{(parts[0]?.[0] ?? '') + (parts.length > 1 ? parts.at(-1)![0] : '')}</span>;
}
export function Toaster() {
  const { list, dismiss } = useToasts();
  return (
    <div aria-live="polite" className="pointer-events-none fixed print:hidden inset-x-4 bottom-[calc(var(--tabs,0px)+1rem)] z-50 flex flex-col items-center gap-2 sm:left-auto sm:right-5 sm:items-end">
      {list.map((t) => (
        <div key={t.id} className="rise pointer-events-auto flex max-w-sm items-center gap-3 rounded-xl border border-line bg-surface py-2 pl-4 pr-2 text-sm shadow-lg">
          {t.bad ? <CircleAlert className="size-5 shrink-0 text-danger" aria-hidden /> : <CircleCheck className="size-5 shrink-0 text-brand-ink" aria-hidden />}
          <span>{t.text}</span>
          <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="grid size-11 place-items-center rounded-lg hover:bg-page"><X className="size-4" /></button>
        </div>
      ))}
    </div>
  );
}

export function Stat({ label, value, note, warn }: { label: string; value: ReactNode; note?: ReactNode; warn?: boolean }) {
  return (
    <div className="h-full rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <p className="text-sm text-soft">{label}</p>
      <p className="mt-1 font-display text-2xl font-bold sm:text-3xl">{value}</p>
      {note && <p className={cx('mt-1 text-sm', warn ? 'font-medium text-danger' : 'text-soft')}>{note}</p>}
    </div>
  );
}
/** Compares amounts. Every bar carries its name and number, so nothing depends on colour or hovering. */
export function BarList({ rows, unit, show }: { rows: { name: string; value: number; note?: string }[]; unit: string; /** Writes a value in words, such as money. */ show?: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.name} className={cx('grid items-center gap-3 text-sm', show ? 'grid-cols-[7.5rem_1fr_auto] [&>:last-child]:min-w-28 [&>:last-child]:whitespace-nowrap' : 'grid-cols-[6.5rem_1fr_2.25rem]')} title={`${r.name}: ${show ? show(r.value) : r.value} ${unit}`}>
          <span className="truncate">{r.name}{r.note && <span className="block truncate text-xs text-danger">{r.note}</span>}</span>
          <span className="block h-3"><span className="block h-full rounded-r bg-mark" style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className="text-right font-semibold tabular-nums">{show ? show(r.value) : r.value}</span>
        </li>
      ))}
    </ul>
  );
}
/** Change over days. Hover, tap or tab to a day for its number; a table holds the same data for screen readers. */
export function DayColumns({ rows, unit }: { rows: { day: string; value: number }[]; unit: string }) {
  const [at, setAt] = useState<number | null>(null);
  const max = Math.max(1, ...rows.map((r) => r.value));
  const label = (day: string) => new Date(day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const shown = at === null ? null : rows[at];
  return (
    <figure>
      <figcaption className="mb-3 h-5 text-sm text-soft" aria-hidden>{shown ? <><strong className="text-ink">{shown.value} {unit}</strong> · {label(shown.day)}</> : `Highest day: ${max} ${unit}`}</figcaption>
      <div className="flex h-36 items-end border-b border-line" onMouseLeave={() => setAt(null)} aria-hidden>
        {rows.map((r, i) => (
          <div key={r.day} onMouseEnter={() => setAt(i)} onClick={() => setAt(i)} className={cx('flex h-full flex-1 items-end justify-center rounded-t px-px', at === i && 'bg-page')}>
            <div className={cx('w-full max-w-5 rounded-t bg-mark', at !== null && at !== i && 'opacity-50')} style={{ height: r.value ? `max(4px, ${(r.value / max) * 100}%)` : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-xs text-soft" aria-hidden><span>{label(rows[0]!.day)}</span><span>Today</span></div>
      <table className="sr-only"><caption>{unit} by day</caption><tbody>{rows.map((r) => <tr key={r.day}><th scope="row">{label(r.day)}</th><td>{r.value}</td></tr>)}</tbody></table>
    </figure>
  );
}

export const deviceName = (ua: string | null) => {
  if (!ua) return 'Unknown device';
  const os = /android/i.test(ua) ? 'Android' : /iphone|ipad/i.test(ua) ? 'iPhone or iPad' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : /linux/i.test(ua) ? 'Linux' : 'Unknown device';
  const browser = /edg\//i.test(ua) ? 'Edge' : /firefox/i.test(ua) ? 'Firefox' : /chrome/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : '';
  return browser ? `${browser} on ${os}` : os;
};

/** On a phone the chosen section may sit off to the side: bring it into view without moving the page. */
const reveal = (e: HTMLElement | null) => { const box = e?.parentElement; if (e && box && (e.offsetLeft + e.offsetWidth > box.scrollLeft + box.clientWidth || e.offsetLeft < box.scrollLeft)) box.scrollLeft = e.offsetLeft - 48; };
/** Sections of a page. They scroll sideways when there are more than fit. */
export function Tabs<T extends string>({ tabs, value, onChange, label = 'Sections' }: { tabs: readonly { id: T; label: ReactNode }[]; value: T; onChange: (id: T) => void; label?: string }) {
  if (tabs.length < 2) return null;
  return (
    <div className="-mx-4 flex gap-6 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] lg:mx-0 lg:px-0 print:hidden" role="group" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} type="button" aria-pressed={value === t.id} onClick={() => onChange(t.id)}
          ref={value === t.id ? reveal : undefined}
          className={cx('min-h-11 min-w-8 shrink-0 whitespace-nowrap border-b-[3px] pt-[3px] text-[15px] font-semibold -outline-offset-2', value === t.id ? 'border-brand-ink text-brand-ink' : 'border-transparent text-soft hover:text-ink')}>{t.label}</button>
      ))}
    </div>
  );
}
/** Keeps the main action in reach on a long page. It sits above the tab bar on phones. */
export function ActionBar({ children }: { children: ReactNode }) {
  return <div className="sticky bottom-[calc(var(--tabs,0px)+0.5rem)] z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-line bg-surface p-3 shadow-lg lg:bottom-4 print:hidden">{children}</div>;
}

export type Figure = { label: string; value: ReactNode; note?: ReactNode; bad?: boolean; to?: string };
/** Key numbers side by side in one panel, so that they read as one line and not as a wall of boxes. */
export function Figures({ items }: { items: (Figure | false | undefined)[] }) {
  const list = items.filter((x): x is Figure => !!x);
  return (
    <dl className={cx('grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line', list.length === 3 ? 'lg:grid-cols-3' : list.length > 3 && 'lg:grid-cols-4')}>{list.map((f, i) => (
      <div key={f.label} className={cx('relative bg-surface px-4 py-3.5 sm:px-5 sm:py-4', f.to && 'hover:bg-page', list.length % 2 === 1 && i === list.length - 1 && 'max-lg:col-span-2')}>
        <dt className="text-sm text-soft">{f.to ? <Link to={f.to} className="after:absolute after:inset-0">{f.label}</Link> : f.label}</dt>
        <dd className={cx('mt-0.5 font-display text-xl font-bold tabular-nums sm:text-2xl', f.bad && 'text-danger')}>{f.value}</dd>
        {f.note && <dd className="mt-0.5 text-sm text-soft">{f.note}</dd>}
      </div>))}</dl>
  );
}

/** The names of the columns above a list: `>` in front puts it on the right, false leaves it empty. On a phone the rows stack, so it is left out there. `wide`: for many columns, which stack on a tablet too. */
export function ListHead({ cols, names, wide }: { cols: string; names: (string | false)[]; wide?: boolean }) {
  return <div aria-hidden className={cx('hidden gap-4 border-b border-line bg-page/60 px-5 py-2 text-[13px] font-semibold text-soft', wide ? 'xl:grid' : 'md:grid', cols)}>{names.map((n, i) => <span key={i} className={n && n.startsWith('>') ? 'text-right' : ''}>{n && n.replace('>', '')}</span>)}</div>;
}

/** One thing to do or to open: a number if there is one, what it is, and an arrow. */
export function TaskRow({ to, n, tone = 'gold', children, note }: { to: string; n?: number; tone?: keyof typeof tones; children: ReactNode; note?: ReactNode }) {
  return (
    <li><Link to={to} className="flex min-h-13 items-center gap-3 px-4 py-2.5 hover:bg-page sm:px-5">
      {n !== undefined && <span className={cx('grid h-7 min-w-9 shrink-0 place-items-center rounded-lg px-1.5 text-sm font-bold tabular-nums', tones[tone])}>{n}</span>}
      <span className="min-w-0 flex-1"><span className="font-medium">{children}</span>{note && <span className="block text-sm text-soft">{note}</span>}</span>
      <ChevronRight className="size-4 shrink-0 text-soft" aria-hidden /></Link></li>
  );
}

export type MenuItem = { label: string; icon?: ReactNode; danger?: boolean } & ({ to: string } | { onClick: () => void });
/** Things that are needed now and then, behind one button. */
export function Menu({ items, label = 'More', name }: { items: (MenuItem | false | undefined | null)[]; label?: string; /** For screen readers, when the same button is on every row. */ name?: string }) {
  const [at, setAt] = useState<{ right: number; top?: number; bottom?: number } | null>(null), box = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const list = items.filter((x): x is MenuItem => !!x);
  useEffect(() => {
    if (!at) return;
    (box.current?.querySelector('a, button') as HTMLElement | null)?.focus({ preventScroll: true });
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setAt(null); }, close = () => setAt(null);
    document.addEventListener('pointerdown', away); document.addEventListener('scroll', away, true); addEventListener('resize', close);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('scroll', away, true); removeEventListener('resize', close); };
  }, [at]);
  if (!list.length) return null;
  const toggle = () => { if (at) return setAt(null); const r = button.current!.getBoundingClientRect(), right = Math.max(8, Math.min(document.documentElement.clientWidth - r.right, document.documentElement.clientWidth - 232)); setAt(r.bottom + list.length * 44 + 80 > innerHeight ? { right, bottom: innerHeight - r.top + 6 } : { right, top: r.bottom + 6 }); };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); setAt(null); button.current?.focus(); }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault(); const all = [...box.current!.querySelectorAll<HTMLElement>('a, button')], i = all.indexOf(document.activeElement as HTMLElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };
  const row = (danger?: boolean) => cx('flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-medium hover:bg-page', danger && 'text-danger');
  return <>
    <button ref={button} type="button" aria-haspopup="menu" aria-expanded={!!at} aria-label={name} onClick={toggle} className={cx('inline-flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold hover:bg-page lg:min-h-10', label ? 'border border-line bg-surface px-4' : 'w-10')}>{label}<Ellipsis className="size-4" aria-hidden /></button>
    {at && <div ref={box} role="menu" onKeyDown={keys} style={at} className="rise fixed z-40 w-56 rounded-xl border border-line bg-surface p-1 text-ink shadow-lg">{list.map((m) => 'to' in m
      ? <Link key={m.label} role="menuitem" to={m.to} onClick={() => setAt(null)} className={row(m.danger)}>{m.icon}{m.label}</Link>
      : <button key={m.label} type="button" role="menuitem" onClick={() => { setAt(null); m.onClick(); }} className={row(m.danger)}>{m.icon}{m.label}</button>)}</div>}
  </>;
}
