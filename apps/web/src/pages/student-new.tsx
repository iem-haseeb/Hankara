import { BLOOD_GROUPS, GENOTYPES } from '@hankra/shared';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, ApiError, useCurrent, useGet, useSend, type Year } from '../api';
import { toast } from '../state';
import { ActionBar, Avatar, Button, Card, ErrorNote, Field, fieldErrors, formValues, linkStyle, Page, Select, TextArea, Tick } from '../ui';
import { facePhoto } from './parts';
import { ClassOptions, today } from './students';

const grid = 'grid gap-4 sm:grid-cols-2';
const MEDICAL = ['allergies', 'conditions', 'medication', 'dietaryNeeds', 'bloodGroup', 'genotype', 'doctorName', 'doctorPhone'];

/** Everything the office asks for at the desk, on one page. Only the name is needed to save. */
export function RegisterStudent() {
  const { can } = useCurrent();
  const go = useNavigate();
  const [people, setPeople] = useState([0]);
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [made, setMade] = useState<{ id: string } | null>(null);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);
  const years = useGet<Year[]>('/school/years').data?.filter((y) => y.endsOn >= today()).sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  const now = years?.find((y) => y.isCurrent);
  const [yearId, setYear] = useState<string>();
  const chosen = years?.find((y) => y.id === (yearId ?? now?.id));
  const ahead = !!chosen && !!now && chosen.startsOn > now.startsOn;

  const send = useSend(async ({ v, again }: { v: Record<string, string>; again: boolean }) => {
    const contacts = people.filter((i) => v[`c${i}.fullName`]?.trim() || v[`c${i}.phone`]?.trim()).map((i) => ({
      ...Object.fromEntries(['fullName', 'relationship', 'phone', 'altPhone', 'email'].map((k) => [k, v[`c${i}.${k}`]])), ...Object.fromEntries(['isEmergency', 'livesWith', 'mayCollect'].map((k) => [k, !!v[`c${i}.${k}`]])),
    }));
    const { id, admissionNo } = await api<{ id: string; admissionNo: string }>('POST', '/students', { ...v, contacts, confirmDuplicate: again });
    setMade({ id });
    // The student is saved. If one of these fails, it can be added on the student's page.
    const extra: string[] = [];
    if (photo) await facePhoto(photo.file).then((b) => api('PUT', `/students/${id}/photo`, b)).catch(() => extra.push('the photo'));
    const medical = Object.fromEntries(MEDICAL.map((k) => [k, v[k] ?? '']));
    if (Object.values(medical).some((x) => x.trim())) await api('PUT', `/students/${id}/medical`, medical).catch(() => extra.push('the medical information'));
    return { id, admissionNo, extra };
  }, (r) => {
    toast(r.extra.length ? `Saved with number ${r.admissionNo}, but ${r.extra.join(' and ')} could not be saved. Add it here.` : `Registered with number ${r.admissionNo}.`, r.extra.length > 0);
    void go(`/students/${r.id}`);
  });
  const e = fieldErrors(send.error);
  const duplicate = send.error instanceof ApiError && send.error.code === 'POSSIBLE_DUPLICATE';
  /** Contact errors come back by position, and empty rows are never sent. */
  const at = (i: number, key: string) => e[`contacts.${people.indexOf(i)}.${key}`];

  return (
    <Page title="Register a student" intro="Only the name is needed to start. Everything else can be added later." action={<Link to="/students" className={linkStyle}>Back to students</Link>}>
      <form className="space-y-4" onSubmit={(x) => { x.preventDefault(); if (!made) send.mutate({ v: formValues(x.currentTarget), again: duplicate }); }}>
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <Card title="Child"><div className="space-y-4">
            <div className="flex items-center gap-4">
              <Avatar name="New student" photo={photo?.url} large />
              <label className="inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-line px-4 font-semibold focus-within:outline-2 focus-within:outline-focus hover:bg-page">{photo ? 'Change photo' : 'Add photo'}
                <input type="file" accept="image/*" aria-label="Photo" className="sr-only" onChange={(x) => { const f = x.target.files?.[0]; if (f) setPhoto({ file: f, url: URL.createObjectURL(f) }); }} /></label>
              {photo && <Button look="secondary" onClick={() => setPhoto(null)}>Remove</Button>}
            </div>
            <Field label="Full name" name="fullName" required maxLength={120} autoComplete="off" error={e.fullName} />
            <div className={grid}>
              <Field label="Known as" name="preferredName" maxLength={60} error={e.preferredName} />
              <Select label="Gender" name="sex"><option value="">Not recorded</option><option value="FEMALE">Female</option><option value="MALE">Male</option></Select>
              <Field label="Date of birth" name="dateOfBirth" type="date" max={today()} error={e.dateOfBirth} />
              <Field label="GhanaPost GPS" name="ghanaPostGps" maxLength={20} placeholder="GD-123-4567" error={e.ghanaPostGps} />
            </div>
            <TextArea label="Home address" name="address" maxLength={300} error={e.address} />
          </div></Card>

          <Card title="School"><div className="space-y-4">
            <div className={grid}>
              {!!years?.length && <Select label="School year" name="yearId" value={yearId ?? now?.id ?? ''} onChange={(x) => setYear(x.target.value)}>{!now && <option value="">Not set</option>}{years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.isCurrent ? ' (now)' : ''}</option>)}</Select>}
              <Select label="Class" name="classId"><ClassOptions empty="No class yet" /></Select>
              <Field label="Admission date" name="admittedOn" type="date" defaultValue={today()} error={e.admittedOn} />
              <Field label="Admission number" name="admissionNo" maxLength={30} error={e.admissionNo} hint="Leave empty to get the next number." />
            </div>
            {ahead && <p className="rounded-xl bg-page px-3 py-2.5 text-sm">Not in a class list yet. The student joins this class when New school year is run for {chosen.name}.</p>}
            <Field label="Previous school" name="previousSchool" maxLength={160} error={e.previousSchool} hint="Leave empty if this is their first school." />
          </div></Card>

          {people.map((i, n) => (
            <Card key={i} title={n ? `Another contact` : 'Parent or guardian'} action={n > 0 && <Button look="secondary" onClick={() => setPeople(people.filter((p) => p !== i))}>Remove</Button>}><div className="space-y-4">
              <div className={grid}>
                <Field label="Full name" name={`c${i}.fullName`} maxLength={120} autoComplete="off" error={at(i, 'fullName')} />
                <Field label="Relationship" name={`c${i}.relationship`} maxLength={40} placeholder="Mother, father, aunt" error={at(i, 'relationship')} />
                <Field label="Phone" name={`c${i}.phone`} type="tel" autoComplete="off" placeholder="024 412 3456" error={at(i, 'phone')} />
                <Field label="Other phone" name={`c${i}.altPhone`} type="tel" autoComplete="off" error={at(i, 'altPhone')} />
              </div>
              <Field label="Email" name={`c${i}.email`} type="email" autoComplete="off" error={at(i, 'email')} hint="Needed only for access to the app." />
              <div className="grid gap-2 sm:grid-cols-3"><Tick name={`c${i}.isEmergency`} label="Emergency" defaultChecked /><Tick name={`c${i}.livesWith`} label="Lives with" defaultChecked={!n} /><Tick name={`c${i}.mayCollect`} label="May collect" defaultChecked={!n} /></div>
              {n === people.length - 1 && n < 3 && <Button look="secondary" onClick={() => setPeople([...people, Math.max(...people) + 1])}>Add another contact</Button>}
            </div></Card>
          ))}

          {can('students.medical.manage') && <Card title="Medical"><div className="space-y-4">
            <p className="text-sm text-soft">Restricted. Only the office, the Headteacher, the Safeguarding Lead and the child’s own parents can open it.</p>
            <div className={grid}>
              <Field label="Allergies" name="allergies" maxLength={1000} error={e.allergies} /><Field label="Conditions" name="conditions" maxLength={1000} error={e.conditions} />
              <Field label="Medication" name="medication" maxLength={1000} error={e.medication} /><Field label="Dietary needs" name="dietaryNeeds" maxLength={1000} error={e.dietaryNeeds} />
              <Select label="Blood group" name="bloodGroup"><option value="">Not known</option>{BLOOD_GROUPS.map((b) => <option key={b}>{b}</option>)}</Select>
              <Select label="Genotype" name="genotype"><option value="">Not known</option>{GENOTYPES.map((g) => <option key={g}>{g}</option>)}</Select>
              <Field label="Doctor" name="doctorName" maxLength={120} /><Field label="Doctor’s phone" name="doctorPhone" type="tel" autoComplete="off" />
            </div>
          </div></Card>}
        </div>
        <ErrorNote error={send.error} />
        <ActionBar><span className="text-sm text-soft max-sm:hidden">Birth certificate and other papers go on the student’s page.</span><Button type="submit" className="max-sm:w-full" busy={send.isPending || !!made}>{duplicate ? 'Yes, this is a different child' : 'Register student'}</Button></ActionBar>
      </form>
    </Page>
  );
}
