import { formatAdmissionNo, GRADE_TYPES, type GradeType } from '@hankra/shared';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, useCurrent, useGet, useSend, type SchoolClass, type Term, type Year } from '../api';
import { Badge, Button, Card, Dialog, ErrorNote, Field, fieldErrors, formValues, linkStyle, Loaded, Section, Select, showDate, Skeleton } from '../ui';
import { toast } from '../state';

/** The menu beside it chooses the part, so that each has its own address. */
export function SchoolSetup() {
  const part = useSearchParams()[0].get('part');
  if (part === 'years') return <Years />;
  if (part === 'classes') return <Named key="c" path="/school/classes" noun="class" plural="Classes" extra="level" />;
  if (part === 'subjects') return <Named key="s" path="/school/subjects" noun="subject" plural="Subjects" extra="code" />;
  if (part === 'departments') return <Named key="d" path="/school/departments" noun="department" plural="Departments" />;
  return <><Profile /><AdmissionNumbers /></>;
}

type ProfileData = Record<'name' | 'motto' | 'address' | 'ghanaPostGps' | 'phone' | 'email', string | null>;
function Profile() {
  const { can } = useCurrent();
  const profile = useGet<ProfileData>('/school');
  const save = useSend((v: object) => api('PUT', '/school', v), () => toast('Profile saved.'));
  if (!profile.data) return profile.error ? <ErrorNote error={profile.error} /> : <Skeleton />;
  const errors = fieldErrors(save.error);
  const field = (name: keyof ProfileData, label: string, type = 'text') =>
    <Field label={label} name={name} type={type} defaultValue={profile.data[name] ?? ''} error={errors[name]} required={name === 'name'} />;
  return (
    <Card title="Profile">
      <form className="max-w-4xl space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(formValues(e.currentTarget)); }}>
        <fieldset disabled={!can('school.manage')} className="grid gap-4 sm:grid-cols-2">
          {field('name', 'School name')}{field('motto', 'Motto')}{field('address', 'Address')}{field('ghanaPostGps', 'GhanaPost GPS address')}{field('phone', 'Phone', 'tel')}{field('email', 'Email', 'email')}
        </fieldset>
        <ErrorNote error={save.error} />
        {can('school.manage') && <Button type="submit" busy={save.isPending}>Save profile</Button>}
      </form>
    </Card>
  );
}

type Numbering = { admissionPrefix: string; admissionDigits: number; admissionNext: number };
function AdmissionNumbers() {
  const { can } = useCurrent();
  const school = useGet<Numbering>('/school');
  if (!can('school.manage') || !school.data) return null;
  return <NumberingForm key={JSON.stringify([school.data.admissionPrefix, school.data.admissionDigits, school.data.admissionNext])} saved={school.data} />;
}
function NumberingForm({ saved }: { saved: Numbering }) {
  const [v, setV] = useState({ admissionPrefix: saved.admissionPrefix, admissionDigits: String(saved.admissionDigits), admissionNext: String(saved.admissionNext) });
  const save = useSend(() => api('PUT', '/school/admission-numbers', v), () => toast('Admission numbers saved.'));
  const errors = fieldErrors(save.error);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <Card title="Admission numbers">
      <form className="max-w-xl space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <p className="text-soft">New students get the next number automatically. Existing numbers never change.</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Starts with" value={v.admissionPrefix} onChange={set('admissionPrefix')} error={errors.admissionPrefix} maxLength={16} hint="{YEAR} or {YY} adds the year." />
          <Field label="Digits" type="number" min={1} max={8} value={v.admissionDigits} onChange={set('admissionDigits')} error={errors.admissionDigits} required />
          <Field label="Next number" type="number" min={1} value={v.admissionNext} onChange={set('admissionNext')} error={errors.admissionNext} required />
        </div>
        <p>The next student will be <strong>{formatAdmissionNo({ admissionPrefix: v.admissionPrefix, admissionDigits: Math.min(8, Number(v.admissionDigits) || 1) }, Number(v.admissionNext) || 1)}</strong></p>
        <ErrorNote error={save.error} />
        <Button type="submit" busy={save.isPending}>Save numbering</Button>
      </form>
    </Card>
  );
}

function EditDialog({ title, onClose, save, children }: { title: string; onClose: () => void; save: (v: Record<string, string>) => Promise<unknown>; children: (errors: Record<string, string>) => ReactNode }) {
  const send = useSend(save, () => { toast('Saved.'); onClose(); });
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send.mutate(formValues(e.currentTarget)); }}>
        <ErrorNote error={send.error} />
        {children(fieldErrors(send.error))}
        <Button type="submit" busy={send.isPending}>Save</Button>
      </form>
    </Dialog>
  );
}

type Period = { title: string; method: 'POST' | 'PUT'; path: string; row?: Term };
function Years() {
  const { can } = useCurrent();
  const edit = can('academics.manage');
  const years = useGet<Year[]>('/school/years');
  const [open, setOpen] = useState<Period | null>(null);
  const current = useSend((id: string) => api('POST', `/school/terms/${id}/current`), () => toast('Current term changed.'));
  return (
    <Section title="Years and terms" action={edit && <Button onClick={() => setOpen({ title: 'Add academic year', method: 'POST', path: '/school/years' })}>Add academic year</Button>}>
      <ErrorNote error={current.error} />
      <Loaded query={years} empty="No academic years yet.">{(rows) => rows.map((y) => (
        <Card key={y.id} flush title={<>{y.name} {y.isCurrent && <Badge tone="green">Current</Badge>}<span className="block font-sans text-sm font-normal tracking-normal text-soft">{showDate(y.startsOn)} to {showDate(y.endsOn)}</span></>}
          action={edit && <span className="flex gap-2">
            <Button look="secondary" onClick={() => setOpen({ title: `Edit ${y.name}`, method: 'PUT', path: `/school/years/${y.id}`, row: y })}>Edit</Button>
            <Button look="secondary" onClick={() => setOpen({ title: `Add term to ${y.name}`, method: 'POST', path: `/school/years/${y.id}/terms` })}>Add term</Button>
          </span>}>
          {y.terms.length ? <ul className="divide-y divide-line">{y.terms.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <div className="flex-1"><p className="font-semibold">{t.name} {t.isCurrent && <Badge tone="green">Current</Badge>}</p><p className="text-sm text-soft">{showDate(t.startsOn)} to {showDate(t.endsOn)}</p></div>
              {edit && !t.isCurrent && <Button look="secondary" busy={current.isPending} onClick={() => current.mutate(t.id)}>Make current</Button>}
              {edit && <Button look="secondary" aria-label={`Edit ${t.name}`} onClick={() => setOpen({ title: `Edit ${t.name}`, method: 'PUT', path: `/school/terms/${t.id}`, row: t })}>Edit</Button>}
            </li>
          ))}</ul> : <p className="px-5 py-6 text-soft">No terms yet.</p>}
        </Card>
      ))}</Loaded>
      {open && <EditDialog title={open.title} onClose={() => setOpen(null)} save={(v) => api(open.method, open.path, v)}>{(errors) => <>
        <Field label="Name" name="name" defaultValue={open.row?.name} required error={errors.name} />
        <Field label="First day" name="startsOn" type="date" defaultValue={open.row?.startsOn} required error={errors.startsOn} />
        <Field label="Last day" name="endsOn" type="date" defaultValue={open.row?.endsOn} required error={errors.endsOn} />
      </>}</EditDialog>}
    </Section>
  );
}

type Row = { id: string; name: string; isActive: boolean; code?: string | null; gradeType?: GradeType } & Partial<Pick<SchoolClass, 'level' | 'teachers'>>;
function Named({ path, noun, plural, extra }: { path: string; noun: string; plural: string; extra?: 'level' | 'code' }) {
  const { can } = useCurrent();
  const edit = can('academics.manage');
  const list = useGet<Row[]>(path);
  const [open, setOpen] = useState<Row | 'new' | null>(null);
  const row = open === 'new' ? undefined : (open ?? undefined);
  const nextLevel = Math.max(-1, ...(list.data ?? []).map((r) => r.level ?? 0)) + 1;
  return (
    <Card flush title={plural} action={edit && <Button onClick={() => setOpen('new')}>Add {noun}</Button>}>
      <Loaded query={list} empty={`No ${plural.toLowerCase()} yet.`}>{(rows) => (
        <ul className="divide-y divide-line">{rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <div className="flex-1"><p className="font-semibold">{r.teachers ? <Link to={`/classes/${r.id}`} className={linkStyle}>{r.name}</Link> : r.name} {r.code && <span className="font-normal text-soft">{r.code}</span>}</p>
              {r.teachers && <p className="text-sm text-soft">{r.teachers.length ? r.teachers.join(', ') : 'No teacher assigned'}</p>}</div>
            {r.gradeType === 'RATING' && <Badge>Rated in words</Badge>}{!r.isActive && <Badge>Not in use</Badge>}
            {edit && <Button look="secondary" aria-label={`Edit ${r.name}`} onClick={() => setOpen(r)}>Edit</Button>}
          </li>
        ))}</ul>
      )}</Loaded>
      {open && <EditDialog title={row ? `Edit ${row.name}` : `Add ${noun}`} onClose={() => setOpen(null)}
        save={({ isActive, ...v }) => api(row ? 'PUT' : 'POST', row ? `${path}/${row.id}` : path, { ...v, isActive: row ? isActive === 'on' : true })}>{(errors) => <>
          <Field label="Name" name="name" defaultValue={row?.name} required error={errors.name} />
          {extra === 'level' && <Field label="Position in the school" name="level" type="number" min={0} max={30} required defaultValue={row?.level ?? nextLevel} error={errors.level} hint="Lowest first. Used for ordering and, later, promotion." />}
          {extra === 'code' && <Field label="Short code (optional)" name="code" defaultValue={row?.code ?? ''} error={errors.code} />}
          {extra === 'code' && <Select label="On report cards" name="gradeType" defaultValue={row?.gradeType ?? 'SCORE'}>{Object.entries(GRADE_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}
          {row && <label className="flex min-h-11 items-center gap-3 text-sm font-medium"><input type="checkbox" name="isActive" defaultChecked={row.isActive} className="size-4 accent-brand" />In use</label>}
        </>}</EditDialog>}
    </Card>
  );
}
