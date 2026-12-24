import { isRight, QUESTION_TYPES, type QuestionType } from '@hankra/shared';
import { Check, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { api, useSend, type ItemPage, type Question } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, ErrorNote, linkStyle, showDate, showTime, TextArea } from '../ui';
import { State } from './homework';

export type DraftQuestion = { key: number; type: QuestionType; text: string; options: string[]; answers: string[]; points: string };
let key = 0;
export const blank = (type: QuestionType = 'CHOICE'): DraftQuestion => ({ key: key++, type, text: '', options: ['', '', ''], answers: [], points: '1' });
export const toDrafts = (qs: Question[]) => qs.map((q): DraftQuestion => ({ key: key++, type: q.type, text: q.text, options: q.type === 'CHOICE' ? q.options : ['', '', ''], answers: q.answers ?? [], points: String(q.points) }));
export const fromDrafts = (qs: DraftQuestion[]) => qs.map(({ key: _, points, ...q }) => ({ ...q, options: q.type === 'CHOICE' ? q.options : [], points: Number(points) || 1 }));
const TYPES: Record<QuestionType, string> = { CHOICE: 'Choose one', TRUE_FALSE: 'True or false', SHORT: 'Short answer' };
const box = 'min-h-11 lg:min-h-10 rounded-xl border border-line bg-surface px-3 text-sm';

export function QuestionEditor({ value, onChange, errors }: { value: DraftQuestion[]; onChange: (v: DraftQuestion[]) => void; errors: Record<string, string> }) {
  const set = (i: number, v: Partial<DraftQuestion>) => onChange(value.map((q, n) => (n === i ? { ...q, ...v } : q)));
  return (
    <fieldset className="space-y-3"><legend className="mb-1.5 text-sm font-semibold">Questions, {value.reduce((n, q) => n + (Number(q.points) || 1), 0)} points in all</legend>
      {value.map((q, i) => {
        const error = errors[`questions.${i}`] ?? Object.entries(errors).find(([k]) => k.startsWith(`questions.${i}.`))?.[1];
        const n = i + 1;
        return (
          <div key={q.key} role="group" aria-label={`Question ${n}`} className={`space-y-3 rounded-xl border p-3 ${error ? 'border-danger' : 'border-line'}`}>
            <div className="flex flex-wrap items-center gap-2"><strong className="flex-1">{n}</strong>
              <select aria-label={`Type of question ${n}`} value={q.type} onChange={(e) => set(i, { type: e.target.value as QuestionType, answers: [] })} className={box}>{QUESTION_TYPES.map((t) => <option key={t} value={t}>{TYPES[t]}</option>)}</select>
              <label className="flex items-center gap-2 text-sm">Points<input type="number" min={1} max={100} value={q.points} onChange={(e) => set(i, { points: e.target.value })} className={`${box} w-18`} /></label>
              {value.length > 1 && <button type="button" aria-label={`Remove question ${n}`} onClick={() => onChange(value.filter((x) => x !== q))} className="grid size-11 place-items-center rounded-lg hover:bg-page"><Trash2 className="size-4" /></button>}
            </div>
            <TextArea label={`Question ${n}`} maxLength={1000} value={q.text} onChange={(e) => set(i, { text: e.target.value })} required />
            {q.type === 'CHOICE' ? <div className="space-y-2"><p className="text-sm text-soft">Mark the right one.</p>{q.options.map((o, k) => (
              <div key={k} className="flex items-center gap-2"><input type="radio" name={`right-${q.key}`} aria-label={`Choice ${k + 1} is right`} className="size-5 accent-brand" checked={!!o && q.answers[0] === o} disabled={!o.trim()} onChange={() => set(i, { answers: [o] })} />
                <input aria-label={`Choice ${k + 1} of question ${n}`} maxLength={200} value={o} onChange={(e) => set(i, { options: q.options.map((x, m) => (m === k ? e.target.value : x)), answers: o && q.answers[0] === o ? [e.target.value] : q.answers })} className={`${box} flex-1`} />
                {q.options.length > 2 && <button type="button" aria-label={`Remove choice ${k + 1}`} onClick={() => set(i, { options: q.options.filter((_, m) => m !== k), answers: q.answers[0] === o ? [] : q.answers })} className="grid size-11 place-items-center rounded-lg hover:bg-page"><X className="size-4" /></button>}</div>
            ))}{q.options.length < 6 && <button type="button" className={`${linkStyle} text-sm`} onClick={() => set(i, { options: [...q.options, ''] })}>Add a choice</button>}</div>
              : q.type === 'TRUE_FALSE' ? <div className="flex gap-5">{['True', 'False'].map((o) => <label key={o} className="flex min-h-11 lg:min-h-10 items-center gap-2 text-sm"><input type="radio" name={`right-${q.key}`} className="size-5 accent-brand" checked={q.answers[0] === o} onChange={() => set(i, { answers: [o] })} />{o} is right</label>)}</div>
                : <TextArea label="Right answers, one on each line" value={q.answers.join('\n')} onChange={(e) => set(i, { answers: e.target.value.split('\n') })} hint="Capitals and extra spaces do not matter. Add other ways to write it, such as 42 and forty-two." />}
            {error && <p className="text-sm text-danger">{error}</p>}
          </div>
        );
      })}
      {errors.questions && <p className="text-sm text-danger">{errors.questions}</p>}
      {value.length < 50 && <Button look="secondary" onClick={() => onChange([...value, blank(value.at(-1)?.type)])}><Plus className="size-4" aria-hidden />Add question</Button>}
    </fieldset>
  );
}

/** For the teacher: the questions, the right answers, and how many got each one. */
export function QuestionList({ i }: { i: ItemPage }) {
  const done = i.students?.filter((s) => s.submittedAt).length ?? 0;
  return (
    <Card flush title="Questions"><ol className="divide-y divide-line">{i.questions.map((q, n) => (
      <li key={q.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3"><span className="min-w-56 flex-1"><span className="block font-semibold whitespace-pre-line">{n + 1}. {q.text}</span>{q.type === 'CHOICE' && <span className="block text-sm text-soft">{q.options.join(' · ')}</span>}<span className="block text-sm">Right: {q.answers?.join(' or ')}</span></span>
        <span className="text-sm text-soft">{q.points} {q.points === 1 ? 'point' : 'points'}{done > 0 && `, ${q.right} of ${done} right`}</span></li>
    ))}</ol></Card>
  );
}

/** One child's answers, with the right ones beside them once the quiz has closed. */
export function Given({ i, answers }: { i: ItemPage; answers: Record<string, string> | null }) {
  return <ol className="space-y-3">{i.questions.map((q, n) => {
    const given = answers?.[q.id];
    const right = q.answers ? isRight({ answers: q.answers }, given) : null;
    return (
      <li key={q.id} className="flex gap-3">{right === null ? null : right ? <Check className="mt-0.5 size-5 shrink-0 text-brand-ink" aria-label="Right" /> : <X className="mt-0.5 size-5 shrink-0 text-danger" aria-label="Wrong" />}
        <span><span className="block whitespace-pre-line">{n + 1}. {q.text}</span><span className="block text-sm">{given ? <>Answer: <strong>{given}</strong></> : <span className="text-soft">Not answered</span>}{right === false && <span className="text-soft"> · right: {q.answers!.join(' or ')}</span>}</span></span></li>
    );
  })}</ol>;
}

export function TakeQuiz({ i, c }: { i: ItemPage; c: ItemPage['children'][number] }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [started, setStarted] = useState(false);
  const send = useSend(() => api<{ mark: number; maxMark: number }>('PUT', `/learning/items/${i.id}/work/${c.id}/answers`, { answers }), (r) => { toast(`Done: ${r.mark} out of ${r.maxMark}.`); scrollTo(0, 0); });
  const left = i.questions.filter((q) => !answers[q.id]?.trim()).length;
  const set = (id: string, v: string) => setAnswers({ ...answers, [id]: v });
  return (
    <Card title={c.fullName} action={<State i={{ ...i, ...c }} />}>
      {c.markedAt || c.submittedAt ? <div className="space-y-5">
        <div className="rounded-xl bg-page p-4">{c.mark !== null && <p className="font-display text-2xl font-bold">{c.mark} out of {i.maxMark}</p>}{c.feedback && <p className="whitespace-pre-line">{c.feedback}</p>}{c.submittedAt && <p className="mt-1 text-sm text-soft">Done {showTime(c.submittedAt)} by {c.submittedBy}</p>}</div>
        {c.submittedAt && <><Given i={i} answers={c.answers} />{!i.over && <p className="text-sm text-soft">The right answers appear here after {showDate(i.dueOn!)}.</p>}</>}
      </div> : !c.canAnswer ? <div className="space-y-4"><p className="text-soft">This quiz has closed.</p><Given i={i} answers={null} /></div>
        : !started ? <div className="space-y-3"><p>{i.questions.length} {i.questions.length === 1 ? 'question' : 'questions'}, {i.maxMark} {i.maxMark === 1 ? 'point' : 'points'}. There is one try, and the mark shows at once.</p><Button onClick={() => setStarted(true)}>Start the quiz</Button></div>
          : <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); if (!left || confirm(`${left} ${left === 1 ? 'question has' : 'questions have'} no answer. Finish anyway? There is only one try.`)) send.mutate(); }}>
            {i.questions.map((q, n) => (
              <fieldset key={q.id}><legend className="mb-2 font-semibold whitespace-pre-line">{n + 1}. {q.text} <Badge>{q.points} {q.points === 1 ? 'point' : 'points'}</Badge></legend>
                {q.type === 'SHORT' ? <input aria-label={`Answer to question ${n + 1}`} maxLength={200} autoComplete="off" value={answers[q.id] ?? ''} onChange={(e) => set(q.id, e.target.value)} className="min-h-11 w-full max-w-md rounded-xl border border-line bg-surface px-3" />
                  : <div className="grid gap-2 sm:max-w-md">{q.options.map((o) => <label key={o} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 ${answers[q.id] === o ? 'border-brand-ink bg-page font-medium' : 'border-line'}`}><input type="radio" name={`${c.id}-${q.id}`} className="size-5 accent-brand" checked={answers[q.id] === o} onChange={() => set(q.id, o)} />{o}</label>)}</div>}
              </fieldset>
            ))}
            <ErrorNote error={send.error} />
            <div className="flex flex-wrap items-center gap-3"><Button type="submit" busy={send.isPending}>Finish</Button><span className="text-sm text-soft">{left ? `${left} not answered yet` : 'All answered'}</span></div>
          </form>}
    </Card>
  );
}
