import { useState } from 'react';
import { Link } from 'react-router';
import { useGet, type ChildLearning } from '../api';
import { Badge, Button, Card, ErrorNote, Figures, showDate, Skeleton } from '../ui';
import { Chips } from './figures';
import { daysLeft } from './parts';

type Row = ChildLearning['items'][number];
/** Work not handed in here may still have come in on paper, so a passed date is stated and not called late. */
export function State({ i }: { i: Pick<Row, 'kind' | 'mark' | 'maxMark' | 'markedAt' | 'submittedAt' | 'dueOn'> }) {
  if (i.kind === 'LESSON') return <Badge>Lesson</Badge>;
  if (i.markedAt) return <Badge tone="green">{i.mark !== null ? `${i.mark} out of ${i.maxMark}` : 'Checked'}</Badge>;
  if (i.submittedAt) return <Badge tone="green">Handed in</Badge>;
  const left = daysLeft(i.dueOn!);
  return left < 0 ? <Badge>Was due {showDate(i.dueOn!)}</Badge> : <Badge tone={left <= 2 ? 'red' : 'gold'}>{left === 0 ? 'Due today' : left === 1 ? 'Due tomorrow' : `Due ${showDate(i.dueOn!)}`}</Badge>;
}

const waiting = (i: Row) => i.kind !== 'LESSON' && !i.submittedAt && !i.markedAt && daysLeft(i.dueOn!) >= 0;
const Line = ({ i }: { i: Row }) => (
  <li><Link to={`/learning/items/${i.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-page sm:px-5">
    <span className="min-w-0 flex-1 basis-44"><span className="font-semibold">{i.title}</span> {i.isNew && <Badge tone="gold">New</Badge>}<span className="block text-sm text-soft">{[i.kind === 'QUIZ' && 'Quiz', i.subject, i.kind === 'LESSON' || i.markedAt ? showDate(i.markedAt ?? i.publishedAt!) : null, i.files > 0 && `${i.files} ${i.files === 1 ? 'file' : 'files'}`].filter(Boolean).join(' · ')}</span>{i.feedback && <span className="mt-1 block text-sm">“{i.feedback}”</span>}</span>
    <State i={i} /></Link></li>
);

/** The short version, on a child's own page. */
function Brief({ c }: { c: ChildLearning }) {
  const rows = [...c.items.filter(waiting).sort((a, b) => a.dueOn!.localeCompare(b.dueOn!)), ...c.items.filter((i) => !waiting(i))].slice(0, 6);
  return <Card flush title="Homework and lessons">{rows.length ? <ul className="divide-y divide-line">{rows.map((i) => <Line key={i.id} i={i} />)}</ul> : <p className="px-5 py-6 text-soft">Nothing yet this year.</p>}</Card>;
}

function Part({ title, rows, empty, first = 6 }: { title: string; rows: Row[]; empty?: string; first?: number }) {
  const [limit, setLimit] = useState(first);
  if (!rows.length && !empty) return null;
  return <Card flush title={<>{title}{rows.length > 0 && <span className="ml-2 font-sans text-sm font-semibold text-soft">{rows.length}</span>}</>}>{rows.length ? <ul className="divide-y divide-line">{rows.slice(0, limit).map((i) => <Line key={i.id} i={i} />)}</ul> : <p className="px-4 py-6 text-soft sm:px-5">{empty}</p>}
    {rows.length > limit && <div className="border-t border-line p-3 text-center"><Button look="secondary" onClick={() => setLimit(limit + 20)}>Show more ({rows.length - limit} left)</Button></div>}</Card>;
}

/** One child's lessons, homework and marks: what is still to do first, then what came back. */
export function ChildWork({ id, brief }: { id: string; brief?: boolean }) {
  const { data: c, error } = useGet<ChildLearning>(`/learning/students/${id}`);
  const [subject, setSubject] = useState('');
  if (!c) return <Card title="Homework and lessons">{error ? <ErrorNote error={error} /> : <Skeleton rows={2} />}</Card>;
  if (brief) return <Brief c={c} />;
  if (!c.items.length) return <Card><p className="text-soft">Nothing yet this year. Lessons, homework and quizzes appear here as soon as a teacher publishes them.</p></Card>;
  const rows = c.items.filter((i) => !subject || i.subject === subject), work = rows.filter((i) => i.kind !== 'LESSON');
  const todo = work.filter(waiting).sort((a, b) => a.dueOn!.localeCompare(b.dueOn!)), marked = work.filter((i) => i.markedAt), given = work.filter((i) => i.submittedAt && !i.markedAt), past = work.filter((i) => !waiting(i) && !i.submittedAt && !i.markedAt);
  const scored = marked.filter((i) => i.mark !== null && i.maxMark), max = scored.reduce((n, i) => n + i.maxMark!, 0);
  const next = todo[0];
  return <>
    <Figures items={[
      { label: 'Still to do', value: todo.length, note: next ? `next: ${next.subject}, ${showDate(next.dueOn!)}` : 'Everything is done' },
      { label: 'With the teacher', value: given.length, note: 'handed in, not marked yet' },
      { label: 'Marked', value: marked.length, note: 'this school year' },
      { label: 'Average mark', value: max ? `${Math.round((scored.reduce((n, i) => n + i.mark!, 0) / max) * 100)}%` : '–', note: 'homework and quizzes' },
    ]} />
    <Chips label="Subject" value={subject} onChange={setSubject} options={[{ id: '', label: 'All subjects' }, ...[...new Set(c.items.map((i) => i.subject))].sort().map((s) => ({ id: s, label: s }))]} />
    <div className="grid items-start gap-4 lg:grid-cols-2 xl:gap-6">
      <div className="min-w-0 space-y-4 xl:space-y-6"><Part title="To do" rows={todo} empty="Nothing to hand in. Well done." first={10} /><Part title="With the teacher" rows={given} /><Part title="Lessons" rows={rows.filter((i) => i.kind === 'LESSON')} /></div>
      <div className="min-w-0 space-y-4 xl:space-y-6"><Part title="Marked" rows={marked} empty="No marks yet." first={8} /><Part title="Date has passed" rows={past} first={4} /></div>
    </div>
    {past.length > 0 && <p className="text-sm text-soft">Work whose date has passed may have been handed in on paper. Ask the teacher if you are not sure.</p>}
  </>;
}
