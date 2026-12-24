import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, personPhoto, photoUrl, useCurrent, useGet, useSend, type ClassPage as Class, type ClassSummary, type Teacher } from '../api';
import { toast } from '../state';
import { ClassSignIns } from './student-account';
import { Avatar, Badge, Button, Card, Checks, Dialog, ErrorNote, linkStyle, Loaded, Page, Skeleton } from '../ui';

export function Classes() {
  const { can, me } = useCurrent();
  const classes = useGet<ClassSummary[]>('/classes');
  const parent = !can('school.view');
  const [mine, others] = [classes.data?.filter((c) => c.mine) ?? [], classes.data?.filter((c) => !c.mine) ?? []];
  const grid = (rows: ClassSummary[]) => <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{rows.map((c) => (
    <Link key={c.id} to={`/classes/${c.id}`} className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-5 hover:border-brand-ink">
      <span className="font-display text-xl font-bold">{c.name}</span>
      <span className="flex flex-1 items-center gap-2 text-sm">{c.teachers.length ? <>{c.teachers.map((t) => <Avatar key={t.id} name={t.fullName} photo={personPhoto(t)} />)}<span>{c.teachers.map((t) => t.fullName).join(', ')}</span></> : <span className="text-danger">No class teacher</span>}</span>
      <span className="text-sm text-soft">{[c.students !== null && `${c.students} ${c.students === 1 ? 'student' : 'students'}`, `${c.subjects} ${c.subjects === 1 ? 'subject' : 'subjects'}`].filter(Boolean).join(' · ')}</span>
    </Link>
  ))}</div>;
  return (
    <Page title={me.studentId ? 'My class' : parent ? 'My children’s classes' : 'Classes'} intro={me.studentId ? 'Who teaches you, and what.' : parent ? 'Who teaches your children, and what.' : 'Students, teachers and subjects of each class.'}>
      <Loaded query={classes} empty={me.studentId ? 'You are not in a class yet.' : parent ? 'Your children are not in a class yet.' : 'No classes yet. Add them under Settings.'}>{() => <>
        {mine.length > 0 && <section className="space-y-3"><h2 className="text-lg">My classes</h2>{grid(mine)}</section>}
        {others.length > 0 && <section className="space-y-3">{mine.length > 0 && <h2 className="text-lg">Other classes</h2>}{grid(others)}</section>}
      </>}</Loaded>
    </Page>
  );
}

const Person = ({ t }: { t: Teacher }) => <Link to={`/people/${t.id}`} className="group flex items-center gap-3"><Avatar name={t.fullName} photo={personPhoto(t)} /><span><span className="block font-semibold group-hover:underline">{t.fullName}</span>{t.jobTitle && <span className="block text-sm text-soft">{t.jobTitle}</span>}</span></Link>;

export function ClassPage() {
  const { id } = useParams();
  const { can, me } = useCurrent();
  const { data: c, error } = useGet<Class>(`/classes/${id}`);
  const [editing, setEditing] = useState(false);
  if (!c) return error ? <ErrorNote error={error} /> : <Skeleton rows={6} />;
  const edit = can('academics.manage');
  return (
    <Page title={c.name} intro={c.isActive ? undefined : 'This class is no longer in use.'} action={<span className="flex flex-wrap gap-2">{can('students.manage') && c.students.length > 0 && <ClassSignIns classId={c.id} name={c.name} />}{edit && <Button onClick={() => setEditing(true)}>Teachers and subjects</Button>}</span>}>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Card title={c.teachers.length === 1 ? 'Class teacher' : 'Class teachers'}>{c.teachers.length ? <div className="space-y-4">{c.teachers.map((t) => <Person key={t.id} t={t} />)}</div> : <p className="text-soft">No class teacher yet.</p>}</Card>
          <Card flush title="Subjects">{c.courses.length ? <ul className="divide-y divide-line">{c.courses.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3"><span className="flex-1 font-semibold">{k.canOpen ? <Link to={`/learning/courses/${k.id}`} className={linkStyle}>{k.subject}</Link> : k.subject}</span>
              <span className="text-sm text-soft">{k.teacher ? <Link to={`/people/${k.teacher.id}`} className="hover:underline">{k.teacher.fullName}</Link> : 'Class teacher'}</span></li>
          ))}</ul> : <p className="px-5 py-6 text-soft">{edit ? 'No subjects yet. Add them with “Teachers and subjects”, so teachers can set lessons and homework.' : 'No subjects set up yet.'}</p>}</Card>
        </div>
        {!me.studentId && (c.wholeClass || c.students.length > 0) && <Card flush title={c.wholeClass ? `${c.students.length} ${c.students.length === 1 ? 'student' : 'students'}` : c.students.length === 1 ? 'My child' : 'My children'}>
          {c.students.length ? <ul className="divide-y divide-line">{c.students.map((s) => (
            <li key={s.id}><Link to={`/students/${s.id}`} className="flex items-center gap-4 px-5 py-2.5 hover:bg-page"><Avatar name={s.fullName} photo={photoUrl(s)} /><span className="flex-1 font-semibold">{s.fullName}</span><span className="text-sm text-soft">{s.admissionNo}</span></Link></li>
          ))}</ul> : <p className="px-5 py-6 text-soft">Nobody is in this class yet.</p>}
        </Card>}
      </div>
      {editing && <Teaching c={c} onClose={() => setEditing(false)} />}
    </Page>
  );
}

function Teaching({ c, onClose }: { c: Class; onClose: () => void }) {
  const teachers = useGet<Teacher[]>('/classes/teachers').data;
  const subjects = useGet<{ id: string; name: string; isActive: boolean }[]>('/school/subjects').data;
  const [teacherIds, setTeacherIds] = useState(c.teachers.map((t) => t.id));
  /** Subject to teacher. An empty teacher means the class teacher takes it. */
  const [courses, setCourses] = useState<Record<string, string>>(Object.fromEntries(c.courses.map((k) => [k.subjectId, k.teacher?.id ?? ''])));
  const save = useSend(() => api('PUT', `/classes/${c.id}/teaching`, { teacherIds, courses: Object.entries(courses).map(([subjectId, teacherId]) => ({ subjectId, teacherId })) }), () => { toast('Saved.'); onClose(); });
  const shown = subjects?.filter((s) => s.isActive || s.id in courses);
  const toggle = (id: string, on: boolean) => setCourses((v) => { const { [id]: _gone, ...rest } = v; return on ? { ...rest, [id]: '' } : rest; });
  return (
    <Dialog title={`Teachers and subjects of ${c.name}`} onClose={onClose}>
      {!teachers || !shown ? <Skeleton /> : <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {teachers.length ? <Checks legend="Class teachers" options={teachers.map((t) => ({ value: t.id, label: t.fullName }))} value={teacherIds} onChange={setTeacherIds} /> : <p className="text-soft">Nobody has the Teacher role yet. Invite teachers under People.</p>}
        <fieldset><legend className="mb-1.5 flex w-full items-center justify-between text-sm font-semibold">Subjects <button type="button" className={linkStyle} onClick={() => setCourses((v) => ({ ...Object.fromEntries(shown.map((s) => [s.id, ''])), ...v }))}>Choose all</button></legend>
          <ul className="divide-y divide-line rounded-xl border border-line">{shown.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 px-3 py-1.5"><label className="flex min-h-11 lg:min-h-10 flex-1 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={s.id in courses} onChange={(e) => toggle(s.id, e.target.checked)} />{s.name}</label>
              {s.id in courses && <select aria-label={`Teacher of ${s.name}`} value={courses[s.id]} onChange={(e) => setCourses({ ...courses, [s.id]: e.target.value })} className="min-h-11 lg:min-h-10 max-w-52 rounded-lg border border-line bg-surface px-2 text-sm"><option value="">Class teacher</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}</select>}</li>
          ))}</ul>
          <p className="mt-1.5 text-sm text-soft">A subject teacher sees this class’s students, and sets lessons and homework in their subject. <Badge>Class teachers can work in every subject</Badge></p>
        </fieldset>
        <ErrorNote error={save.error} />
        <Button type="submit" busy={save.isPending}>Save</Button>
      </form>}
    </Dialog>
  );
}
