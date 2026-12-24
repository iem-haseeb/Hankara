import { BLOOD_GROUPS, EXPIRING, normalisePhone, ROLE_LABELS, showPhone, staffGroupsFor } from '@hankra/shared';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, personPhoto, photoUrl, useCurrent, useGet, type Profile } from '../api';
import { Avatar, Badge, Button, Card, ErrorNote, Field, linkStyle, Select, showDate, Skeleton, TextArea } from '../ui';
import { Documents } from './documents';
import { daysLeft, Facts, FormDialog, Phone, Photo } from './parts';
import { today } from './students';

/** A date by which something must be renewed. */
export function Until({ on }: { on: string }) {
  const left = daysLeft(on);
  return left < 0 ? <Badge tone="red">Ran out {showDate(on)}</Badge> : left <= 60 ? <Badge tone="gold">Until {showDate(on)}</Badge> : <>{showDate(on)}</>;
}
const local = (p: string | null | undefined) => (p ? showPhone(normalisePhone(p) ?? p) : '');

export function PersonPage() {
  const { id } = useParams();
  const { can } = useCurrent();
  const { data: p, error } = useGet<Profile>(`/people/${id}`);
  const [open, setOpen] = useState<'personal' | 'staff' | null>(null);
  if (!p) return error ? <ErrorNote error={error} /> : <Skeleton rows={6} />;
  const me = p.isSelf;
  const x = p.personal;
  return (
    <div className="space-y-5">
      {can('users.view') && !me && <Link to="/people" className={`${linkStyle} inline-block`}>All people</Link>}
      <header className="flex flex-wrap items-center gap-5">
        <Photo name={p.fullName} photo={personPhoto(p)} path={`/people/${me ? 'me' : p.id}/photo`} manage={p.canEdit.personal} />
        <div className="min-w-60 flex-1">
          <h1 className="text-3xl">{p.fullName}</h1>
          {p.jobTitle && <p className="mt-1 text-soft">{p.jobTitle}</p>}
          <p className="mt-2 flex flex-wrap gap-2">{p.roles.map((r) => <Badge key={r} tone="green">{ROLE_LABELS[r]}</Badge>)}
            {p.contact && p.contact.status !== 'ACTIVE' && <Badge tone={p.contact.status === 'INVITED' ? 'gold' : 'red'}>{p.contact.status === 'INVITED' ? 'Not joined yet' : 'Deactivated'}</Badge>}</p>
        </div>
        {p.canEdit.personal && <Button look="secondary" onClick={() => setOpen('personal')}>{me ? 'Edit my details' : 'Edit details'}</Button>}
      </header>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          {(p.about || me) && <Card title="About">{p.about ? <p className="whitespace-pre-line">{p.about}</p> : <p className="text-soft">A few words about yourself. Colleagues and the families you work with can read this.</p>}</Card>}
          {p.contact && <Card title="Contact" action={me && <Link to="/account" className={linkStyle}>Change name or phone</Link>}><Facts rows={[
            ['Phone', p.contact.phone && <Phone n={p.contact.phone} />], ...(x ? [['Other phone', x.altPhone && <Phone n={x.altPhone} />]] as [string, React.ReactNode][] : []),
            ['Email', <a className={`${linkStyle} break-all`} href={`mailto:${p.contact.email}`}>{p.contact.email}</a>],
            ...(x ? [['Home address', x.address], ['GhanaPost GPS', x.ghanaPostGps]] as [string, React.ReactNode][] : []),
          ]} />
            {p.children?.otherPhone && <p className="mt-4 rounded-xl bg-warn/20 px-3 py-2.5 text-sm text-warn-ink">{me ? 'The school has a different number for you' : 'The number the school would call is different'}: {showPhone(p.children.otherPhone)}. {me ? 'Tell the school office which one is right.' : 'Check which one is right, on the child’s page.'}</p>}
          </Card>}
          {x && <Card title="Personal"><Facts rows={[
            ['Date of birth', x.dateOfBirth && showDate(x.dateOfBirth)], ['Sex', x.sex && (x.sex === 'FEMALE' ? 'Female' : 'Male')],
            ['In an emergency', x.emergencyName && <>{x.emergencyName}{x.emergencyRelationship && ` (${x.emergencyRelationship})`}<br />{x.emergencyPhone && <Phone n={x.emergencyPhone} />}</>],
            ['Blood group', x.bloodGroup], ['Health note', x.medicalNote],
          ]} />{me && <p className="mt-4 text-sm text-soft">{p.staff ? 'Your address, birthday, health and emergency contact are seen only by the people who look after staff.' : 'Only the school office sees your address, health and emergency contact.'}</p>}</Card>}
        </div>
        <div className="space-y-4">
          {p.staff && staffGroupsFor(p.roles).map((g, i) => (
            <Card key={g.title} title={g.title} action={i === 0 && p.canEdit.staff && <Button look="secondary" onClick={() => setOpen('staff')}>Edit staff record</Button>}>
              <Facts rows={[...(i === 0 ? [['Department', p.staff!.department]] as [string, React.ReactNode][] : []), ...g.fields.map((f): [string, React.ReactNode] => {
                const v = p.staff![f.key];
                return [f.label, v && (f.key in EXPIRING ? <Until on={v} /> : f.type === 'date' ? showDate(v) : v)];
              })]} />
            </Card>
          ))}
          {p.staff && <Documents of="staff" id={me ? 'me' : p.id} />}
          {(p.classes.length > 0 || p.courses.length > 0) && <Card title="Teaches"><Facts rows={[
            ...(p.classes.length ? [['Class teacher of', p.classes.map((c) => c.name).join(', ')]] as [string, React.ReactNode][] : []),
            ...[...new Set(p.courses.map((c) => c.className))].map((name): [string, React.ReactNode] => [name, p.courses.filter((c) => c.className === name).map((c) => c.subject).join(', ')]),
          ]} /></Card>}
          {p.children && <Card flush title={me ? 'My children' : 'Children'}>{p.children.list.length ? <ul className="divide-y divide-line">{p.children.list.map((c) => (
            <li key={c.id}><Link to={`/students/${c.id}`} className="flex items-center gap-4 px-5 py-3 hover:bg-page"><Avatar name={c.fullName} photo={photoUrl(c)} /><span><span className="block font-semibold">{c.fullName}</span><span className="block text-sm text-soft">{[c.status === 'ACTIVE' ? c.className ?? 'No class' : 'Left the school', c.relationship].join(' · ')}</span></span></Link></li>
          ))}</ul> : <p className="px-5 py-6 text-soft">No children linked yet.</p>}</Card>}
        </div>
      </div>
      {open === 'personal' && x && <EditPersonal p={p} onClose={() => setOpen(null)} />}
      {open === 'staff' && <EditStaff p={p} onClose={() => setOpen(null)} />}
    </div>
  );
}

function EditPersonal({ p, onClose }: { p: Profile; onClose: () => void }) {
  const x = p.personal!;
  return (
    <FormDialog title={p.isSelf ? 'My details' : `Details of ${p.fullName}`} onClose={onClose} done="Details saved." send={(v) => api('PUT', `/people/${p.isSelf ? 'me' : p.id}/profile`, v)}>{(e) => <>
      <TextArea label="About" name="about" rows={3} maxLength={600} defaultValue={x.about ?? ''} error={e.about} hint="Colleagues and families can read this. Everything below is private." />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Other phone" name="altPhone" type="tel" defaultValue={local(x.altPhone)} error={e.altPhone} placeholder="024 412 3456" />
        <Field label="GhanaPost GPS" name="ghanaPostGps" maxLength={20} defaultValue={x.ghanaPostGps ?? ''} error={e.ghanaPostGps} placeholder="GD-123-4567" />
        <Field label="Date of birth" name="dateOfBirth" type="date" max={today()} defaultValue={x.dateOfBirth ?? ''} error={e.dateOfBirth} />
        <Select label="Sex" name="sex" defaultValue={x.sex ?? ''}><option value="">Not recorded</option><option value="FEMALE">Female</option><option value="MALE">Male</option></Select>
      </div>
      <TextArea label="Home address" name="address" maxLength={300} defaultValue={x.address ?? ''} error={e.address} />
      <fieldset className="space-y-4"><legend className="font-semibold">Who to call in an emergency</legend>
        <Field label="Emergency contact name" name="emergencyName" maxLength={120} defaultValue={x.emergencyName ?? ''} error={e.emergencyName} />
        <div className="grid gap-4 sm:grid-cols-2"><Field label="Relationship" name="emergencyRelationship" maxLength={40} defaultValue={x.emergencyRelationship ?? ''} error={e.emergencyRelationship} />
          <Field label="Emergency phone" name="emergencyPhone" type="tel" defaultValue={local(x.emergencyPhone)} error={e.emergencyPhone} /></div>
        <Select label="Blood group" name="bloodGroup" defaultValue={x.bloodGroup ?? ''}><option value="">Not known</option>{BLOOD_GROUPS.map((b) => <option key={b}>{b}</option>)}</Select>
        <TextArea label="Health note" name="medicalNote" maxLength={1000} defaultValue={x.medicalNote ?? ''} error={e.medicalNote} hint="Only what someone helping you in an emergency must know, such as an allergy." />
      </fieldset>
    </>}</FormDialog>
  );
}

function EditStaff({ p, onClose }: { p: Profile; onClose: () => void }) {
  const departments = useGet<{ id: string; name: string; isActive: boolean }[]>('/school/departments').data;
  if (!departments) return null;
  const s = p.staff!;
  return (
    <FormDialog title={`Staff record of ${p.fullName}`} onClose={onClose} done="Staff record saved." send={(v) => api('PUT', `/people/${p.id}/staff`, v)}>{(e) => staffGroupsFor(p.roles).map((g, i) => (
      <fieldset key={g.title} className="space-y-4"><legend className="mb-3 font-display text-lg font-bold">{g.title}</legend>
        <div className="grid items-end gap-4 sm:grid-cols-2">
          {g.fields.filter((f) => f.type !== 'long').map((f) => <Field key={f.key} label={f.label} name={f.key} type={f.type === 'date' ? 'date' : 'text'} maxLength={80} defaultValue={s[f.key] ?? ''} error={e[f.key]} />)}
          {i === 0 && <Select label="Department" name="departmentId" defaultValue={s.departmentId ?? ''}><option value="">None</option>{departments.filter((d) => d.isActive || d.id === s.departmentId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>}
        </div>
        {g.fields.filter((f) => f.type === 'long').map((f) => <TextArea key={f.key} label={f.label} name={f.key} maxLength={1000} defaultValue={s[f.key] ?? ''} error={e[f.key]} />)}
      </fieldset>
    ))}</FormDialog>
  );
}
