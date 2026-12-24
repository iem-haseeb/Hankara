import { showPhone } from '@hankra/shared';
import { CalendarPlus, Download, Upload, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { download, photoUrl, useCurrent, useGet, useSend, type SchoolClass, type Student, type StudentStatus } from '../api';
import { toast } from '../state';
import { Avatar, Badge, Button, Card, Dialog, ErrorNote, formValues, linkStyle, ListHead, Loaded, Menu, Page, Select, Tick } from '../ui';

const PAGE = 25;
export const STATUS: Record<StudentStatus, string> = { ACTIVE: 'Current', WITHDRAWN: 'Withdrawn', TRANSFERRED: 'Transferred', GRADUATED: 'Graduated' };
export const today = () => new Date().toISOString().slice(0, 10);
const pick = 'min-h-11 lg:min-h-10 min-w-0 rounded-xl border border-line bg-surface px-3 text-sm';
/** Search and filters above a list. On a phone the search takes a whole line. */
export const toolbar = 'grid grid-cols-2 gap-2 sm:flex sm:flex-wrap';

export function Students() {
  const { can } = useCurrent();
  const all = can('students.view.all');
  const students = useGet<Student[]>('/students');
  const [dialog, setDialog] = useState<'export' | null>(null);
  // Kept in the address, so Back returns to the same list.
  const [params, setParams] = useSearchParams();
  const [limit, setLimit] = useState(PAGE);
  const get = (k: string) => params.get(k) ?? '';
  const set = (k: string, v: string) => { setLimit(PAGE); setParams((p) => { if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true }); };
  const [q, className, show] = [get('q').trim().toLowerCase(), get('class'), get('show')];
  const parentOnly = !all && !can('students.view.assigned');
  const list = students.data && { data: students.data.filter((s) => parentOnly || (show === 'left') === (s.status !== 'ACTIVE')), error: null, refetch: students.refetch };
  return (
    <Page title={all ? 'Students' : parentOnly ? 'My children' : 'My students'}
      intro={all ? undefined : parentOnly ? 'Children the school has linked to your account.' : 'Students in the classes assigned to you.'}
      action={<div className="flex gap-2">
        <Menu items={[can('students.export') && { label: 'Export to Excel', icon: <Download className="size-4" aria-hidden />, onClick: () => setDialog('export') }, can('students.manage') && { label: 'Import a list', icon: <Upload className="size-4" aria-hidden />, to: '/students/import' }, can('students.manage') && { label: 'New school year', icon: <CalendarPlus className="size-4" aria-hidden />, to: '/students/new-year' }]} />
        {can('students.manage') && <Link to="/students/new" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-strong lg:min-h-10"><UserPlus className="size-4" aria-hidden />Register student</Link>}
      </div>}>
      {!parentOnly && <div className={toolbar}>
        <input type="search" aria-label="Search students" placeholder={all ? 'Name, number or contact' : 'Name or number'} value={get('q')} onChange={(e) => set('q', e.target.value)} className={`${pick} max-sm:col-span-2 sm:w-80`} />
        <select aria-label="Class" value={className} onChange={(e) => set('class', e.target.value)} className={`${pick} ${all ? '' : 'max-sm:col-span-2'}`}><option value="">Any class</option>{[...new Set((list?.data ?? []).map((s) => s.class?.name ?? 'none'))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((c) => <option key={c} value={c}>{c === 'none' ? 'No class' : c}</option>)}</select>
        {all && <select aria-label="Show" value={show} onChange={(e) => set('show', e.target.value)} className={pick}><option value="">Current students</option><option value="nocontact">Nobody to call</option>{can('students.documents.view') && <option value="nodocuments">Documents missing</option>}<option value="left">Left the school</option></select>}
      </div>}
      <Card flush>
        <Loaded query={list ?? students} empty={show === 'left' ? 'Nobody has left yet.' : all ? 'No students yet. Register one, or import a list from Excel.' : parentOnly ? 'No children are linked to your account. Contact the school office.' : 'You have no classes assigned yet.'}>{(rows) => {
          const found = rows.filter((s) => (!className || (s.class?.name ?? 'none') === className) && (show !== 'nocontact' || !s.contact) && (show !== 'nodocuments' || !!s.missingDocuments)
            && (!q || `${s.fullName} ${s.preferredName ?? ''} ${s.admissionNo} ${s.class?.name ?? ''} ${s.contact?.fullName ?? ''} ${s.contact?.phone ? showPhone(s.contact.phone).replaceAll(' ', '') : ''}`.toLowerCase().includes(/^[\d ]+$/.test(q) ? q.replaceAll(' ', '') : q)));
          const shown = found.slice(0, limit), cols = all ? 'md:grid-cols-[1.3fr_7rem_8rem_1.2fr]' : 'md:grid-cols-[1fr_9rem_9rem]';
          return shown.length ? <><ListHead cols={cols} names={['Student', 'Number', 'Class', ...(all ? ['Who to call'] : [])]} /><ul className="divide-y divide-line">{shown.map((s) => (
            <li key={s.id}><Link to={`/students/${s.id}`} className={`grid grid-cols-[1fr_auto] items-center gap-x-4 px-4 py-2.5 hover:bg-page sm:px-5 ${cols}`}>
              <span className="flex min-w-0 items-center gap-3"><Avatar name={s.fullName} photo={photoUrl(s)} /><span className="min-w-0"><span className="block font-semibold">{s.fullName}</span><span className="block text-sm text-soft md:hidden">{s.admissionNo}</span></span></span>
              <span className="text-sm tabular-nums text-soft max-md:hidden">{s.admissionNo}</span>
              <span className="text-sm">{s.status !== 'ACTIVE' ? <Badge>{STATUS[s.status]}</Badge> : s.class?.name ?? <Badge tone="gold">No class</Badge>}</span>
              {all && <span className="min-w-0 text-sm text-soft max-md:hidden">{s.contact ? <><span className="text-ink">{s.contact.fullName}</span>, {s.contact.relationship.toLowerCase()}{s.contact.phone && <span className="block tabular-nums">{showPhone(s.contact.phone)}</span>}</> : <span className="text-danger">Nobody to call</span>}</span>}
            </Link></li>
          ))}</ul><div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm text-soft sm:px-5"><span>{shown.length} of {found.length} {found.length === 1 ? 'student' : 'students'}</span>{found.length > limit && <Button look="secondary" onClick={() => setLimit(limit + PAGE)}>Show more</Button>}</div></> : <p className="px-5 py-8 text-center text-soft">No student matches.</p>;
        }}</Loaded>
      </Card>
      {dialog === 'export' && <Export onClose={() => setDialog(null)} />}
    </Page>
  );
}

export function ClassOptions({ empty }: { empty: string }) {
  const classes = useGet<SchoolClass[]>('/school/classes');
  return <><option value="">{empty}</option>{classes.data?.filter((c) => c.isActive).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</>;
}

function Export({ onClose }: { onClose: () => void }) {
  const { can } = useCurrent();
  const send = useSend(async (v: Record<string, string>) => {
    const p = new URLSearchParams({ format: v.format!, who: v.who!, medical: v.medical ? '1' : '0' });
    if (v.classId) p.set('classId', v.classId);
    await download(`/students/export?${p}`);
  }, () => { toast('Student list downloaded.'); onClose(); });
  return (
    <Dialog title="Export students" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send.mutate(formValues(e.currentTarget)); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Who" name="who"><option value="current">Current students</option><option value="left">Students who left</option><option value="all">Everyone</option></Select>
          <Select label="Class" name="classId"><ClassOptions empty="All classes" /></Select>
          <Select label="File type" name="format"><option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV</option></Select>
        </div>
        {can('students.medical.view') && <Tick name="medical" value="1" label="Include medical information" />}
        <p className="text-sm text-soft">The file holds personal details of children and families. Keep it safe, and delete it when you are done. Downloads are recorded in the activity log.</p>
        <ErrorNote error={send.error} />
        <Button type="submit" busy={send.isPending}>Download</Button>
      </form>
    </Dialog>
  );
}
export const Back = () => <Link to="/students" className={`${linkStyle} inline-flex min-h-11 items-center text-sm`}>All students</Link>;
