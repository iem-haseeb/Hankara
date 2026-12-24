import { COMMENT_KINDS, COMMENTS, CURRICULA, CURRICULUM_NAMES, GES_EXAMPLE, type CommentKind, type Curriculum, type Grading, type Scheme } from '@hankra/shared';
import { X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { api, useGet, useSend } from '../api';
import { toast } from '../state';
import { ActionBar, Button, Card, ErrorNote, Field, fieldErrors, inputStyle, Notice, Section, Select, Skeleton, Tick } from '../ui';
import { Chips } from './figures';

type Saved = Grading & { confirmed: boolean };
type Rules = { classWeight: string; bands: { grade: string; from: string; remark: string }[] };
const typed = (s: Scheme): Rules => ({ classWeight: String(s.classWeight), bands: s.bands.map((b) => ({ ...b, from: String(b.from) })) });
const remove = 'grid size-11 shrink-0 place-items-center rounded-lg hover:bg-page';
type Tab = 'school' | Curriculum;

export function GradingSettings() {
  const q = useGet<Saved>('/results/grading');
  if (!q.data) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />;
  return <div className="space-y-8"><GradingForm key={JSON.stringify(q.data)} saved={q.data} /><WhichRules saved={q.data} /></div>;
}

/** The share of class work, and the grades: the same two things for the school and for each curriculum. */
function RulesForm({ v, onChange, errors, extra }: { v: Rules; onChange: (v: Rules) => void; errors: Record<string, string>; extra?: ReactNode }) {
  const band = (i: number, patch: object) => onChange({ ...v, bands: v.bands.map((b, n) => (n === i ? { ...b, ...patch } : b)) }), w = Math.min(100, Math.max(0, Number(v.classWeight) || 0));
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <Card title="Grades"><div className="space-y-2">
        <div className="grid grid-cols-[4rem_5.5rem_1fr_2.75rem] gap-2 text-sm font-semibold" aria-hidden><span>Grade</span><span>From</span><span>Remark</span><span /></div>
        {v.bands.map((b, i) => <div key={i} className="grid grid-cols-[4rem_5.5rem_1fr_2.75rem] gap-2">
          <input aria-label={`Grade ${i + 1}`} required maxLength={4} value={b.grade} onChange={(x) => band(i, { grade: x.target.value })} className={`${inputStyle} border-line`} />
          <input aria-label={`Grade ${i + 1} starts at`} required type="number" min={0} max={100} value={b.from} onChange={(x) => band(i, { from: x.target.value })} className={`${inputStyle} border-line`} />
          <input aria-label={`Grade ${i + 1} remark`} required maxLength={40} value={b.remark} onChange={(x) => band(i, { remark: x.target.value })} className={`${inputStyle} border-line`} />
          <button type="button" aria-label={`Remove grade ${b.grade || i + 1}`} className={remove} onClick={() => onChange({ ...v, bands: v.bands.filter((_, n) => n !== i) })}><X className="size-4" /></button>
        </div>)}
        {errors.bands && <p className="text-sm text-danger">{errors.bands}</p>}
        <Button look="secondary" onClick={() => onChange({ ...v, bands: [...v.bands, { grade: '', from: '', remark: '' }] })}>Add grade</Button>
      </div></Card>
      <div className="space-y-4">
        <Card title="Total mark"><Field label="Class work counts for (%)" type="number" min={0} max={100} required value={v.classWeight} onChange={(x) => onChange({ ...v, classWeight: x.target.value })} error={errors.classWeight} hint={`The exam counts for the other ${100 - w}%.`} /></Card>
        {extra}
      </div>
    </div>
  );
}

function GradingForm({ saved: { confirmed, ...saved } }: { saved: Saved }) {
  const [tab, setTab] = useState<Tab>('school');
  const [v, setV] = useState({ ...saved, ...typed(saved), curricula: Object.fromEntries(CURRICULA.map((c) => [c, saved.curricula[c] ? typed(saved.curricula[c]) : null])) as Record<Curriculum, Rules | null> });
  const save = useSend(() => api('PUT', '/results/grading', { ...v, curricula: Object.fromEntries(Object.entries(v.curricula).filter(([, r]) => r)) }), () => toast('Grading saved.'));
  const e = fieldErrors(save.error), own = tab === 'school' ? null : v.curricula[tab], set = (c: Curriculum, r: Rules | null) => setV({ ...v, curricula: { ...v.curricula, [c]: r } });
  const inner = (c: string) => Object.fromEntries(Object.entries(e).filter(([k]) => k.startsWith(`curricula.${c}.`)).map(([k, m]) => [k.split('.')[2]!, m]));
  const problem = CURRICULA.find((c) => Object.keys(inner(c)).length), first = Object.keys(e)[0];
  // A mistake on a part that is out of sight would leave the button seemingly doing nothing.
  useEffect(() => { if (first) setTab(problem ?? 'school'); }, [first, problem]);
  return (
    <form className="space-y-4" onSubmit={(x) => { x.preventDefault(); save.mutate(); }}>
      {!confirmed && <Notice>These are example rules. Check them against your school’s own, then save.</Notice>}
      <Chips label="Rules for" value={tab} onChange={setTab} options={[{ id: 'school', label: 'School' }, ...CURRICULA.map((c) => ({ id: c as Tab, label: c }))]} />
      {tab === 'school' ? <>
        <p className="max-w-3xl text-soft">For every subject that has no other rules.</p>
        <RulesForm v={v} onChange={(r) => setV({ ...v, ...r })} errors={e} extra={<>
          <Card title="What families see"><div className="space-y-4">
            <Tick label="Show each child’s place in class" hint="Families see it on the report card. Staff always see it." checked={v.showPosition} onChange={(x) => setV({ ...v, showPosition: x.target.checked })} />
            <Tick label="Show the class average to families" hint="Beside their own child’s result. It stays hidden in a class with fewer than 5 results." checked={v.showAverage} onChange={(x) => setV({ ...v, showAverage: x.target.checked })} />
          </div></Card>
          <Card title="Ratings in words"><div className="space-y-2"><p className="text-sm text-soft">For subjects without marks. Choose which subjects under Settings, Subjects.</p>
            {v.ratings.map((r, i) => <div key={i} className="flex gap-2"><input aria-label={`Rating ${i + 1}`} required maxLength={40} value={r} onChange={(x) => setV({ ...v, ratings: v.ratings.map((y, n) => (n === i ? x.target.value : y)) })} className={`${inputStyle} border-line`} /><button type="button" aria-label={`Remove rating ${r || i + 1}`} className={remove} onClick={() => setV({ ...v, ratings: v.ratings.filter((_, n) => n !== i) })}><X className="size-4" /></button></div>)}
            {e.ratings && <p className="text-sm text-danger">{e.ratings}</p>}
            <Button look="secondary" onClick={() => setV({ ...v, ratings: [...v.ratings, ''] })}>Add rating</Button></div></Card></>} /></>
        : own ? <>
          <p className="max-w-3xl text-soft">{CURRICULUM_NAMES[tab]}. These rules count for the subjects you mark {tab} below.{tab === 'GES' && !saved.curricula.GES && ' The levels and percentages filled in here are only an example. Check them against the official GES document before you save.'}</p>
          <RulesForm v={own} onChange={(r) => set(tab, r)} errors={inner(tab)} extra={<Button look="danger" onClick={() => { if (confirm(`Stop using separate ${tab} rules? Its subjects then follow the school’s rules.`)) set(tab, null); }}>Use the school’s rules instead</Button>} /></>
          : <Card><p>{CURRICULUM_NAMES[tab]} has no rules of its own, so its subjects follow the school’s rules.</p><Button className="mt-4" onClick={() => set(tab, typed(tab === 'GES' ? GES_EXAMPLE : { classWeight: Number(v.classWeight), bands: v.bands.map((b) => ({ ...b, from: Number(b.from) })) }))}>Set up {tab} rules</Button></Card>}
      <ErrorNote error={save.error} /><div className="flex flex-wrap items-center gap-3"><Button type="submit" busy={save.isPending}>Save grading</Button><p className="text-sm text-soft">Report cards that are already published do not change.</p></div>
    </form>
  );
}

type RuleClass = { id: string; name: string; courses: { id: string; subject: string; curriculum: Curriculum | null }[] };
/** One row for each subject, one column for each class, as on a wall chart. On a phone: one class at a time. */
function WhichRules({ saved }: { saved: Saved }) {
  const q = useGet<RuleClass[]>('/results/curricula');
  const [edits, setEdits] = useState<Record<string, Curriculum | ''>>({}), [at, setAt] = useState('');
  const save = useSend(() => api('PUT', '/results/curricula', { courses: Object.entries(edits).map(([id, c]) => ({ id, curriculum: c || null })) }), () => { setEdits({}); toast('Saved.'); });
  const set = Object.keys(saved.curricula) as Curriculum[], classes = q.data ?? [];
  if (!q.data) return q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={4} />;
  const subjects = [...new Set(classes.flatMap((c) => c.courses.map((k) => k.subject)))].sort(), shown = classes.find((c) => c.id === at) ?? classes[0];
  const value = (k: RuleClass['courses'][number]) => edits[k.id] ?? k.curriculum ?? '';
  const choose = (list: RuleClass['courses'], c: Curriculum | '') => setEdits((e) => { const next = { ...e }; for (const k of list) if ((k.curriculum ?? '') === c) delete next[k.id]; else next[k.id] = c; return next; });
  const pick = (k: RuleClass['courses'][number], label: string) => <select aria-label={label} value={value(k)} onChange={(e) => choose([k], e.target.value as Curriculum | '')} className={`min-h-11 w-full min-w-24 rounded-lg border px-2 text-sm lg:min-h-9 ${edits[k.id] !== undefined ? 'border-brand-ink bg-brand-ink/10 font-semibold' : 'border-line bg-surface'}`}><option value="">School</option>{CURRICULA.map((c) => <option key={c}>{c}</option>)}</select>;
  const all = (list: RuleClass['courses'], what: string) => <select aria-label={`Rules for ${what}`} value="-" onChange={(e) => choose(list, e.target.value as Curriculum | '')} className="min-h-11 w-full rounded-lg border border-line bg-page px-2 text-sm text-soft lg:min-h-9"><option value="-" disabled>Set all…</option><option value="">School</option>{CURRICULA.map((c) => <option key={c}>{c}</option>)}</select>;
  const count = Object.keys(edits).length;
  return (
    <Section title="Which rules each subject follows" intro={set.length ? 'Choose OIC or GES for a subject in a class. Everything else follows the school’s rules.' : 'First set up OIC or GES rules above and save. Until then every subject follows the school’s rules, whatever you choose here.'}>
      {!subjects.length ? <Card><p className="text-soft">No class has subjects yet. Add them on the page of each class.</p></Card> : <Card flush>
        <div className="space-y-3 p-4 md:hidden"><Select label="Class" value={shown?.id} onChange={(e) => setAt(e.target.value)}>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
          {shown && <><div className="grid grid-cols-[1fr_7rem] items-center gap-2 text-sm font-semibold"><span>Every subject</span>{all(shown.courses, `every subject in ${shown.name}`)}</div><ul className="space-y-1.5">{shown.courses.map((k) => <li key={k.id} className="grid grid-cols-[1fr_7rem] items-center gap-2"><span>{k.subject}</span>{pick(k, `${k.subject}, ${shown.name}`)}</li>)}</ul></>}</div>
        <div className="overflow-x-auto max-md:hidden" tabIndex={0} role="region" aria-label="Rules for each subject and class"><table className="w-full text-sm"><thead><tr className="border-b border-line"><th scope="col" className="sticky left-0 z-[1] bg-surface px-5 py-2.5 text-left">Subject</th><th scope="col" className="px-1.5 py-2.5 text-left">All classes</th>{classes.map((c) => <th key={c.id} scope="col" className="px-1.5 py-2.5 text-left whitespace-nowrap">{c.name}</th>)}</tr></thead>
          <tbody>{subjects.map((s) => { const row = classes.map((c) => c.courses.find((k) => k.subject === s)); return <tr key={s} className="border-b border-line last:border-0"><th scope="row" className="sticky left-0 z-[1] bg-surface px-5 py-1.5 text-left font-medium">{s}</th><td className="min-w-28 px-1.5">{all(row.filter((k) => !!k), `${s} in every class`)}</td>{row.map((k, i) => <td key={classes[i]!.id} className="px-1.5 py-1.5">{k ? pick(k, `${s}, ${classes[i]!.name}`) : <span className="text-soft">–</span>}</td>)}</tr>; })}</tbody></table></div>
      </Card>}
      <ErrorNote error={save.error} />
      {count > 0 && <ActionBar><p className="font-semibold">{count === 1 ? '1 change' : `${count} changes`} not saved</p><div className="flex gap-2"><Button look="secondary" onClick={() => setEdits({})}>Undo</Button><Button busy={save.isPending} onClick={() => save.mutate()}>Save</Button></div></ActionBar>}
    </Section>
  );
}

export type BankRow = { id: string; kind: CommentKind; text: string };
export function CommentBank() {
  const q = useGet<BankRow[]>('/results/comments');
  const [text, setText] = useState(''), [kind, setKind] = useState<CommentKind>('conduct');
  const add = useSend(() => api('POST', '/results/comments', { kind, text }), () => { setText(''); toast('Comment added.'); });
  const drop = useSend((id: string) => api('DELETE', `/results/comments/${id}`));
  return <>
    <p className="max-w-2xl text-soft">Ready-made sentences that teachers can pick when they write a report. They can still change the words.</p>
    <Card><form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
      <div className="w-full sm:w-56"><Select label="For" value={kind} onChange={(e) => setKind(e.target.value as CommentKind)}>{COMMENT_KINDS.map((k) => <option key={k} value={k}>{COMMENTS[k]}</option>)}</Select></div>
      <div className="min-w-0 flex-1 basis-60"><Field label="Sentence" value={text} maxLength={300} required onChange={(e) => setText(e.target.value)} /></div><Button type="submit" busy={add.isPending}>Add</Button>
    </form><div className="mt-3"><ErrorNote error={add.error ?? drop.error} /></div></Card>
    {!q.data ? (q.error ? <ErrorNote error={q.error} /> : <Skeleton />) : <div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">{COMMENT_KINDS.map((k) => {
      const rows = q.data.filter((r) => r.kind === k);
      return <Card key={k} flush title={COMMENTS[k]}>{rows.length ? <ul className="divide-y divide-line">{rows.map((r) => <li key={r.id} className="flex items-center gap-2 py-1 pl-4 pr-2 sm:pl-5"><span className="min-w-0 flex-1 break-words">{r.text}</span><button type="button" aria-label={`Remove: ${r.text}`} onClick={() => drop.mutate(r.id)} className={remove}><X className="size-4" /></button></li>)}</ul> : <p className="px-5 py-5 text-soft">None yet.</p>}</Card>;
    })}</div>}
  </>;
}
