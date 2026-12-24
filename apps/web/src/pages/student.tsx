import { BLOOD_GROUPS, GENOTYPES, showPhone } from '@hankra/shared';
import { useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, ApiError, photoUrl, useCurrent, useGet, useSend, type Bus, type Person, type StudentContact, type StudentRecord } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, Dialog, ErrorNote, Field, linkStyle, Loaded, Menu, Select, showDate, Skeleton, Tabs, TextArea, Tick } from '../ui';
import { AttendanceCard, type ChildAttendance } from './attendance-parts';
import { Documents } from './documents';
import { FeeAccount } from './fees';
import { ChildWork } from './homework';
import { Facts, FormDialog, Photo } from './parts';
import { CardList, type CardBrief } from './results-parts';
import { StudentAccount } from './student-account';
import { StudentProgress } from './progress';
import { StudentBus } from './transport';
import { Back, ClassOptions, STATUS, today } from './students';

type Open = 'details' | 'class' | 'leave' | 'medical' | 'account' | 'contact' | StudentContact | null;

export function StudentPage() {
  const { id } = useParams();
  const { can, me } = useCurrent();
  const query = useGet<StudentRecord>(`/students/${id}`);
  const [open, setOpen] = useState<Open>(null);
  const [params, setParams] = useSearchParams();
  const s = query.data;
  // A teacher who is also a parent sees fees for their own child only. The server says which.
  const family = can('students.view.children') && !can('fees.view');
  const mine = useGet(`/fees/students/${id}`, { enabled: family });
  const bus = useGet<{ bus: Bus | null }>(`/transport/students/${id}`);
  if (!s) return <div className="space-y-4">{!me.studentId && <Back />}{query.error ? <ErrorNote error={query.error} /> : <Skeleton rows={6} />}</div>;
  const manage = can('students.manage');
  const close = () => setOpen(null);
  const left = s.status !== 'ACTIVE';
  const learns = can('learning.teach', 'learning.view.all', 'students.view.children', 'students.view.self');
  const tabs = ([
    ['overview', 'Overview', true], ['record', 'School record', true], ['progress', 'Progress', can('results.record', 'results.approve', 'students.manage', 'students.view.children', 'students.view.self') && !left],
    ['bus', 'School bus', !!bus.data?.bus], ['fees', 'Fees', can('fees.view') || (family && !!mine.data)],
    ['files', can('students.documents.view', 'students.view.children') ? 'Documents and sign-ins' : 'Sign-in', !me.studentId], ['history', 'Admission history', !!s.office],
  ] as const).filter(([, , show]) => show).map(([id, label]) => ({ id, label }));
  const tab = tabs.find((t) => t.id === params.get('tab'))?.id ?? 'overview';
  return (
    <div className="space-y-5">
      {can('students.view.all', 'students.view.assigned') && <Back />}
      <header className="flex flex-wrap items-center gap-5">
        <Photo name={s.fullName} photo={photoUrl(s)} path={`/students/${s.id}/photo`} manage={manage} />
        <div className="min-w-48 flex-1">
          <h1 className="text-2xl break-words sm:text-[1.75rem]">{s.fullName}</h1>
          <p className="mt-1 text-soft">{s.admissionNo}{s.preferredName && ` · known as ${s.preferredName}`}</p>
          <p className="mt-2 flex flex-wrap gap-2">{left ? <Badge tone="red">{STATUS[s.status]} {s.leftOn && showDate(s.leftOn)}</Badge> : <Badge tone={s.class ? 'green' : 'gold'}>{s.class ? <Link to={`/classes/${s.class.id}`}>{s.class.name}</Link> : 'No class'}</Badge>}</p>
        </div>
        {manage && <div className="flex flex-wrap gap-2">
          <Button look="secondary" onClick={() => setOpen('details')}>Edit details</Button>
          {left ? <Button look="secondary" onClick={() => setOpen('class')}>Bring back</Button> : <Menu items={[{ label: 'Change class', onClick: () => setOpen('class') }, { label: 'Add a contact', onClick: () => setOpen('contact') }, { label: 'Record leaving', danger: true, onClick: () => setOpen('leave') }]} />}
        </div>}
      </header>
      <Tabs tabs={tabs} value={tab} onChange={(t) => setParams(t === 'overview' ? {} : { tab: t }, { replace: true })} label="Parts of this record" />
      {tab === 'overview' && <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <Card title="Details"><Facts rows={[
            ['Date of birth', s.dateOfBirth && `${showDate(s.dateOfBirth)} (${age(s.dateOfBirth)})`], ['Gender', s.sex && (s.sex === 'FEMALE' ? 'Female' : 'Male')],
            ['Class', left ? STATUS[s.status] : s.class?.name], ['Teacher', s.teachers.join(', ')], ['Admission date', s.admittedOn && showDate(s.admittedOn)],
            ...(s.office ? [['Previous school', s.office.previousSchool], ['Home address', s.office.address], ['GhanaPost GPS', s.office.ghanaPostGps]] as [string, ReactNode][] : []),
            ...(s.office?.siblings.length ? [['Brothers and sisters', s.office.siblings.map((x) => <Link key={x.id} to={`/students/${x.id}`} className={`${linkStyle} mr-3 inline-block`}>{x.fullName} ({x.className ?? STATUS[x.status]})</Link>)]] as [string, ReactNode][] : []),
          ]} /></Card>
          {!s.office && <Doctor s={s} onEdit={() => setOpen('medical')} />}
        </div>
        <div className="min-w-0 space-y-4">
          {s.office && <Card flush title="Family and contacts" action={manage && <Button look="secondary" onClick={() => setOpen('contact')}>Add contact</Button>}>
            {s.office.contacts.length ? <ul className="divide-y divide-line">{s.office.contacts.map((c) => <Contact key={c.id} s={s} c={c} manage={manage} onEdit={() => setOpen(c)} />)}</ul> : <p className="px-5 py-6 text-danger">Nobody to call yet.</p>}
          </Card>}
          {s.office && <Doctor s={s} onEdit={() => setOpen('medical')} />}
          {!s.office && !left && s.class && learns && <ChildWork id={s.id} brief />}
        </div>
      </div>}
      {tab === 'record' && <div className="grid items-start gap-4 xl:grid-cols-2">
        <div className="min-w-0 space-y-4"><YearByYear id={s.id} />{can('results.record', 'results.approve', 'students.manage', 'students.view.children', 'students.view.self') && <ReportCards id={s.id} />}</div>
        <div className="min-w-0 space-y-4">{can('attendance.view.all', 'attendance.record', 'students.view.children', 'students.view.self') && <Attendance id={s.id} />}{s.office && !left && s.class && learns && <ChildWork id={s.id} brief />}</div>
      </div>}
      {tab === 'progress' && <StudentProgress key={s.id} id={s.id} />}
      {tab === 'bus' && <StudentBus key={s.id} id={s.id} name={s.fullName} />}
      {tab === 'fees' && <FeeAccount key={s.id} id={s.id} />}
      {tab === 'files' && <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 empty:hidden"><Papers id={s.id} /></div>
        <div className="min-w-0 space-y-4">{s.office && <Accounts s={s} manage={manage} onLink={() => setOpen('account')} />}<StudentAccount key={s.id} id={s.id} name={s.fullName} /></div>
      </div>}
      {tab === 'history' && s.office && <Card flush title="Admission, moves and leaving">{s.office.history.length ? <ol className="divide-y divide-line">{s.office.history.map((h) => (
        <li key={h.id} className="px-5 py-3"><p className="font-medium">{happened(h)}</p><p className="text-sm text-soft">{[showDate(h.on), h.year, h.by && `recorded by ${h.by}`].filter(Boolean).join(' · ')}</p>{h.note && <p className="text-sm">{h.note}</p>}</li>
      ))}</ol> : <p className="px-5 py-6 text-soft">Nothing recorded yet.</p>}</Card>}
      {open === 'details' && <EditDetails s={s} onClose={close} />}
      {open === 'class' && <ChangeClass s={s} onClose={close} />}
      {open === 'leave' && <Leave s={s} onClose={close} />}
      {open === 'medical' && <EditMedical s={s} onClose={close} />}
      {open === 'account' && <LinkAccount s={s} onClose={close} />}
      {open === 'contact' && <EditContact s={s} onClose={close} />}
      {open && typeof open === 'object' && <EditContact s={s} c={open} onClose={close} />}
    </div>
  );
}

function Doctor({ s, onEdit }: { s: StudentRecord; onEdit: () => void }) {
  return useCurrent().can('students.medical.view', 'students.view.children') ? <Medical key={s.id} s={s} onEdit={onEdit} /> : null;
}

type YearRow = { id: string; name: string; current: boolean; upcoming: boolean; className: string | null; terms: { id: string; name: string; className: string; attendance: { here: number; marked: number; rate: number | null; low: boolean } | null; card: { id: string; average: number | null } | null }[] };
/** Every school year this child has been here, newest first. */
function YearByYear({ id }: { id: string }) {
  const q = useGet<YearRow[]>(`/students/${id}/years`);
  return (
    <Card flush title="Year by year"><Loaded query={q} empty="No school years on record yet.">{(years) => <ol className="divide-y divide-line">{years.map((y) => (
      <li key={y.id} className="px-5 py-4">
        <p className="flex flex-wrap items-center gap-2"><strong className="font-display text-lg">{y.name}</strong><span>{y.className ?? 'No class recorded'}</span>{y.current && <Badge tone="green">Now</Badge>}{y.upcoming && <Badge tone="gold">Joins then</Badge>}</p>
        {y.terms.length > 0 && <ul className="mt-1">{y.terms.map((t) => (
          <li key={t.id} className="flex min-h-11 flex-wrap items-center gap-x-5 border-t border-line py-2 text-sm first:border-0"><span className="w-28 font-semibold">{t.name}{t.className !== y.className && <span className="block font-normal text-soft">{t.className}</span>}</span>
            {t.attendance && <span className={t.attendance.low ? 'text-danger' : ''}>At school {t.attendance.rate}% <span className="text-soft">({t.attendance.here} of {t.attendance.marked} days)</span></span>}
            {t.card && <Link to={`/results/cards/${t.card.id}`} className={linkStyle}>{t.card.average === null ? 'Report card' : `Average ${t.card.average}%`}</Link>}</li>
        ))}</ul>}
      </li>
    ))}</ol>}</Loaded></Card>
  );
}

/** The office, and the child’s own parents. For anyone else the list itself refuses and nothing shows. */
function Papers({ id }: { id: string }) {
  return useCurrent().can('students.documents.view', 'students.view.children') ? <Documents key={id} of="student" id={id} /> : null;
}

/** Subject teachers do not follow attendance or report cards, so for them these two stay away. */
function Attendance({ id }: { id: string }) {
  const q = useGet<ChildAttendance>(`/attendance/students/${id}`);
  return q.data ? <AttendanceCard c={q.data} title={`Attendance${q.data.term ? `, ${q.data.term}` : ''}`} /> : null;
}
function ReportCards({ id }: { id: string }) {
  const q = useGet<CardBrief[]>(`/results/students/${id}/cards`);
  return q.data?.length ? <Card title="Report cards"><CardList rows={q.data} /></Card> : null;
}

function age(born: string) {
  const [now, b] = [new Date(), new Date(born)];
  const years = now.getUTCFullYear() - b.getUTCFullYear() - (now.toISOString().slice(5, 10) < born.slice(5) ? 1 : 0);
  return years < 1 ? 'under 1' : `age ${years}`;
}
const happened = ({ type, from, to }: { type: string; from: string | null; to: string | null }) => {
  const into = to ? ` to ${to}` : '';
  return ({
    ADMITTED: `Admitted${into}`, CLASS_CHANGED: `Moved${from ? ` from ${from}` : ''} to ${to ?? 'no class'}`, PROMOTED: `Moved up${from ? ` from ${from}` : ''}${into}`, REPEATED: `Stayed in ${to ?? from}`,
    WITHDRAWN: `Withdrawn${from ? ` from ${from}` : ''}`, TRANSFERRED: `Transferred to another school${from ? ` from ${from}` : ''}`, GRADUATED: `Graduated${from ? ` from ${from}` : ''}`, RETURNED: `Came back${into}`,
  } as Record<string, string>)[type] ?? type;
};

function Contact({ s, c, manage, onEdit }: { s: StudentRecord; c: StudentContact; manage: boolean; onEdit: () => void }) {
  const hasAccount = s.office!.guardians.some((g) => g.email === c.email);
  const invite = useSend(() => api<{ invited: boolean; emailSent: boolean | null; children: string[] }>('POST', `/students/${s.id}/contacts/${c.id}/invite`), (r) =>
    toast(r.emailSent === false ? 'Account created, but the email could not be sent. Send it again under People.' : `${r.invited ? 'Invitation sent' : 'Account linked'} for ${r.children.join(', ')}.`, r.emailSent === false));
  return (
    <li className="space-y-1.5 px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p><strong>{c.fullName}</strong> <span className="text-soft">{c.relationship}</span></p>
        {manage && <Button look="secondary" aria-label={`Edit ${c.fullName}`} onClick={onEdit}>Edit</Button>}
      </div>
      <p className="flex flex-wrap gap-x-5 gap-y-1">{[c.phone, c.altPhone].filter((p) => p !== null).map((p) => <a key={p} className={linkStyle} href={`tel:${p}`}>{showPhone(p)}</a>)}{c.email && <a className={`${linkStyle} break-all`} href={`mailto:${c.email}`}>{c.email}</a>}{!c.phone && !c.email && <span className="text-danger">No phone number</span>}</p>
      <p className="flex flex-wrap gap-1.5">{c.isEmergency && <Badge tone="red">Emergency</Badge>}{c.livesWith && <Badge tone="green">Lives with</Badge>}{c.mayCollect ? <Badge tone="green">May collect</Badge> : <Badge>Collecting not agreed</Badge>}</p>
      {c.sharedWith.length > 0 && <p className="text-sm text-soft">Also a contact for {c.sharedWith.join(', ')}</p>}
      {manage && c.email && !hasAccount && s.status === 'ACTIVE' && <button type="button" className={`${linkStyle} text-sm`} disabled={invite.isPending} onClick={() => invite.mutate()}>{invite.isPending ? 'Please wait…' : 'Give access to the app'}</button>}
      <ErrorNote error={invite.error} />
    </li>
  );
}

function Accounts({ s, manage, onLink }: { s: StudentRecord; manage: boolean; onLink: () => void }) {
  const unlink = useSend((id: string) => api('DELETE', `/students/${s.id}/guardians/${id}`), () => toast('Access removed.'));
  return (
    <Card flush title="Who sees this child in the app" action={manage && <Button look="secondary" onClick={onLink}>Link an account</Button>}>
      <ErrorNote error={unlink.error} />
      {s.office!.guardians.length ? <ul className="divide-y divide-line">{s.office!.guardians.map((g) => (
        <li key={g.membershipId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"><span className="min-w-0"><Link to={`/people/${g.membershipId}`} className={linkStyle}>{g.fullName}</Link> <span className="text-soft">{g.relationship}</span> {g.status !== 'ACTIVE' && <Badge tone="gold">{g.status === 'INVITED' ? 'Not joined yet' : 'Deactivated'}</Badge>}<span className="block text-sm break-all text-soft">{g.email}</span></span>
          {manage && <Button look="danger" busy={unlink.isPending && unlink.variables === g.membershipId} aria-label={`Unlink ${g.fullName}`} onClick={() => unlink.mutate(g.membershipId)}>Unlink</Button>}</li>
      ))}</ul> : <p className="px-5 py-6 text-soft">No parent account yet. Add an email address to a contact, then give them access.</p>}
    </Card>
  );
}

type MedicalData = Record<'bloodGroup' | 'genotype' | 'allergies' | 'conditions' | 'medication' | 'dietaryNeeds' | 'immunisations' | 'doctorName' | 'doctorPhone' | 'notes', string | null> & { updatedAt: string | null };
function Medical({ s, onEdit }: { s: StudentRecord; onEdit: () => void }) {
  const { can } = useCurrent();
  const staff = can('students.medical.view');
  const [asked, setShow] = useState(false);
  const show = asked || !staff;
  const { data: m, error } = useGet<MedicalData>(`/students/${s.id}/medical`, { enabled: show });
  if (!staff && error instanceof ApiError && error.status === 404) return null; // A teacher who is also a parent, looking at someone else's child.
  return (
    <Card title="Medical" action={show && m && can('students.medical.manage') && <Button look="secondary" onClick={onEdit}>Edit medical</Button>}>
      {!show ? <div className="space-y-3"><p className="text-soft">Restricted. Opening this is recorded in the activity log.</p><Button look="secondary" onClick={() => setShow(true)}>Show medical information</Button></div>
        : !m ? (error ? <ErrorNote error={error} /> : <Skeleton rows={2} />)
          : <Facts rows={[['Allergies', m.allergies && <strong className="text-danger">{m.allergies}</strong>], ['Conditions', m.conditions], ['Medication', m.medication], ['Dietary needs', m.dietaryNeeds], ['Blood group', m.bloodGroup], ['Genotype', m.genotype], ['Immunisations', m.immunisations], ['Doctor', [m.doctorName, m.doctorPhone && showPhone(m.doctorPhone)].filter(Boolean).join(', ')], ...(staff ? [['Notes', m.notes]] as [string, ReactNode][] : [])]} />}
      {!staff && m && <p className="mt-4 text-sm text-soft">Is something missing or out of date? Tell the school office.</p>}
    </Card>
  );
}

type Props = { s: StudentRecord; onClose: () => void };

function EditDetails({ s, onClose }: Props) {
  return (
    <FormDialog title="Edit details" onClose={onClose} done="Details saved." send={(v) => api('PUT', `/students/${s.id}`, v)}>{(e) => <>
      <Field label="Full name" name="fullName" required maxLength={120} defaultValue={s.fullName} error={e.fullName} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Preferred name" name="preferredName" maxLength={60} defaultValue={s.preferredName ?? ''} error={e.preferredName} />
        <Field label="Admission number" name="admissionNo" required maxLength={30} defaultValue={s.admissionNo} error={e.admissionNo} />
        <Field label="Date of birth" name="dateOfBirth" type="date" max={today()} defaultValue={s.dateOfBirth ?? ''} error={e.dateOfBirth} />
        <Select label="Gender" name="sex" defaultValue={s.sex ?? ''}><option value="">Not recorded</option><option value="FEMALE">Female</option><option value="MALE">Male</option></Select>
        <Field label="Admission date" name="admittedOn" type="date" defaultValue={s.admittedOn ?? ''} error={e.admittedOn} />
        <Field label="GhanaPost GPS" name="ghanaPostGps" maxLength={20} defaultValue={s.office?.ghanaPostGps ?? ''} error={e.ghanaPostGps} placeholder="GD-123-4567" />
      </div>
      <TextArea label="Home address" name="address" maxLength={300} defaultValue={s.office?.address ?? ''} error={e.address} />
      <Field label="Previous school" name="previousSchool" maxLength={160} defaultValue={s.office?.previousSchool ?? ''} error={e.previousSchool} />
    </>}</FormDialog>
  );
}
function ChangeClass({ s, onClose }: Props) {
  const back = s.status !== 'ACTIVE';
  return (
    <FormDialog title={back ? `Bring back ${s.fullName}` : 'Change class'} onClose={onClose} done={back ? 'Student is back.' : 'Class changed.'} button={back ? 'Bring back' : 'Change class'} send={(v) => api('POST', `/students/${s.id}/class`, v)}>{(e) => <>
      {!back && <p className="text-soft">Now in {s.class?.name ?? 'no class'}. For the end of the year, use New school year instead: it moves everyone at once.</p>}
      <Select label="Class" name="classId" defaultValue={s.class?.id ?? ''}><ClassOptions empty="No class" /></Select>
      <Field label="Date" name="on" type="date" required max={today()} defaultValue={today()} error={e.on} />
      <Field label="Note" name="note" maxLength={300} error={e.note} />
    </>}</FormDialog>
  );
}
function Leave({ s, onClose }: Props) {
  return (
    <FormDialog title={`${s.fullName} is leaving`} onClose={onClose} done="Leaving recorded." button="Record leaving" send={(v) => api('POST', `/students/${s.id}/leave`, v)}>{(e) => <>
      <p className="text-soft">The record is kept and can be brought back. The student leaves their class, and their teacher no longer sees them.</p>
      <Select label="Reason" name="status"><option value="WITHDRAWN">Withdrawn by the family</option><option value="TRANSFERRED">Transferred to another school</option><option value="GRADUATED">Finished school here</option></Select>
      <Field label="Last day" name="on" type="date" required max={today()} defaultValue={today()} error={e.on} />
      <Field label="Note" name="note" maxLength={300} error={e.note} placeholder="For example the new school" />
    </>}</FormDialog>
  );
}
function EditContact({ s, c, onClose }: Props & { c?: StudentContact }) {
  const path = `/students/${s.id}/contacts${c ? `/${c.id}` : ''}`;
  const remove = useSend(() => api('DELETE', path), () => { toast('Contact removed.'); onClose(); });
  return (
    <FormDialog title={c ? 'Edit contact' : 'Add contact'} onClose={onClose} done="Contact saved." extra={c && <Button look="danger" busy={remove.isPending} onClick={() => remove.mutate()}>Remove contact</Button>}
      send={(v) => api(c ? 'PUT' : 'POST', path, { ...v, livesWith: !!v.livesWith, isEmergency: !!v.isEmergency, mayCollect: !!v.mayCollect })}>{(e) => <>
        {!!c?.sharedWith.length && <p className="rounded-xl bg-page px-3 py-2.5 text-sm">Name, phone and email also change for {c.sharedWith.join(', ')}.</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" name="fullName" required maxLength={120} defaultValue={c?.fullName} error={e.fullName} />
          <Field label="Relationship" name="relationship" required maxLength={40} defaultValue={c?.relationship} error={e.relationship} placeholder="Mother, father, aunt" />
          <Field label="Phone" name="phone" type="tel" defaultValue={c?.phone ? showPhone(c.phone) : ''} error={e.phone} placeholder="024 412 3456" />
          <Field label="Other phone" name="altPhone" type="tel" defaultValue={c?.altPhone ? showPhone(c.altPhone) : ''} error={e.altPhone} />
        </div>
        <Field label="Email" name="email" type="email" defaultValue={c?.email ?? ''} error={e.email} hint="Needed only for access to the app." />
        <div className="grid gap-2 sm:grid-cols-3"><Tick name="isEmergency" label="Emergency" defaultChecked={c?.isEmergency} /><Tick name="livesWith" label="Lives with" defaultChecked={c?.livesWith} /><Tick name="mayCollect" label="May collect" defaultChecked={c?.mayCollect} /></div>
        <ErrorNote error={remove.error} />
      </>}</FormDialog>
  );
}
function EditMedical({ s, onClose }: Props) {
  const m = useGet<MedicalData>(`/students/${s.id}/medical`).data;
  if (!m) return null;
  return (
    <FormDialog title={`Medical information for ${s.fullName}`} onClose={onClose} done="Medical information saved." send={(v) => api('PUT', `/students/${s.id}/medical`, v)}>{(e) => <>
      {([['allergies', 'Allergies'], ['conditions', 'Conditions'], ['medication', 'Medication'], ['dietaryNeeds', 'Dietary needs'], ['immunisations', 'Immunisations']] as const).map(([k, label]) => <TextArea key={k} label={label} name={k} maxLength={1000} defaultValue={m[k] ?? ''} error={e[k]} />)}
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Blood group" name="bloodGroup" defaultValue={m.bloodGroup ?? ''}><option value="">Not known</option>{BLOOD_GROUPS.map((b) => <option key={b}>{b}</option>)}</Select>
        <Select label="Genotype" name="genotype" defaultValue={m.genotype ?? ''}><option value="">Not known</option>{GENOTYPES.map((g) => <option key={g}>{g}</option>)}</Select>
        <Field label="Doctor" name="doctorName" maxLength={120} defaultValue={m.doctorName ?? ''} error={e.doctorName} /><Field label="Doctor’s phone" name="doctorPhone" type="tel" defaultValue={m.doctorPhone ? showPhone(m.doctorPhone) : ''} error={e.doctorPhone} /></div>
      <TextArea label="Notes" name="notes" maxLength={2000} defaultValue={m.notes ?? ''} error={e.notes} />
    </>}</FormDialog>
  );
}
function LinkAccount({ s, onClose }: Props) {
  const people = useGet<Person[]>('/users');
  const options = people.data?.filter((p) => p.roles.includes('PARENT') && p.status !== 'DEACTIVATED' && !s.office!.guardians.some((g) => g.membershipId === p.id)) ?? [];
  if (people.data && !options.length) return <Dialog title="Link an account" onClose={onClose}><p className="text-soft">There is no other parent account to link. Add an email address to a contact and give them access instead.</p></Dialog>;
  return (
    <FormDialog title="Link an account" onClose={onClose} done="Account linked." button="Link account" send={(v) => api('POST', `/students/${s.id}/guardians`, v)}>{(e) => <>
      <Select label="Parent account" name="membershipId" required>{options.map((p) => <option key={p.id} value={p.id}>{p.fullName} ({p.email})</option>)}</Select>
      <Field label="Relationship" name="relationship" maxLength={40} placeholder="Mother, father, guardian" required error={e.relationship} />
    </>}</FormDialog>
  );
}
