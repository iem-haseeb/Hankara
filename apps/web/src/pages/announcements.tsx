import { AUDIENCES, FILE_LIMIT, type Audience } from '@hankra/shared';
import { ChevronRight, Megaphone, Paperclip } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, useCurrent, useGet, useSend, type LearningFile, type SchoolClass, type Student } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, Checks, Dialog, ErrorNote, Field, fieldErrors, formValues, inputStyle, linkStyle, Menu, Page, Select, showDate, showTime, Skeleton, Tabs, TextArea, Tick } from '../ui';
import { Meter } from './figures';
import { ACCEPT, EditFiles, Files, FormDialog, Prose, sendFile } from './parts';
import { plural } from './period';
import { today } from './students';

export type News = {
  id: string; title: string; start: string; audience: Audience; staffToo: boolean; sentBy: string; createdAt: string; changedAt: string | null; withdrawnAt: string | null; expiresOn: string | null; over: boolean; fileCount: number; isNew: boolean;
  /** Only for those who send announcements. */ seen?: number; classes?: string[]; students?: string[];
};
const goesTo = (a: News) => [a.audience === 'CLASSES' ? a.classes?.join(', ') : a.audience === 'STUDENTS' ? `parents of ${a.students && a.students.length > 3 ? plural(a.students.length, 'student') : a.students?.join(', ')}` : 'all families', a.staffToo && 'all staff'].filter(Boolean).join(' and ');

export function Announcements() {
  const { can } = useCurrent(), sends = can('announcements.send');
  const [params, setParams] = useSearchParams();
  const q = useGet<News[]>('/announcements', { every: 60_000 });
  const old = (a: News) => a.over || !!a.withdrawnAt, now = q.data?.filter((a) => !old(a)) ?? [], before = q.data?.filter(old) ?? [], tab = params.get('show') === 'old' && before.length ? 'old' : 'now', rows = tab === 'old' ? before : now;
  return (
    <Page title="Announcements" intro={sends ? 'News for families and staff. You see who has opened each one.' : 'News from the school.'} action={sends && <Button onClick={() => setParams({ new: '1' })}><Megaphone className="size-4" aria-hidden />New announcement</Button>}>
      {!q.data ? (q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={5} />) : <>
        {before.length > 0 && <Tabs tabs={[{ id: 'now', label: 'Now' }, { id: 'old', label: 'Older' }]} value={tab} onChange={(show) => setParams({ show }, { replace: true })} />}
        <Card flush>{rows.length ? <ul className="divide-y divide-line">{rows.map((a) => (
          <li key={a.id}><Link to={`/announcements/${a.id}`} className="flex items-start gap-4 px-4 py-3.5 hover:bg-page sm:px-5">
            <span className={`mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl max-sm:hidden ${a.isNew ? 'bg-brand text-on-brand' : 'bg-brand-ink/8 text-brand-ink'}`}><Megaphone className="size-5" aria-hidden /></span>
            <span className="min-w-0 flex-1"><span className={a.isNew ? 'font-bold' : 'font-semibold'}>{a.title}</span>{a.isNew && <> <Badge tone="gold">New</Badge></>}{a.withdrawnAt && <> <Badge tone="red">Taken back</Badge></>}
              <span className="line-clamp-2 break-words">{a.start}</span>
              <span className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-soft"><span>{showTime(a.createdAt)}</span><span>{a.sentBy}</span>{sends && <span className="truncate">To {goesTo(a)}</span>}{a.fileCount > 0 && <span className="inline-flex items-center gap-1"><Paperclip className="size-3.5" aria-hidden />{plural(a.fileCount, 'file')}</span>}{sends && <span>Opened by {a.seen}</span>}</span></span>
            <ChevronRight className="mt-3 size-4 shrink-0 text-soft" aria-hidden /></Link></li>))}</ul> : <p className="px-5 py-8 text-center text-soft">{sends ? 'Nothing to show yet. Send the first announcement.' : 'No announcements at the moment.'}</p>}</Card>
      </>}
      {params.has('new') && sends && <Write onClose={() => setParams({}, { replace: true })} />}
    </Page>
  );
}

function Write({ onClose }: { onClose: () => void }) {
  const go = useNavigate();
  const [audience, setAudience] = useState<Audience>('ALL'), [classIds, setClasses] = useState<string[]>([]), [studentIds, setStudents] = useState<string[]>([]), [staffToo, setStaff] = useState(false), [email, setEmail] = useState(false), [files, setFiles] = useState<File[]>([]);
  const classes = useGet<SchoolClass[]>('/school/classes', { enabled: audience === 'CLASSES' }).data?.filter((c) => c.isActive);
  const send = useSend(async (v: Record<string, string>) => {
    const { id, people } = await api<{ id: string; people: number }>('POST', '/announcements', { title: v.title, body: v.body, expiresOn: v.expiresOn || null, audience, classIds, studentIds, staffToo, email });
    // It has gone out already. A file that fails can be added again on its page.
    try { for (const f of files) await sendFile(`/announcements/${id}/files`, f); return { id, people, problem: null }; } catch (e) { return { id, people, problem: e instanceof Error ? e.message : 'The files could not be added.' }; }
  }, ({ id, people, problem }) => { toast(problem ? `Sent, but without the file. ${problem}` : `Sent to ${plural(people, 'person', 'people')}.`, !!problem); void go(`/announcements/${id}`, { replace: true }); });
  const e = fieldErrors(send.error);
  return (
    <Dialog title="New announcement" wide onClose={onClose}>
      <form className="space-y-4" onSubmit={(x) => { x.preventDefault(); send.mutate(formValues(x.currentTarget)); }}>
        <Field label="Title" name="title" required maxLength={120} autoComplete="off" error={e.title} hint="This is what shows on the phone." />
        <TextArea label="Message" name="body" required rows={7} maxLength={5000} error={e.body} />
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Select label="For" value={audience} onChange={(x) => setAudience(x.target.value as Audience)}>{(Object.keys(AUDIENCES) as Audience[]).map((a) => <option key={a} value={a}>{AUDIENCES[a]}</option>)}</Select>
          <Field label="Show until (optional)" name="expiresOn" type="date" min={today()} error={e.expiresOn} hint="After this day it leaves the home screen." />
        </div>
        {audience === 'CLASSES' && (classes ? <Checks legend="Classes" value={classIds} onChange={setClasses} error={e.classIds} options={classes.map((c) => ({ value: c.id, label: c.name }))} /> : <Skeleton rows={2} />)}
        {audience === 'STUDENTS' && <PickStudents value={studentIds} onChange={setStudents} error={e.studentIds} />}
        <Field label="Files (optional)" type="file" multiple accept={ACCEPT} hint={`A letter, a schedule, a photo. Up to ${FILE_LIMIT.count} files of 5 MB.`} error={files.length > FILE_LIMIT.count ? `Choose up to ${FILE_LIMIT.count} files` : undefined} onChange={(x) => setFiles([...(x.target.files ?? [])])} />
        <div className="grid gap-2 sm:grid-cols-2"><Tick label="All staff get it too" checked={staffToo} onChange={(x) => setStaff(x.target.checked)} /><Tick label="Send it by email as well" hint="To everyone who has emails switched on." checked={email} onChange={(x) => setEmail(x.target.checked)} /></div>
        <ErrorNote error={send.error} /><Button type="submit" busy={send.isPending} disabled={files.length > FILE_LIMIT.count}>Send now</Button>
      </form>
    </Dialog>
  );
}

/** Typing finds a student, choosing one puts the name above the box. */
function PickStudents({ value, onChange, error }: { value: string[]; onChange: (v: string[]) => void; error?: string }) {
  const [find, setFind] = useState('');
  const all = useGet<Student[]>('/students').data ?? [], words = find.trim().toLowerCase();
  const found = words.length < 2 ? [] : all.filter((s) => s.status === 'ACTIVE' && !value.includes(s.id) && `${s.fullName} ${s.admissionNo}`.toLowerCase().includes(words)).slice(0, 6);
  return (
    <fieldset className="space-y-2"><legend className="mb-1.5 text-sm font-semibold">Students</legend>
      {value.length > 0 && <ul className="flex flex-wrap gap-2">{value.map((id) => <li key={id}><button type="button" onClick={() => onChange(value.filter((x) => x !== id))} className="min-h-11 rounded-full border border-brand-ink bg-page px-4 text-sm font-medium lg:min-h-9">{all.find((s) => s.id === id)?.fullName} <span aria-hidden>×</span><span className="sr-only">, remove</span></button></li>)}</ul>}
      <input type="search" aria-label="Find a student to add" placeholder="Type a name" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (found[0]) { onChange([...value, found[0].id]); setFind(''); } } }} className={`${inputStyle} ${error ? 'border-danger' : 'border-line'}`} />
      {words.length > 1 && <ul className="rounded-xl border border-line">{found.length ? found.map((s) => <li key={s.id}><button type="button" onClick={() => { onChange([...value, s.id]); setFind(''); }} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 text-left text-sm hover:bg-page"><span className="font-medium">{s.fullName}</span><span className="text-soft">{s.class?.name ?? 'No class'}</span></button></li>) : <li className="px-3 py-2.5 text-sm text-soft">No student matches.</li>}</ul>}
      {error && <p className="text-sm text-danger">{error}</p>}
    </fieldset>
  );
}

export function AnnouncementPage() {
  const { id } = useParams(), { can } = useCurrent(), sends = can('announcements.send');
  const q = useGet<Omit<News, 'isNew'> & { body: string; files: LearningFile[]; canChange: boolean }>(`/announcements/${id}`), a = q.data;
  const [edit, setEdit] = useState(false);
  const back = useSend(() => api('POST', `/announcements/${id}/withdraw`), () => toast('Taken back. Nobody sees it any more.'));
  const top = <Link to="/announcements" className={`${linkStyle} inline-block`}>All announcements</Link>;
  if (!a) return <div className="space-y-3">{top}{q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />}</div>;
  return (
    <div className="space-y-5">{top}
      <Page title={a.title} intro={<>{a.sentBy}, {showTime(a.createdAt)}{a.changedAt && `. Changed ${showTime(a.changedAt)}`}</>} action={a.withdrawnAt ? <Badge tone="red">Taken back {showDate(a.withdrawnAt)}</Badge> : a.canChange && <Menu label="Change" items={[{ label: 'Change the text', onClick: () => setEdit(true) }, { label: 'Take it back', danger: true, onClick: () => { if (confirm('Take this announcement back? It disappears for everyone.')) back.mutate(); } }]} />}>
        <ErrorNote error={back.error} />
        <div className={sends ? 'grid items-start gap-4 lg:grid-cols-[1fr_22rem] xl:gap-6' : 'max-w-3xl'}>
          <Card><div className="space-y-5"><Prose>{a.body}</Prose>{a.canChange ? <EditFiles files={a.files} path={`/announcements/${a.id}/files`} /> : <Files files={a.files} />}{a.expiresOn && <p className="text-sm text-soft">{a.over ? 'Was shown' : 'Shown'} until {showDate(a.expiresOn)}</p>}</div></Card>
          {sends && <Readers id={a.id} to={goesTo({ ...a, isNew: false })} />}
        </div>
      </Page>
      {edit && <FormDialog title="Change the announcement" onClose={() => setEdit(false)} done="Changed." send={(v) => api('PUT', `/announcements/${a.id}`, { title: v.title, body: v.body, expiresOn: v.expiresOn || null, tell: v.tell === 'on' })}>{(e) => <>
        <Field label="Title" name="title" required maxLength={120} defaultValue={a.title} error={e.title} /><TextArea label="Message" name="body" required rows={7} maxLength={5000} defaultValue={a.body} error={e.body} />
        <Field label="Show until (optional)" name="expiresOn" type="date" defaultValue={a.expiresOn ?? ''} error={e.expiresOn} /><Tick label="Tell everyone that it changed" hint="Good for a new time or place. Not needed for a typing mistake." name="tell" /></>}</FormDialog>}
    </div>
  );
}

type Reader = { id: string; fullName: string; staff: boolean; children: string[]; at: string | null };
function Readers({ id, to }: { id: string; to: string }) {
  const q = useGet<Reader[]>(`/announcements/${id}/readers`, { every: 60_000 }), [tab, setTab] = useState<'no' | 'yes'>('no'), [all, setAll] = useState(false), d = q.data;
  if (!d) return <Card title="Who has opened it">{q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={3} />}</Card>;
  const yes = d.filter((r) => r.at), no = d.filter((r) => !r.at), rows = tab === 'no' ? no : yes;
  return (
    <Card title="Who has opened it"><div className="space-y-4"><p className="text-sm text-soft">Sent to {to}</p>
      <Meter n={yes.length} of={d.length}>people with an account</Meter>
      <Tabs label="People" value={tab} onChange={(t) => { setTab(t); setAll(false); }} tabs={[{ id: 'no', label: `Not yet (${no.length})` }, { id: 'yes', label: `Opened (${yes.length})` }]} />
      {rows.length ? <ul className="space-y-2.5">{(all ? rows : rows.slice(0, 12)).map((r) => <li key={r.id} className="text-sm"><span className="font-medium">{r.fullName}</span>{r.staff && !r.children.length && <span className="text-soft">, staff</span>}<span className="block text-soft">{[r.children.join(', '), r.at && showTime(r.at)].filter(Boolean).join(' · ')}</span></li>)}</ul> : <p className="text-sm text-soft">{tab === 'no' ? 'Everyone has opened it.' : 'Nobody yet.'}</p>}
      {!all && rows.length > 12 && <button type="button" className={`${linkStyle} text-sm`} onClick={() => setAll(true)}>Show all {rows.length}</button>}</div></Card>
  );
}
