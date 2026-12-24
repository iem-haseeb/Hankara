import { FILE_LIMIT } from '@hankra/shared';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, photoUrl, useCurrent, useGet, useSend, type Course, type CourseItem, type ItemPage as Item, type LearningKind, type Student, type Work } from '../api';
import { toast } from '../state';
import { Avatar, Badge, Button, Card, Dialog, ErrorNote, Field, fieldErrors, Figures, formValues, linkStyle, ListHead, Loaded, Page, showDate, showTime, Skeleton, Tabs, TaskRow, TextArea } from '../ui';
import { Chips, Kids, Meter, useKid } from './figures';
import { ChildWork, State } from './homework';
import { blank, fromDrafts, Given, QuestionEditor, QuestionList, TakeQuiz, toDrafts } from './quiz';
import { ACCEPT, EditFiles, Files, Prose, sendFile } from './parts';

const KIND: Record<LearningKind, string> = { LESSON: 'Lesson', HOMEWORK: 'Homework', QUIZ: 'Quiz' };

export function Learning() {
  const { can, me } = useCurrent();
  if (me.studentId) return <Page title="Homework" intro="Your lessons, homework, quizzes and marks this school year."><ChildWork id={me.studentId} /></Page>;
  const teaches = can('learning.teach', 'learning.view.all'), parent = can('students.view.children');
  return <>
    {teaches && <Courses />}
    {parent && <div className={teaches ? 'mt-10' : ''}><Family /></div>}
  </>;
}
function Family() {
  const students = useGet<Student[]>('/students');
  // Someone who also teaches sees their class in that list. The answer for each child says whether it is their own.
  const { me } = useCurrent();
  const mine = useGet<{ children: { list: { id: string; status: string }[] } | null }>(`/people/${me.membershipId}`);
  const list = mine.data && students.data?.filter((s) => s.status === 'ACTIVE' && mine.data!.children?.list.some((c) => c.id === s.id)).map((s) => ({ ...s, className: s.class?.name ?? null }));
  const [kid, choose] = useKid(list, useSearchParams()[0].get('child'));
  return (
    <Page title="Homework" intro="Lessons, homework, quizzes and marks this school year.">
      {!list ? (students.error ?? mine.error ? <ErrorNote error={students.error ?? mine.error} /> : <Skeleton rows={5} />) : !kid ? <Card><p className="text-soft">No children are linked to your account. Contact the school office.</p></Card> : <>
        <Kids list={list} value={kid.id} onChange={choose} />
        <ChildWork key={kid.id} id={kid.id} />
      </>}
    </Page>
  );
}

type CourseRow = Course & { items: number; toMark: number };
const COURSE_COLS = 'md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_7rem_8rem_1rem]';
function Courses() {
  const { can } = useCurrent();
  const all = can('learning.view.all');
  const courses = useGet<CourseRow[]>('/learning/courses');
  const [only, setOnly] = useState('');
  const rows = courses.data ?? [], classes = [...new Map(rows.map((c) => [c.classId, c.className]))];
  const shown = classes.filter(([id]) => !only || id === only), waiting = rows.filter((c) => c.toMark).sort((a, b) => b.toMark - a.toMark), quiet = rows.filter((c) => !c.items).length;
  return (
    <Page title="Learning" intro={all ? 'Lessons, homework and marks in every class.' : 'Lessons, homework and marks in the subjects you teach.'}>
      <Loaded query={courses} empty={all ? 'No class has subjects yet. Add them on the class page, under “Teachers and subjects”.' : 'No subjects are assigned to you yet. Ask the school office.'}>{() => <>
        <Figures items={[
          { label: 'Waiting to be marked', value: waiting.reduce((n, c) => n + c.toMark, 0), note: waiting.length ? `in ${waiting.length} ${waiting.length === 1 ? 'subject' : 'subjects'}` : 'Nothing is waiting', bad: false },
          { label: 'Published this year', value: rows.reduce((n, c) => n + c.items, 0), note: 'lessons, homework and quizzes' },
          { label: 'Subjects', value: rows.length, note: `in ${classes.length} ${classes.length === 1 ? 'class' : 'classes'}` },
          { label: 'Nothing published yet', value: quiet, note: quiet ? 'subjects without a lesson' : 'Every subject has started' },
        ]} />
        {waiting.length > 0 && !all && <Card flush title="Mark next"><ul className="divide-y divide-line">{waiting.slice(0, 4).map((c) => <TaskRow key={c.id} to={`/learning/courses/${c.id}`} n={c.toMark} note={c.className}>{c.subject}</TaskRow>)}</ul></Card>}
        <Chips label="Class" value={only} onChange={setOnly} options={[{ id: '', label: 'All classes' }, ...classes.map(([id, label]) => ({ id, label }))]} />
        <Card flush>
          <ListHead cols={COURSE_COLS} names={['Subject', 'Teacher', '>Published', '>To mark', false]} />
          {shown.map(([id, name]) => <section key={id} aria-label={name}>
            <h2 className="flex min-h-11 items-center justify-between gap-3 border-b border-line bg-page/60 px-4 font-sans text-sm font-bold tracking-normal sm:px-5">{name}<Link to={`/classes/${id}`} className={linkStyle}>Class page</Link></h2>
            <ul className="divide-y divide-line border-b border-line">{rows.filter((c) => c.classId === id).map((c) => (
              <li key={c.id}><Link to={`/learning/courses/${c.id}`} className={`flex min-h-13 flex-wrap items-center gap-x-4 px-4 py-2 hover:bg-page sm:px-5 md:grid md:gap-4 ${COURSE_COLS}`}>
                <span className="min-w-0 flex-1 basis-40 font-semibold">{c.subject}</span><span className="min-w-0 text-sm text-soft max-md:order-last max-md:w-full">{c.teacher ?? 'No teacher yet'}</span>
                <span className="text-sm tabular-nums md:text-right">{c.items ? <>{c.items}<span className="text-soft md:hidden"> published</span></> : <span className="text-soft">None yet</span>}</span>
                <span className="md:text-right">{c.toMark > 0 ? <Badge tone="gold">{c.toMark} to mark</Badge> : <span className="text-soft max-md:hidden">–</span>}</span><ChevronRight className="size-4 text-soft max-md:hidden" aria-hidden /></Link></li>
            ))}</ul></section>)}
        </Card>
      </>}</Loaded>
    </Page>
  );
}

type CourseData = Course & { canEdit: boolean; students: number; items: CourseItem[] };
const WORK_COLS = 'md:grid-cols-[minmax(0,1fr)_7rem_9rem_8rem_7rem]';
export function CoursePage() {
  const { id } = useParams();
  const { data: c, error } = useGet<CourseData>(`/learning/courses/${id}`);
  const [tab, setTab] = useState<'items' | 'marks'>('items');
  const [kind, setKind] = useState<LearningKind | ''>('');
  const [adding, setAdding] = useState<LearningKind | null>(null);
  if (!c) return error ? <ErrorNote error={error} /> : <Skeleton rows={6} />;
  const n = (k: LearningKind) => c.items.filter((i) => i.kind === k).length, rows = c.items.filter((i) => !kind || i.kind === kind), work = c.items.filter((i) => i.published && i.kind !== 'LESSON');
  const toMark = c.items.reduce((sum, i) => sum + i.toMark, 0), handed = work.reduce((sum, i) => sum + i.handedIn, 0);
  return (
    <div className="space-y-5">
      <Link to="/learning" className={`${linkStyle} inline-block`}>All subjects</Link>
      <Page title={`${c.subject}, ${c.className}`} intro={c.teacher ? `Taught by ${c.teacher}` : 'No teacher yet'}
        action={c.canEdit && <span className="flex flex-wrap gap-2"><Button onClick={() => setAdding('HOMEWORK')}>Set homework</Button><Button look="secondary" onClick={() => setAdding('LESSON')}>Add lesson</Button><Button look="secondary" onClick={() => setAdding('QUIZ')}>Add quiz</Button></span>}>
        <Figures items={[
          { label: 'To mark', value: toMark }, { label: 'Handed in', value: work.length ? `${Math.round((handed / Math.max(1, work.length * c.students)) * 100)}%` : '–', note: 'of all homework and quizzes' },
          { label: 'Homework and quizzes', value: work.length, note: `${n('LESSON')} ${n('LESSON') === 1 ? 'lesson' : 'lessons'}` }, { label: 'Students', value: c.students },
        ]} />
        <Tabs value={tab} onChange={setTab} tabs={[{ id: 'items', label: 'Lessons and homework' }, { id: 'marks', label: 'Mark book' }]} />
        {tab === 'marks' ? <MarkBook id={c.id} /> : <>
          <Chips label="Kind" value={kind} onChange={setKind} options={[{ id: '' as const, label: 'Everything', n: c.items.length }, ...(['HOMEWORK', 'QUIZ', 'LESSON'] as const).filter(n).map((k) => ({ id: k, label: { LESSON: 'Lessons', HOMEWORK: 'Homework', QUIZ: 'Quizzes' }[k], n: n(k) }))]} />
          <Card flush>{rows.length ? <><ListHead cols={WORK_COLS} names={['Title', 'Due', 'Read by families', 'Handed in', '>To mark']} /><ul className="divide-y divide-line">{rows.map((i) => (
            <li key={i.id}><Link to={`/learning/items/${i.id}`} className={`grid grid-cols-2 items-center gap-x-6 gap-y-2 px-4 py-3 hover:bg-page sm:px-5 md:gap-4 ${WORK_COLS}`}>
              <span className="min-w-0 max-md:col-span-2"><span className="font-semibold">{i.title}</span> {!i.published && <Badge tone="gold">Draft</Badge>}<span className="block text-sm text-soft">{[KIND[i.kind], i.term, i.files > 0 && `${i.files} ${i.files === 1 ? 'file' : 'files'}`].filter(Boolean).join(' · ')}</span></span>
              <span className="text-sm max-md:col-span-2 max-md:empty:hidden">{i.dueOn && <><span className="text-soft md:hidden">Due </span>{showDate(i.dueOn)}</>}</span>
              {i.published ? <Meter n={i.seen} of={c.students}><span className="md:hidden">read it</span></Meter> : <span className="max-md:hidden" />}
              {i.published && i.kind !== 'LESSON' ? <Meter n={i.handedIn} of={c.students}><span className="md:hidden">handed in</span></Meter> : <span className="max-md:hidden" />}
              <span className="max-md:col-span-2 max-md:empty:hidden md:text-right">{i.toMark > 0 ? <Badge tone="gold">{i.toMark} to mark</Badge> : i.marked > 0 ? <span className="text-sm text-soft">{i.marked} marked</span> : null}</span>
            </Link></li>
          ))}</ul></> : <p className="px-5 py-8 text-center text-soft">Nothing yet this year.{c.canEdit && ' Add a lesson, or set the first homework.'}</p>}</Card></>}
      </Page>
      {adding && <NewItem courseId={c.id} kind={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

type Book = { items: { id: string; title: string; dueOn: string; maxMark: number; term: string }[]; students: { id: string; fullName: string; marks: (number | null)[] }[] };
function MarkBook({ id }: { id: string }) {
  const { data: b, error } = useGet<Book>(`/learning/courses/${id}/marks`);
  const [term, setTerm] = useState('');
  if (!b) return error ? <ErrorNote error={error} /> : <Skeleton rows={5} />;
  if (!b.items.length) return <Card><p className="text-soft">No marks yet. When you set homework, fill in “Marked out of”. Quizzes appear by themselves.</p></Card>;
  const terms = [...new Set(b.items.map((i) => i.term))];
  const cols = b.items.map((i, n) => ({ ...i, n })).filter((i) => !term || i.term === term);
  const average = (marks: (number | null)[]) => {
    const got = cols.filter((c) => marks[c.n] !== null);
    return got.length ? `${Math.round((got.reduce((sum, c) => sum + marks[c.n]! / c.maxMark, 0) / got.length) * 100)}%` : '';
  };
  return (
    <Card flush title="Mark book" action={terms.length > 1 && <select aria-label="Term" value={term} onChange={(e) => setTerm(e.target.value)} className="min-h-11 lg:min-h-10 rounded-xl border border-line bg-surface px-3 text-sm"><option value="">All terms</option>{terms.map((t) => <option key={t}>{t}</option>)}</select>}>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Mark book"><table className="w-full border-collapse text-sm">
        <thead><tr className="border-b border-line align-bottom"><th scope="col" className="sticky left-0 min-w-40 bg-surface px-4 py-3 text-left">Student</th>
          {cols.map((i) => <th key={i.id} scope="col" className="min-w-28 px-3 py-3 text-left font-normal"><Link to={`/learning/items/${i.id}`} className={linkStyle}>{i.title}</Link><span className="block text-xs text-soft">{showDate(i.dueOn)}, out of {i.maxMark}</span></th>)}
          <th scope="col" className="px-4 py-3 text-right">Average</th></tr></thead>
        <tbody>{b.students.map((s) => <tr key={s.id} className="border-b border-line last:border-0"><th scope="row" className="sticky left-0 bg-surface px-4 py-2.5 text-left font-medium">{s.fullName}</th>
          {cols.map((c) => <td key={c.id} className="px-3 tabular-nums">{s.marks[c.n] ?? <span className="text-soft" aria-label="No mark">–</span>}</td>)}<td className="px-4 text-right font-semibold tabular-nums">{average(s.marks)}</td></tr>)}</tbody>
      </table></div>
      <p className="border-t border-line px-5 py-3 text-sm text-soft">The average counts only homework that has a mark. It is a guide for the teacher, not a report card grade.</p>
    </Card>
  );
}

const Fields = ({ kind, item, e }: { kind: LearningKind; item?: Item; e: Record<string, string> }) => <>
  <Field label="Title" name="title" required maxLength={140} defaultValue={item?.title} error={e.title} />
  <TextArea label={kind === 'LESSON' ? 'What the class is learning' : kind === 'QUIZ' ? 'What it is about, if needed' : 'What to do'} name="body" rows={kind === 'QUIZ' ? 2 : 6} maxLength={10_000} defaultValue={item?.body ?? ''} error={e.body} hint="Web addresses, such as a video link, become clickable." />
  {kind !== 'LESSON' && <div className="grid gap-4 sm:grid-cols-2"><Field label={kind === 'QUIZ' ? 'Last day' : 'Due on'} name="dueOn" type="date" required defaultValue={item?.dueOn ?? ''} error={e.dueOn} />
    {kind === 'HOMEWORK' && <Field label="Marked out of" name="maxMark" type="number" min={1} max={1000} defaultValue={item?.maxMark ?? ''} error={e.maxMark} hint="Leave empty to give comments only." />}</div>}
</>;

/** Saved as a draft first, then the files, then published: families never open homework whose worksheet is still on its way. */
function NewItem({ courseId, kind, onClose }: { courseId: string; kind: LearningKind; onClose: () => void }) {
  const go = useNavigate();
  const [files, setFiles] = useState<File[]>([]);
  const [questions, setQuestions] = useState(() => [blank()]);
  const save = useSend(async ({ v, publish }: { v: Record<string, string>; publish: boolean }) => {
    const body = { title: v.title, body: v.body, dueOn: v.dueOn, maxMark: v.maxMark, kind, questions: kind === 'QUIZ' ? fromDrafts(questions) : [] };
    const { id } = await api<{ id: string }>('POST', `/learning/courses/${courseId}/items`, { ...body, published: publish && !files.length });
    try {
      for (const f of files) await sendFile(`/learning/items/${id}/files`, f);
      if (publish && files.length) await api('PUT', `/learning/items/${id}`, { ...body, published: true });
      return { id, problem: null };
    } catch (e) {
      return { id, problem: e instanceof Error ? e.message : 'The files could not be added.' };
    }
  }, ({ id, problem }) => { toast(problem ? `Saved as a draft. ${problem}` : 'Saved.', !!problem); void go(`/learning/items/${id}`); });
  return (
    <Dialog title={kind === 'LESSON' ? 'Add lesson' : kind === 'QUIZ' ? 'Add quiz' : 'Set homework'} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const draft = (e.nativeEvent as SubmitEvent).submitter?.dataset.draft; save.mutate({ v: formValues(e.currentTarget), publish: !draft }); }}>
        <Fields kind={kind} e={fieldErrors(save.error)} />
        {kind === 'QUIZ' && <QuestionEditor value={questions} onChange={setQuestions} errors={fieldErrors(save.error)} />}
        <Field label="Files" type="file" multiple accept={ACCEPT} hint={`Photos, PDF, Word, PowerPoint or Excel. Up to ${FILE_LIMIT.count} files of 5 MB.`} error={files.length > FILE_LIMIT.count ? `Choose up to ${FILE_LIMIT.count} files` : undefined} onChange={(e) => setFiles([...(e.target.files ?? [])])} />
        <ErrorNote error={save.error} />
        <div className="flex flex-wrap gap-2"><Button type="submit" busy={save.isPending} disabled={files.length > FILE_LIMIT.count}>Publish to families</Button><Button type="submit" look="secondary" data-draft="1" disabled={save.isPending || files.length > FILE_LIMIT.count}>Save as draft</Button></div>
      </form>
    </Dialog>
  );
}

export function ItemPage() {
  const { id } = useParams();
  const go = useNavigate();
  const { data: i, error } = useGet<Item>(`/learning/items/${id}`);
  const [editing, setEditing] = useState(false);
  const put = useSend(({ published }: { published: boolean }) => api('PUT', `/learning/items/${id}`, { ...body(i!), published }), () => toast('Saved.'));
  const remove = useSend(() => api('DELETE', `/learning/items/${id}`), () => { toast('Removed.'); void go(`/learning/courses/${i!.course.id}`, { replace: true }); });
  if (!i) return error ? <div className="space-y-3"><ErrorNote error={error} /><Link to="/learning" className={linkStyle}>Back</Link></div> : <Skeleton rows={6} />;
  const started = !!i.students?.some((s) => s.submittedAt || s.markedAt);
  return (
    <div className="space-y-5">
      <Link to={i.students ? `/learning/courses/${i.course.id}` : '/learning'} className={`${linkStyle} inline-block`}>{i.course.subject}, {i.course.className}</Link>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-3xl">{i.title}</h1><p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-soft">{!i.published && <Badge tone="gold">Draft, families cannot see it</Badge>}
          {[KIND[i.kind], i.dueOn && `due ${showDate(i.dueOn)}`, i.maxMark && `marked out of ${i.maxMark}`, i.authorName].filter(Boolean).join(' · ')}</p></div>
        {i.canEdit && <div className="flex flex-wrap gap-2">
          {!i.published && <Button busy={put.isPending} onClick={() => put.mutate({ published: true })}>Publish to families</Button>}
          <Button look="secondary" onClick={() => setEditing(true)}>Edit</Button>
          {i.published && !started && <Button look="secondary" busy={put.isPending} onClick={() => put.mutate({ published: false })}>Back to draft</Button>}
          {!started && <Button look="danger" busy={remove.isPending} onClick={() => { if (confirm(`Remove “${i.title}”? This cannot be undone.`)) remove.mutate(); }}>Remove</Button>}
        </div>}
      </header>
      <ErrorNote error={put.error ?? remove.error} />
      {(i.body || i.files.length > 0 || i.canEdit) && <Card><div className="space-y-4">{i.body && <Prose>{i.body}</Prose>}{i.canEdit ? <EditFiles files={i.files} path={`/learning/items/${i.id}/files`} /> : <Files files={i.files} />}</div></Card>}
      {i.kind === 'QUIZ' && i.students && <QuestionList i={i} />}
      {i.kind === 'QUIZ' && i.children.map((c) => <TakeQuiz key={c.id} i={i} c={c} />)}
      {i.kind === 'HOMEWORK' && i.children.map((c) => <HandIn key={c.id} i={i} c={c} />)}
      {i.students && i.published && (i.kind !== 'LESSON' ? <Marking i={i} /> : <p className="text-soft">Seen by {i.students.filter((s) => s.seen).length} of {i.students.length} families.</p>)}
      {editing && <EditItem i={i} onClose={() => setEditing(false)} />}
    </div>
  );
}
const body = (i: Item) => ({ kind: i.kind, title: i.title, body: i.body, dueOn: i.dueOn, maxMark: i.maxMark, questions: i.questions });

function EditItem({ i, onClose }: { i: Item; onClose: () => void }) {
  const [questions, setQuestions] = useState(() => toDrafts(i.questions));
  const answered = !!i.students?.some((s) => s.submittedAt || s.markedAt);
  const save = useSend((v: Record<string, string>) => api('PUT', `/learning/items/${i.id}`, { ...v, kind: i.kind, published: i.published, questions: answered ? i.questions : fromDrafts(questions) }), () => { toast('Saved.'); onClose(); });
  return (
    <Dialog title={`Edit ${KIND[i.kind].toLowerCase()}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(formValues(e.currentTarget)); }}><Fields kind={i.kind} item={i} e={fieldErrors(save.error)} />{i.kind === 'QUIZ' && (answered ? <p className="text-soft">Someone has already answered, so the questions stay as they are.</p> : <QuestionEditor value={questions} onChange={setQuestions} errors={fieldErrors(save.error)} />)}<ErrorNote error={save.error} /><Button type="submit" busy={save.isPending}>Save</Button></form>
    </Dialog>
  );
}

/** What a parent does for one child. */
function HandIn({ i, c }: { i: Item; c: Item['children'][number] }) {
  const send = useSend((v: Record<string, string>) => api('PUT', `/learning/items/${i.id}/work/${c.id}`, v), () => toast('Handed in. The teacher can see it now.'));
  const nothing = !c.text && !c.files.length;
  return (
    <Card title={c.fullName} action={<State i={{ ...i, ...c }} />}>
      {c.markedAt && <div className="mb-4 rounded-xl bg-page p-4">{c.mark !== null && <p className="font-display text-2xl font-bold">{c.mark} out of {i.maxMark}</p>}{c.feedback && <p className="whitespace-pre-line">{c.feedback}</p>}<p className="mt-1 text-sm text-soft">{c.markedBy}, {showDate(c.markedAt)}</p></div>}
      {c.canHandIn ? <div className="space-y-4">
        {nothing && <p className="text-soft">Take a photo of the work, or write the answer here. Working on paper? You can also give it to the teacher.</p>}
        <EditFiles files={c.files} path={`/learning/items/${i.id}/work/${c.id}/files`} />
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send.mutate(formValues(e.currentTarget)); }}>
          <TextArea label="Answer or note to the teacher" name="text" rows={3} maxLength={5000} defaultValue={c.text ?? ''} error={fieldErrors(send.error).text} />
          {!fieldErrors(send.error).text && <ErrorNote error={send.error} />}
          <div className="flex flex-wrap items-center gap-3"><Button type="submit" busy={send.isPending}>{c.submittedAt ? 'Hand in again' : 'Hand in'}</Button>
            <span className="text-sm text-soft">{c.submittedAt ? `Handed in ${showTime(c.submittedAt)} by ${c.submittedBy}. You can change it until it is marked.` : c.files.length ? 'Not handed in yet: press the button when you are ready.' : ''}</span></div>
        </form>
      </div> : <Handed c={c} />}
    </Card>
  );
}
const Handed = ({ c }: { c: Work }) => (c.text || c.files.length ? <div className="space-y-3">{c.text && <Prose>{c.text}</Prose>}<Files files={c.files} /></div> : null);

type Draft = { mark: string; feedback: string; checked: boolean };
function Marking({ i }: { i: Item }) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const saved = (s: Work): Draft => ({ mark: s.mark?.toString() ?? '', feedback: s.feedback ?? '', checked: !!s.markedAt });
  const rows = i.students!;
  const changed = rows.filter((s) => drafts[s.id] && JSON.stringify(drafts[s.id]) !== JSON.stringify(saved(s)));
  const save = useSend(() => api('PUT', `/learning/items/${i.id}/marks`, { rows: changed.map((s) => {
    const d = drafts[s.id]!;
    return { studentId: s.id, mark: d.mark.trim() === '' ? null : Number(d.mark), feedback: d.feedback, checked: i.maxMark === null && d.checked };
  }) }), () => { setDrafts({}); toast('Saved. Families can see it now.'); });
  const retry = useSend((id: string) => api('DELETE', `/learning/items/${i.id}/work/${id}`), () => toast('They can take the quiz again.'));
  const waiting = rows.filter((s) => s.submittedAt && !s.markedAt).length;
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-4">
      <Card flush title="Work" action={<span className="text-sm text-soft">{rows.filter((s) => s.submittedAt).length} of {rows.length} handed in{waiting > 0 && `, ${waiting} to mark`}</span>}>
        {rows.length ? <ul className="divide-y divide-line">{rows.map((s) => {
          const d = drafts[s.id] ?? saved(s);
          const set = (v: Partial<Draft>) => setDrafts({ ...drafts, [s.id]: { ...d, ...v } });
          return (
            <li key={s.id} className="space-y-3 px-5 py-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <Avatar name={s.fullName} photo={photoUrl(s)} />
                <div className="min-w-40 flex-1"><p className="font-semibold">{s.fullName}</p><p className="text-sm text-soft">{[s.moved && 'has left this class', s.submittedAt ? `handed in ${showTime(s.submittedAt)}${i.dueOn && s.submittedAt.slice(0, 10) > i.dueOn ? ', late' : ''}` : s.markedAt ? 'marked on paper' : s.seen ? 'seen by the family' : 'not opened yet'].filter(Boolean).join(' · ')}</p></div>
                {i.canEdit ? <>
                  {i.maxMark !== null ? <label className="flex items-center gap-2 text-sm"><span className="sr-only">Mark for {s.fullName}</span><input type="number" min={0} max={i.maxMark} step={0.5} value={d.mark} onChange={(e) => set({ mark: e.target.value })} className="min-h-11 lg:min-h-10 w-20 rounded-xl border border-line bg-surface px-3 text-right" /><span className="text-soft">/ {i.maxMark}</span></label>
                    : <label className="flex min-h-11 lg:min-h-10 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={d.checked} onChange={(e) => set({ checked: e.target.checked })} />Checked<span className="sr-only"> {s.fullName}</span></label>}
                  <input aria-label={`Comment for ${s.fullName}`} placeholder="Comment for the family" maxLength={1000} value={d.feedback} onChange={(e) => set({ feedback: e.target.value })} className="min-h-11 lg:min-h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm sm:w-64" />
                </> : <span className="text-sm">{s.markedAt ? <State i={{ ...i, ...s }} /> : ''} {s.feedback}</span>}
              </div>
              {s.submittedAt && <div className="sm:pl-13">{i.kind === 'QUIZ' ? <details><summary className={`${linkStyle} cursor-pointer text-sm`}>Answers<span className="sr-only"> of {s.fullName}</span></summary><div className="mt-3 space-y-4"><Given i={i} answers={s.answers} />
                {i.canEdit && !s.moved && <Button look="secondary" busy={retry.isPending && retry.variables === s.id} onClick={() => { if (confirm(`Let ${s.fullName} take the quiz again? These answers and the mark are deleted.`)) retry.mutate(s.id); }}>Let them try again</Button>}</div></details> : <Handed c={s} />}</div>}
            </li>
          );
        })}</ul> : <p className="px-5 py-6 text-soft">Nobody is in this class yet.</p>}
      </Card>
      <ErrorNote error={save.error ?? retry.error} />
      {i.canEdit && rows.length > 0 && <div className="sticky bottom-3 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface p-3 shadow-lg"><Button type="submit" busy={save.isPending} disabled={!changed.length}>Save marks</Button><span className="text-sm text-soft">{changed.length ? `${changed.length} not saved yet. Families see marks as soon as you save.` : i.kind === 'QUIZ' ? 'Marked automatically. You can correct a mark here.' : 'Work done on paper? Enter the mark here too.'}</span></div>}
    </form>
  );
}
