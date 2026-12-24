import { type Curriculum, bandOf, totalScore, type GradeType, type Grading } from '@hankra/shared';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, photoUrl, useCurrent, useGet, useSend } from '../api';
import { toast } from '../state';
import { ActionBar, Avatar, Badge, Button, Card, ErrorNote, Figures, inputStyle, linkStyle, ListHead, Loaded, Notice, Page, showDate, Skeleton, Tabs } from '../ui';
import { Meter } from './figures';
import { FamilyProgress } from './progress';
import { CommentBank, GradingSettings } from './grading';
import { CardList, SendBack, StageBadge, TermPicker, type CardBrief, type Stage, type TermRef } from './results-parts';

type CourseRow = { id: string; subject: string; teacher: string | null; mine: boolean; entered: number; handedIn: boolean; sentBack: string | null };
type ClassRow = { id: string; name: string; students: number; written: number; stage: Stage; returned: string | null; looksAfter: boolean; mine: boolean; issued: { cards: number; opened: number } | null; courses: CourseRow[] };
type Overview = { term: TermRef | null; classes: ClassRow[] };

export function ReportsPage() {
  const { can } = useCurrent();
  const [params, setParams] = useSearchParams();
  const staff = can('results.record', 'results.approve'), family = can('students.view.children', 'students.view.self');
  const tabs = [...(staff ? [{ id: 'reports', label: 'Marks and reports' }] : []), ...(family ? [{ id: 'progress', label: staff ? 'My children' : 'Progress' }, { id: 'cards', label: 'Report cards' }] : []), ...(can('results.approve') ? [{ id: 'grading', label: 'Grading' }, { id: 'comments', label: 'Comments bank' }] : [])];
  const tab = tabs.find((t) => t.id === (params.get('child') && family ? 'progress' : params.get('show')))?.id ?? tabs[0]?.id;
  return (
    <Page title="Results" intro={staff ? undefined : 'How each subject is going, and every report card.'}>
      <Tabs tabs={tabs} value={tab ?? ''} onChange={(show) => setParams({ show })} />
      {tab === 'reports' && <Classes termId={params.get('term') ?? undefined} onTerm={(term) => setParams({ term })} />}
      {tab === 'progress' && <FamilyProgress first={params.get('child')} />}
      {tab === 'cards' && <Cards />}
      {tab === 'grading' && <GradingSettings />}
      {tab === 'comments' && <CommentBank />}
    </Page>
  );
}

function Cards() {
  const q = useGet<CardBrief[]>('/results/cards');
  return <Loaded query={q} empty="No report cards yet. You get a notice as soon as one is ready.">{(rows) => [...new Set(rows.map((r) => r.year))].map((y) => <section key={y} className="space-y-3"><h2 className="text-lg">{y}</h2><CardList rows={rows.filter((r) => r.year === y)} names /></section>)}</Loaded>;
}

const Handed = ({ k, students }: { k: CourseRow; students: number }) => (k.handedIn ? <Badge tone="green"><Check className="mr-1 inline size-3.5" aria-hidden />Handed in</Badge> : k.sentBack ? <Badge tone="gold">Look again</Badge> : k.entered >= students && students > 0 ? <Badge tone="gold">Ready to hand in</Badge> : <Badge>{k.entered ? 'Started' : 'No marks yet'}</Badge>);
const CLASS_COLS = 'xl:grid-cols-[minmax(0,1fr)_10rem_10rem_11rem_8.5rem_2.75rem]', SUBJECT_COLS = 'md:grid-cols-[minmax(0,1fr)_10rem_10rem_1rem]';
const ORDER: Stage[] = ['SENT', 'OPEN', 'PUBLISHED'];
function Classes({ termId, onTerm }: { termId?: string; onTerm: (id: string) => void }) {
  const { can } = useCurrent();
  const q = useGet<Overview>(`/results${termId ? `?termId=${termId}` : ''}`);
  const [open, setOpen] = useState<string[]>([]);
  const d = q.data;
  if (!d) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />;
  if (!d.term) return <Card><p className="text-soft">Add a school term first, under Settings.</p></Card>;
  const at = `?term=${d.term.id}`, boss = can('results.approve'), inStage = (s: Stage) => d.classes.filter((c) => c.stage === s).length;
  const all = d.classes.flatMap((c) => c.courses.map((k) => ({ ...k, c }))), mine = all.filter((k) => k.mine || (k.c.mine && !k.teacher)), todo = mine.filter((k) => !k.handedIn).length;
  const reports = d.classes.filter((c) => c.looksAfter).sort((a, b) => (boss ? ORDER.indexOf(a.stage) - ORDER.indexOf(b.stage) : 0));
  const issued = d.classes.reduce((n, c) => ({ cards: n.cards + (c.issued?.cards ?? 0), opened: n.opened + (c.issued?.opened ?? 0) }), { cards: 0, opened: 0 });
  return <>
    <div className="w-full sm:w-64"><TermPicker value={d.term.id} onChange={onTerm} /></div>
    <Figures items={boss ? [
      { label: 'Waiting for approval', value: inStage('SENT'), note: 'classes', bad: false }, { label: 'Being written', value: inStage('OPEN'), note: 'classes' },
      { label: 'Published', value: `${inStage('PUBLISHED')} of ${d.classes.length}`, note: 'classes' }, { label: 'Opened by families', value: issued.cards ? `${issued.opened} of ${issued.cards}` : '–', note: 'report cards' },
    ] : [
      { label: 'Subjects to hand in', value: todo, note: `of ${mine.length} you teach` }, { label: 'Marks entered', value: mine.reduce((n, k) => n + k.entered, 0), note: `of ${mine.reduce((n, k) => n + k.c.students, 0)}` },
      ...(reports.length ? [{ label: 'Remarks written', value: reports.reduce((n, c) => n + c.written, 0), note: `of ${reports.reduce((n, c) => n + c.students, 0)} in your class` }, { label: 'Opened by families', value: issued.cards ? `${issued.opened} of ${issued.cards}` : '–', note: 'report cards' }] : []),
    ]} />
    {!d.classes.length && <Card><p className="text-soft">You do not teach a subject yet. Ask the school office.</p></Card>}
    {mine.length > 0 && <Card flush title="My subjects"><ListHead cols={SUBJECT_COLS} names={['Subject', 'Marks entered', 'Where it stands', false]} /><ul className="divide-y divide-line">{mine.map((k) => (
      <li key={k.id}><Link to={`/results/courses/${k.id}${at}`} className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 hover:bg-page sm:px-5 md:grid md:gap-4 ${SUBJECT_COLS}`}>
        <span className="min-w-0 flex-1 basis-40"><span className="font-semibold">{k.subject}</span> <span className="text-soft">{k.c.name}</span>{k.sentBack && !k.handedIn && <span className="block text-sm text-warn-ink">Sent back: {k.sentBack}</span>}</span>
        <span className="w-32 md:w-auto"><Meter n={Math.min(k.entered, k.c.students)} of={k.c.students} /></span><span><Handed k={k} students={k.c.students} /></span><ChevronRight className="size-4 text-soft max-md:hidden" aria-hidden /></Link></li>))}</ul></Card>}
    {reports.length > 0 && <Card flush title={boss ? 'Class reports' : 'My class report'}><ListHead wide cols={CLASS_COLS} names={['Class', 'Subjects handed in', 'Remarks written', 'Where it stands', 'Opened', false]} /><ul className="divide-y divide-line">{reports.map((c) => {
      const done = c.courses.filter((k) => k.handedIn).length, shown = open.includes(c.id);
      return <li key={c.id}>
        <div className={`relative grid grid-cols-2 items-center gap-x-6 gap-y-3 px-4 py-3 hover:bg-page sm:px-5 xl:gap-4 ${CLASS_COLS}`}>
          <span className="min-w-0 max-xl:col-span-2 max-xl:pr-12"><Link to={`/results/classes/${c.id}${at}`} className="font-semibold after:absolute after:inset-0">{c.name}</Link> <span className="text-sm text-soft">{c.students} students</span>{c.returned && c.stage === 'OPEN' && <span className="block text-sm text-warn-ink">Sent back: {c.returned}</span>}</span>
          <Meter n={done} of={c.courses.length}><span className="xl:hidden">subjects</span></Meter><Meter n={c.written} of={c.students}><span className="xl:hidden">remarks</span></Meter>
          <span><StageBadge stage={c.stage} /></span><span className="text-sm">{c.issued ? <>{c.issued.opened} of {c.issued.cards}<span className="text-soft xl:hidden"> opened</span></> : <span className="text-soft max-xl:hidden">–</span>}</span>
          <button type="button" aria-expanded={shown} aria-label={`Subjects of ${c.name}`} onClick={() => setOpen(shown ? open.filter((x) => x !== c.id) : [...open, c.id])} className="relative z-[1] grid size-11 place-items-center rounded-lg hover:bg-line/50 max-xl:absolute max-xl:top-1.5 max-xl:right-2"><ChevronDown className={`size-5 text-soft ${shown ? 'rotate-180' : ''}`} aria-hidden /></button></div>
        {shown && <ul className="grid gap-px border-t border-line bg-line sm:grid-cols-2 xl:grid-cols-3">{c.courses.map((k) => <li key={k.id} className="bg-surface"><Link to={`/results/courses/${k.id}${at}`} className="flex h-full min-h-13 items-center gap-3 px-4 py-2 hover:bg-page sm:px-5"><span className="min-w-0 flex-1"><span className="font-medium">{k.subject}</span><span className="block text-sm text-soft">{k.teacher ?? 'No teacher'}</span></span><Handed k={k} students={c.students} /></Link></li>)}{c.courses.length % 2 === 1 && <li className="bg-surface max-sm:hidden xl:hidden" />}</ul>}
      </li>;
    })}</ul></Card>}
  </>;
}

// ---- One subject ----

type Row = { classScore: string; examScore: string; rating: string; comment: string };
type Sheet = {
  id: string; term: TermRef; classId: string; className: string; subject: string; gradeType: GradeType; teacher: string | null; grading: Grading; curriculum: Curriculum | null; handedInAt: string | null; handedInBy: string | null; sentBack: string | null; stage: Stage; canEnter: boolean; canReopen: boolean;
  students: { id: string; fullName: string; photoId: string | null; classScore: number | null; examScore: number | null; rating: string | null; comment: string | null; fromWork: number | null; pieces: number }[];
};
const fromServer = (s: Sheet['students'][number]): Row => ({ classScore: s.classScore?.toString() ?? '', examScore: s.examScore?.toString() ?? '', rating: s.rating ?? '', comment: s.comment ?? '' });
const num = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')));
const wrong = (v: string) => { const n = num(v); return n !== null && !(n >= 0 && n <= 100); };

export function SheetPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const q = useGet<Sheet>(`/results/courses/${id}${params.get('term') ? `?termId=${params.get('term')}` : ''}`);
  if (!q.data) return <Page title="Marks">{q.error ? <ErrorNote error={q.error} /> : <Card flush><Skeleton rows={8} /></Card>}</Page>;
  return <Marks key={q.data.term.id} d={q.data} onTerm={(term) => setParams({ term })} />;
}

function Marks({ d, onTerm }: { d: Sheet; onTerm: (id: string) => void }) {
  const [edits, setEdits] = useState<Record<string, Row>>({});
  const [reopen, setReopen] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const scored = d.gradeType === 'SCORE', w = d.grading.classWeight;
  const rows = useMemo(() => d.students.map((s) => ({ s, v: edits[s.id] ?? fromServer(s) })), [d.students, edits]);
  const dirty = rows.filter(({ s, v }) => JSON.stringify(v) !== JSON.stringify(fromServer(s)));
  const bad = rows.some(({ v }) => wrong(v.classScore) || wrong(v.examScore));
  const total = (v: Row) => (scored && !wrong(v.classScore) && !wrong(v.examScore) ? totalScore({ classScore: num(v.classScore), examScore: num(v.examScore) }, w) : null);
  const complete = rows.filter(({ v }) => (scored ? total(v) !== null : v.rating)).length;
  const set = (id: string, patch: Partial<Row>) => setEdits((e) => ({ ...e, [id]: { ...(e[id] ?? fromServer(d.students.find((s) => s.id === id)!)), ...patch } }));
  const put = () => api('PUT', `/results/courses/${d.id}`, { termId: d.term.id, rows: dirty.map(({ s, v }) => ({ studentId: s.id, classScore: num(v.classScore), examScore: num(v.examScore), rating: v.rating || null, comment: v.comment })) });
  const save = useSend(put, () => toast('Marks saved.'));
  const handIn = useSend(async () => { if (dirty.length) await put(); await api('POST', `/results/courses/${d.id}/hand-in`, { termId: d.term.id }); }, () => toast(`${d.subject} handed in.`));
  const count = dirty.length;
  // What was typed stays on screen until the server's copy matches it.
  useEffect(() => { setEdits((e) => { const keep = Object.entries(e).filter(([id, v]) => { const s = d.students.find((x) => x.id === id); return s && JSON.stringify(v) !== JSON.stringify(fromServer(s)); }); return keep.length === Object.keys(e).length ? e : Object.fromEntries(keep); }); }, [d.students]);
  useEffect(() => { if (!count) return; const warn = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener('beforeunload', warn); return () => removeEventListener('beforeunload', warn); }, [count]);
  /** Enter goes down the column, as in a spreadsheet. */
  const down = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const all = [...form.current!.querySelectorAll<HTMLInputElement>(`input[data-col="${e.currentTarget.dataset.col}"]`)];
    const next = all[all.indexOf(e.currentTarget) + (e.shiftKey ? -1 : 1)];
    next?.focus(); next?.select();
  };
  const scoreInput = (s: Sheet['students'][number], v: Row, k: 'classScore' | 'examScore', label: string) => (
    <input data-col={k} inputMode="decimal" autoComplete="off" aria-label={`${label}, ${s.fullName}`} aria-invalid={wrong(v[k])} value={v[k]} onChange={(e) => set(s.id, { [k]: e.target.value })} onKeyDown={down} className={`${inputStyle} text-center tabular-nums ${wrong(v[k]) ? 'border-danger bg-danger/5' : 'border-line'}`} />
  );
  const usesWork = scored && w > 0 && d.canEnter && d.students.some((s) => s.fromWork !== null);
  const cols = scored ? (w === 0 || w === 100 ? 'md:grid-cols-[1fr_6rem_5.5rem] xl:grid-cols-[minmax(10rem,1fr)_6rem_5.5rem_minmax(10rem,1.3fr)]' : 'md:grid-cols-[1fr_6rem_6rem_5.5rem] xl:grid-cols-[minmax(10rem,1fr)_6rem_6rem_5.5rem_minmax(10rem,1.3fr)]') : 'md:grid-cols-[1fr_12rem] xl:grid-cols-[minmax(10rem,1fr)_12rem_minmax(10rem,1.3fr)]';

  return (
    <Page title={`${d.subject}, ${d.className}`} intro={d.teacher ? `Teacher: ${d.teacher}` : undefined} action={<div className="w-full sm:w-52"><TermPicker value={d.term.id} onChange={onTerm} /></div>}>
      {d.sentBack && !d.handedInAt && <Notice><strong>Sent back:</strong> {d.sentBack}</Notice>}
      {d.stage === 'PUBLISHED' ? <Notice>These reports are published. The marks can no longer change.</Notice> : d.handedInAt ? <Notice>Handed in by {d.handedInBy} on {showDate(d.handedInAt)}.</Notice> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-soft">{scored ? (w === 0 ? 'The exam counts for everything.' : w === 100 ? 'Class work counts for everything.' : `Both marks are out of 100. Class work counts ${w}% and the exam ${100 - w}%.`) : 'This subject is rated in words.'}{d.curriculum && ` Graded by the ${d.curriculum} rules.`}</p>
        {usesWork && <Button look="secondary" onClick={() => { for (const s of d.students) if (s.fromWork !== null && !(edits[s.id] ?? fromServer(s)).classScore) set(s.id, { classScore: String(s.fromWork) }); }}>Fill empty class marks from homework</Button>}
      </div>
      {!d.students.length ? <Card><p className="text-soft">There are no students in this class.</p></Card> : <Card flush><div ref={form}>
        <div className={`hidden gap-3 border-b border-line px-5 py-2.5 text-sm font-semibold md:grid ${cols}`} aria-hidden><span>Student</span>{scored ? <>{w > 0 && <span className="text-center">Class work</span>}{w < 100 && <span className="text-center">Exam</span>}<span className="text-center">Total</span></> : <span>Rating</span>}<span className="max-xl:hidden">Comment on the report</span></div>
        <ul className="divide-y divide-line">{rows.map(({ s, v }) => {
          const t = total(v), band = t === null ? null : bandOf(t, d.grading.bands);
          return (
            <li key={s.id} className={`grid items-center gap-x-3 gap-y-2.5 px-4 py-3 sm:px-5 ${cols} ${scored ? (w === 0 || w === 100 ? 'grid-cols-2' : 'grid-cols-3') : ''}`}>
              <div className="col-span-full flex min-w-0 items-center gap-3 md:col-span-1"><Avatar name={s.fullName} photo={photoUrl(s)} /><span className="min-w-0"><span className="block font-medium break-words">{s.fullName}</span>{scored && s.fromWork !== null && <span className="text-xs text-soft">Homework {s.fromWork}% from {s.pieces}</span>}</span></div>
              {scored ? <>
                {w > 0 && <label className="block"><span className="mb-1 block text-xs text-soft md:hidden">Class work</span>{d.canEnter ? scoreInput(s, v, 'classScore', 'Class work') : <span className="block text-center">{v.classScore || '–'}</span>}</label>}
                {w < 100 && <label className="block"><span className="mb-1 block text-xs text-soft md:hidden">Exam</span>{d.canEnter ? scoreInput(s, v, 'examScore', 'Exam') : <span className="block text-center">{v.examScore || '–'}</span>}</label>}
                <p className="text-center"><span className="mb-1 block text-xs text-soft md:hidden">Total</span><strong className="inline-block min-h-6 text-lg tabular-nums">{t ?? '–'}</strong> {band && <span className="text-soft">{band.grade}</span>}</p>
              </> : d.canEnter ? <select aria-label={`Rating, ${s.fullName}`} value={v.rating} onChange={(e) => set(s.id, { rating: e.target.value })} className={`${inputStyle} border-line`}><option value="">Choose…</option>{[...new Set([...d.grading.ratings, ...(v.rating ? [v.rating] : [])])].map((r) => <option key={r}>{r}</option>)}</select> : <span>{v.rating || '–'}</span>}
              <div className="col-span-full empty:hidden xl:col-span-1 xl:empty:block">{d.canEnter ? <input aria-label={`Comment, ${s.fullName}`} data-col="comment" onKeyDown={down} placeholder="Comment (optional)" maxLength={300} value={v.comment} onChange={(e) => set(s.id, { comment: e.target.value })} className={`${inputStyle} border-line`} /> : v.comment && <span className="text-sm">{v.comment}</span>}</div>
            </li>
          );
        })}</ul>
      </div></Card>}
      <ErrorNote error={save.error ?? handIn.error} />
      {d.canEnter && d.students.length > 0 && <ActionBar>
        <p className="min-w-0 flex-1 text-sm">{bad ? <span className="text-danger">Marks go from 0 to 100.</span> : count ? `${count} not saved yet` : `${complete} of ${rows.length} complete`}</p>
        <div className="flex gap-2 max-sm:w-full max-sm:*:flex-1"><Button look="secondary" disabled={!count || bad} busy={save.isPending} onClick={() => save.mutate()}>Save</Button>
          <Button disabled={bad || !complete} busy={handIn.isPending} onClick={() => { if (complete === rows.length || confirm(`${rows.length - complete} ${rows.length - complete === 1 ? 'student has' : 'students have'} no full mark. They get no grade in this subject. Hand in anyway?`)) handIn.mutate(); }}>Hand in</Button></div>
      </ActionBar>}
      {d.canReopen && <Button look="secondary" onClick={() => setReopen(true)}>Open these marks again</Button>}
      <p><Link className={linkStyle} to={`/results?term=${d.term.id}`}>All subjects</Link></p>
      {reopen && <SendBack title={`Open ${d.subject} again`} path={`/results/courses/${d.id}/send-back`} termId={d.term.id} done="The marks are open again." onClose={() => setReopen(false)} />}
    </Page>
  );
}
