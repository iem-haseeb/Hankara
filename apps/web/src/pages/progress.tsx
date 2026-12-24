import type { Band, Transcript } from '@hankra/shared';
import { ChevronDown, FileText, TrendingDown, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useCurrent, useGet } from '../api';
import { Badge, Card, ErrorNote, Figures, linkStyle, Page, showDate, Skeleton } from '../ui';
import { Kids, ScoreBar, Trend, useKid } from './figures';
import { PaperButton } from './paper';
import { Facts } from './parts';

type Report = { total: number | null; classScore: number | null; examScore: number | null; grade: string | null; remark: string | null; comment: string | null; classAverage: number | null };
type Subject = { name: string; now: boolean; teacher: string | null; reports: (Report | null)[]; work: { average: number | null; pieces: number; latest: { id: string; title: string; mark: number; maxMark: number; on: string; feedback: string | null }[] } };
type Progress = { id: string; fullName: string; photoId: string | null; className: string | null; bands: Band[]; terms: { id: string; cardId: string; name: string; year: string; className: string; average: number | null; classAverage: number | null }[]; subjects: Subject[] };

const round = (n: number) => Math.round(n * 10) / 10;
function Change({ now, before }: { now: number | null; before: number | null | undefined }) {
  if (now === null || before === null || before === undefined) return null;
  const d = round(now - before);
  if (Math.abs(d) < 1) return <span className="text-sm text-soft">Same as before</span>;
  return <span className="inline-flex items-center gap-1 text-sm">{d > 0 ? <TrendingUp className="size-4 text-brand-ink" aria-hidden /> : <TrendingDown className="size-4 text-danger" aria-hidden />}{d > 0 ? 'up' : 'down'} {Math.abs(d)}</span>;
}

export function FamilyProgress({ first }: { first?: string | null }) {
  const q = useGet<Progress[]>('/results/progress');
  const [kid, choose] = useKid(q.data, first);
  if (!q.data) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />;
  if (!kid) return <Card><p className="text-soft">No children are linked to your account yet. Ask the school office.</p></Card>;
  return <><Kids list={q.data} value={kid.id} onChange={choose} /><ProgressView key={kid.id} p={kid} /></>;
}
export function StudentProgress({ id }: { id: string }) {
  const q = useGet<Progress>(`/results/students/${id}/progress`);
  return q.data ? <ProgressView p={q.data} /> : q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />;
}

function ProgressView({ p }: { p: Progress }) {
  const { me } = useCurrent();
  const last = p.terms.at(-1), before = p.terms.at(-2), first = me.studentId ? 'You' : p.fullName.split(' ')[0]!;
  const scored = p.subjects.flatMap((s) => { const r = last && s.reports.at(-1); return r && r.total !== null ? [{ name: s.name, total: r.total }] : []; }).sort((a, b) => b.total - a.total);
  const pieces = p.subjects.reduce((n, s) => n + s.work.pieces, 0), marks = p.subjects.filter((s) => s.work.average !== null), work = marks.length ? Math.round(marks.reduce((n, s) => n + s.work.average!, 0) / marks.length) : null;
  if (!last && !pieces) return <Card title={p.fullName}><p className="text-soft">Nothing to show yet. Progress appears with the first marked homework, and grows with every report card.</p></Card>;
  const shown = [...p.subjects].sort((a, b) => Number(b.now) - Number(a.now) || a.name.localeCompare(b.name));
  return <>
    <Figures items={[
      { label: last ? `Average, ${last.name}` : 'Average', value: last?.average == null ? '–' : `${last.average}%`, note: last ? (last.average !== null && before?.average != null ? `${before.average}% the term before` : last.year) : 'With the first report card' },
      last?.classAverage != null && { label: 'Class average', value: `${last.classAverage}%`, note: `${last.className}, ${last.name}` },
      scored.length > 1 && { label: 'Strongest subject', value: scored[0]!.name, note: `${scored[0]!.total}%` },
      scored.length > 1 && { label: 'Needs most practice', value: scored.at(-1)!.name, note: `${scored.at(-1)!.total}%` },
      (scored.length < 2 || last?.classAverage == null) && { label: 'Homework and quizzes', value: work === null ? '–' : `${work}%`, note: `${pieces} marked this year` },
    ]} />
    {p.terms.filter((t) => t.average !== null).length > 1 && <Card title="Average over time"><Trend name={first} points={p.terms.map((t) => ({ label: t.name, note: t.year, value: t.average, average: t.classAverage }))} /></Card>}
    <Card flush title="Each subject" action={<span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-soft"><span className="flex items-center gap-2"><span aria-hidden className="h-2 w-5 rounded-full bg-mark" />{first}</span>{p.subjects.some((s) => s.reports.some((r) => r?.classAverage != null)) && <span className="flex items-center gap-2"><span aria-hidden className="h-4 w-0.5 rounded bg-ink" />Class average</span>}</span>}>
      <ul className="divide-y divide-line">{shown.map((s) => <SubjectRow key={s.name} s={s} p={p} />)}</ul>
    </Card>
    {p.terms.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 sm:px-5"><p className="min-w-0 flex-1 basis-56"><strong>Transcript</strong><span className="block text-sm text-soft">Every approved result, year by year, on one paper. For a new school or a scholarship.</span></p><Link to={`/results/students/${p.id}/transcript`} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line px-4 text-sm font-semibold hover:bg-page lg:min-h-10"><FileText className="size-4" aria-hidden />Open the transcript</Link></div>}
  </>;
}

function SubjectRow({ s, p }: { s: Subject; p: Progress }) {
  const [open, setOpen] = useState(false);
  // The latest report with this subject on it. A new class may have subjects that no report shows yet.
  const at = s.reports.findLastIndex((r) => r !== null), r = at < 0 ? null : s.reports[at]!, t = at < 0 ? null : p.terms[at]!;
  const earlier = at > 0 ? s.reports.slice(0, at).findLast((x) => x?.total != null)?.total : null;
  const value = r ? r.total : s.work.average;
  return <li>
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="grid w-full grid-cols-[1fr_auto_1.25rem] items-center gap-x-4 gap-y-2 px-4 py-3.5 text-left hover:bg-page sm:px-5 lg:grid-cols-[13rem_minmax(0,1fr)_9rem_9rem_1.25rem]">
      <span className="min-w-0"><span className="block font-semibold">{s.name}</span><span className="block text-sm text-soft">{s.now ? (s.teacher ?? 'No teacher yet') : 'In an earlier class'}</span></span>
      <span className="max-lg:order-last max-lg:col-span-3">{value !== null ? <ScoreBar value={value} average={r?.classAverage ?? null} /> : <span className="text-sm text-soft">{r?.remark ?? 'No marks yet'}</span>}</span>
      <span className="text-right lg:text-left"><strong className="font-display text-xl tabular-nums">{value !== null ? `${value}%` : ''}</strong>{r?.grade && <span className="ml-2 inline-block"><Badge>{r.grade}</Badge></span>}<span className="block text-xs text-soft">{r ? `${t!.name}, ${t!.year}` : value !== null ? 'homework only' : ''}</span></span>
      <span className="max-lg:hidden"><Change now={r?.total ?? null} before={earlier} />{r?.classAverage != null && <span className="block text-sm text-soft">class {r.classAverage}%</span>}</span>
      <ChevronDown className={`size-5 text-soft ${open ? 'rotate-180' : ''}`} aria-hidden />
    </button>
    {open && <div className="grid gap-x-8 gap-y-5 border-t border-line bg-page/50 px-4 py-4 sm:px-5 lg:grid-cols-2">
      <div className="min-w-0"><h3 className="mb-2 font-sans text-sm font-semibold tracking-normal">Report cards</h3>{at < 0 ? <p className="text-sm text-soft">Not on a report card yet.</p> : <ul className="space-y-2.5">{p.terms.map((x, i) => ({ x, r: s.reports[i] })).filter((y) => y.r).reverse().map(({ x, r }) => (
        <li key={x.id} className="text-sm"><span className="flex flex-wrap items-baseline justify-between gap-x-4"><Link to={`/results/cards/${x.cardId}`} className={linkStyle}>{x.name}, {x.year}</Link><span><strong className="tabular-nums">{r!.total !== null ? `${r!.total}%` : r!.remark}</strong>{r!.grade && ` ${r!.grade}`}{r!.classAverage !== null && <span className="text-soft"> · class {r!.classAverage}%</span>}</span></span>
          {r!.total !== null && (r!.classScore !== null || r!.examScore !== null) && <span className="block text-soft">{[r!.classScore !== null && `Class work ${r!.classScore}`, r!.examScore !== null && `Exam ${r!.examScore}`].filter(Boolean).join(' · ')}</span>}{r!.comment && <span className="block">“{r!.comment}”</span>}</li>))}</ul>}</div>
      <div className="min-w-0"><h3 className="mb-2 font-sans text-sm font-semibold tracking-normal">Homework and quizzes this year{s.work.average !== null && `, ${s.work.average}% on average`}</h3>{s.work.latest.length ? <ul className="space-y-2.5">{s.work.latest.map((w) => (
        <li key={w.id} className="text-sm"><span className="flex items-baseline justify-between gap-x-4"><Link to={`/learning/items/${w.id}`} className={`${linkStyle} min-w-0`}>{w.title}</Link><strong className="shrink-0 tabular-nums">{w.mark} out of {w.maxMark}</strong></span><span className="block text-soft">{showDate(w.on)}</span>{w.feedback && <span className="block">“{w.feedback}”</span>}</li>))}</ul> : <p className="text-sm text-soft">Nothing has been marked yet.</p>}</div>
    </div>}
  </li>;
}

/** The official record. What stands here is what goes on paper. */
export function TranscriptPage() {
  const { id } = useParams();
  const { me } = useCurrent();
  const q = useGet<Transcript>(`/results/students/${id}/transcript`), t = q.data;
  if (!t) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={8} />;
  const s = t.student;
  return (
    <div className="space-y-5">
      <Link to={me.studentId ? '/results' : `/students/${s.id}?tab=progress`} className={`${linkStyle} inline-block`}>Back to {me.studentId ? 'my results' : s.fullName}</Link>
      <Page title="Transcript of results" intro={`${s.fullName}, ${s.admissionNo}`} action={t.years.length > 0 && <PaperButton path={`/results/students/${s.id}/transcript/pdf`} title={`Transcript of ${s.fullName}`} file={`transcript-${s.admissionNo.replace(/[^\w-]+/g, '-')}`} />}>
        <Card><Facts rows={([['Date of birth', s.dateOfBirth && showDate(s.dateOfBirth)], ['Admitted', s.admittedOn && showDate(s.admittedOn)], s.leftOn ? ['Left', showDate(s.leftOn)] : ['Class now', s.className], ['Average of all terms', t.average !== null && `${t.average}%`]] as [string, React.ReactNode][]).filter(([, v]) => v)} /></Card>
        {!t.years.length && <Card><p className="text-soft">No report card has been approved yet, so the transcript is still empty.</p></Card>}
        {t.years.map((y) => <Card key={y.name} flush title={<>{y.name} <span className="ml-1 font-sans text-sm font-normal text-soft">{y.className}</span></>}>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={y.name}><table className="w-full border-collapse text-sm"><thead><tr className="border-b border-line bg-page/60 text-soft"><th scope="col" className="sticky left-0 min-w-32 bg-surface px-4 py-2 text-left sm:px-5">Subject</th>{y.terms.map((x) => <th key={x.cardId} scope="col" className="min-w-20 px-3 py-2 text-right"><Link to={`/results/cards/${x.cardId}`} className="hover:underline">{x.name}</Link></th>)}<th scope="col" className="px-4 py-2 text-right sm:px-5">Year</th></tr></thead>
            <tbody>{y.subjects.map((x) => <tr key={x.subject} className="border-b border-line"><th scope="row" className="sticky left-0 bg-surface px-4 py-2.5 text-left font-medium sm:px-5">{x.subject}</th>{x.results.map((r, i) => <td key={i} className="px-3 text-right tabular-nums">{!r ? <span className="text-soft">–</span> : r.total === null ? r.remark : <>{r.total}{r.grade && <span className="ml-1.5 inline-block min-w-5 text-soft">{r.grade}</span>}</>}</td>)}<td className="px-4 text-right font-semibold tabular-nums sm:px-5">{x.average ?? ''}</td></tr>)}</tbody>
            <tfoot><tr className="font-semibold"><th scope="row" className="sticky left-0 bg-surface px-4 py-2.5 text-left sm:px-5">Average</th>{y.terms.map((x) => <td key={x.cardId} className="px-3 text-right tabular-nums">{x.average ?? '–'}</td>)}<td className="px-4 text-right tabular-nums sm:px-5">{y.average ?? '–'}</td></tr>
              <tr className="text-soft"><th scope="row" className="sticky left-0 bg-surface px-4 py-2.5 text-left font-normal sm:px-5">Days at school</th>{y.terms.map((x) => <td key={x.cardId} className="px-3 text-right whitespace-nowrap tabular-nums">{x.attendance.marked ? `${x.attendance.here} of ${x.attendance.marked}` : '–'}</td>)}<td /></tr></tfoot></table></div></Card>)}
        {t.years.length > 0 && <p className="text-sm text-soft">Totals are out of 100, from report cards the school has approved. A printed transcript becomes official with the school’s stamp and signature.</p>}
      </Page>
    </div>
  );
}
