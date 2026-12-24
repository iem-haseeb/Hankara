import { ROLE_LABELS, type Role } from '@hankra/shared';
import { UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, personPhoto, useCurrent, useGet, useSend, type Person, type SchoolClass } from '../api';
import { toast } from '../state';
import { Avatar, Badge, Button, Card, Checks, Dialog, ErrorNote, Field, fieldErrors, formValues, ListHead, Loaded, Notice, Page } from '../ui';

const STATUS = { ACTIVE: ['green', 'Active'], INVITED: ['gold', 'Invited'], DEACTIVATED: ['red', 'Deactivated'] } as const;

const PAGE = 25;
const COLS = 'md:grid-cols-[1.2fr_1fr_1.2fr_6rem]', pick = 'min-h-11 lg:min-h-10 min-w-0 rounded-xl border border-line bg-surface px-3 text-sm';

export function People() {
  const { can } = useCurrent();
  const people = useGet<Person[]>('/users');
  const [search, setSearch] = useState('');
  const [inviting, setInviting] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const editing = people.data?.find((p) => p.id === editId);
  const [params, setParams] = useSearchParams(), status = params.get('status') ?? '';
  const [limit, setLimit] = useState(PAGE);
  const q = search.trim().toLowerCase();
  return (
    <Page title="People" intro="Everyone who can sign in to this school."
      action={can('users.manage') && <Button onClick={() => setInviting(true)}><UserPlus className="size-4" aria-hidden />Invite someone</Button>}>
      <div className="grid gap-2 sm:flex"><input type="search" aria-label="Search people" placeholder="Name, email or role" value={search} onChange={(e) => setSearch(e.target.value)} className={`${pick} sm:w-80`} />
        <select aria-label="Status" value={status} onChange={(e) => setParams(e.target.value ? { status: e.target.value } : {}, { replace: true })} className={pick}><option value="">Any status</option><option value="ACTIVE">Active</option><option value="INVITED">Invited, not joined</option><option value="DEACTIVATED">Deactivated</option></select></div>
      <Card flush>
        <Loaded query={people} empty="Nobody here yet.">{(rows) => {
          const found = rows.filter((p) => (!status || p.status === status) && (!q || `${p.fullName} ${p.email} ${p.jobTitle ?? ''} ${p.roles.map((r) => ROLE_LABELS[r]).join(' ')}`.toLowerCase().includes(q)));
          const shown = found.slice(0, limit);
          return shown.length ? (<>
            <ListHead cols={COLS} names={['Name', 'Role', 'Email', false]} />
            <ul className="divide-y divide-line">
              {shown.map((p) => (
                <li key={p.id} className={`relative grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 hover:bg-page sm:px-5 ${COLS}`}>
                  <Link to={`/people/${p.id}`} className="flex min-w-0 items-center gap-3 after:absolute after:inset-0"><Avatar name={p.fullName} photo={personPhoto(p)} /><span className="min-w-0"><span className="font-semibold">{p.fullName}</span> {p.status !== 'ACTIVE' && <Badge tone={STATUS[p.status][0]}>{STATUS[p.status][1]}</Badge>}<span className="block text-sm break-all text-soft md:hidden">{p.roles.map((r) => ROLE_LABELS[r]).join(', ')}</span></span></Link>
                  <p className="text-sm max-md:hidden">{p.roles.map((r) => ROLE_LABELS[r]).join(', ')}{p.jobTitle && <span className="block text-soft">{p.jobTitle}</span>}</p>
                  <p className="text-sm break-all text-soft max-md:hidden">{p.email}</p>
                  <span className="relative z-1 text-right">{p.canManage && <Button look="secondary" onClick={() => setEditId(p.id)} aria-label={`Manage ${p.fullName}`}>Manage</Button>}</span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm text-soft sm:px-5"><span>{shown.length} of {found.length} {found.length === 1 ? 'person' : 'people'}</span>{found.length > limit && <Button look="secondary" onClick={() => setLimit(limit + PAGE)}>Show more</Button>}</div>
          </>) : <p className="px-5 py-8 text-center text-soft">Nobody matches.</p>;
        }}</Loaded>
      </Card>
      {inviting && <Invite onClose={() => setInviting(false)} onDone={(m, bad) => { setInviting(false); toast(m, bad); }} />}
      {editing && <Manage key={editing.id} person={editing} onClose={() => setEditId(null)} />}
    </Page>
  );
}

const useRoleOptions = () => useCurrent().me.grantableRoles.map((r) => ({ value: r, label: ROLE_LABELS[r] }));

function Invite({ onClose, onDone }: { onClose: () => void; onDone: (message: string, bad: boolean) => void }) {
  const [roles, setRoles] = useState<Role[]>([]);
  const options = useRoleOptions();
  const send = useSend((v: Record<string, string>) => api<{ emailSent: boolean }>('POST', '/users', { ...v, roles }).then((r) =>
    onDone(r.emailSent ? `Invitation sent to ${v.email}.` : `${v.fullName} was added, but the email could not be sent. Open Manage to send it again.`, !r.emailSent)));
  const errors = fieldErrors(send.error);
  return (
    <Dialog title="Invite someone" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send.mutate(formValues(e.currentTarget)); }}>
        <ErrorNote error={send.error} />
        <Field label="Full name" name="fullName" required error={errors.fullName} />
        <Field label="Email" name="email" type="email" required error={errors.email} hint="They get a link to join, valid for 7 days." />
        <Field label="Phone (optional)" name="phone" type="tel" error={errors.phone} />
        <Checks legend="Roles" options={options} value={roles} onChange={setRoles} error={errors.roles} />
        <Button type="submit" busy={send.isPending} disabled={!roles.length}>Send invitation</Button>
      </form>
    </Dialog>
  );
}

function Manage({ person, onClose }: { person: Person; onClose: () => void }) {
  const [roles, setRoles] = useState(person.roles);
  const [classIds, setClassIds] = useState(person.classIds);
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState<'status' | 'mfa' | null>(null);
  const classes = useGet<SchoolClass[]>('/school/classes');
  const options = useRoleOptions();
  const act = useSend(async (v: { run: () => Promise<unknown>; done: string }) => { setNote(''); await v.run(); setConfirming(null); setNote(v.done); });
  const base = `/users/${person.id}`;
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const off = person.status === 'DEACTIVATED';
  return (
    <Dialog title={person.fullName} onClose={onClose}>
      <div className="space-y-6">
        <ErrorNote error={act.error} />
        {note && <Notice>{note}</Notice>}
        <div className="space-y-3">
          <Checks legend="Roles" options={options} value={roles} onChange={setRoles} />
          <Button busy={act.isPending} disabled={!roles.length || same(roles, person.roles)} onClick={() => act.mutate({ run: () => api('PUT', `${base}/roles`, { roles }), done: 'Roles saved. They apply straight away.' })}>Save roles</Button>
        </div>
        {person.roles.includes('TEACHER') && classes.data && (
          <div className="space-y-3 border-t border-line pt-5">
            <Checks legend="Class teacher of" value={classIds} onChange={setClassIds}
              options={classes.data.filter((c) => c.isActive || classIds.includes(c.id)).map((c) => ({ value: c.id, label: c.name }))} />
            <Button busy={act.isPending} disabled={same(classIds, person.classIds)} onClick={() => act.mutate({ run: () => api('PUT', `${base}/classes`, { classIds }), done: 'Classes saved.' })}>Save classes</Button>
          </div>
        )}
        <div className="flex flex-wrap gap-2 border-t border-line pt-5">
          {person.status === 'INVITED' && <Button look="secondary" busy={act.isPending} onClick={() => act.mutate({
            run: async () => { if (!(await api<{ emailSent: boolean }>('POST', `${base}/resend-invite`)).emailSent) throw new Error('The email could not be sent. Try again later.'); },
            done: 'New invitation sent. The old link no longer works.',
          })}>Send invitation again</Button>}
          {person.mfaEnabled && person.status === 'ACTIVE' && <Button look="danger" onClick={() => setConfirming('mfa')}>Reset two-step sign-in</Button>}
          {off ? <Button look="secondary" busy={act.isPending} onClick={() => act.mutate({ run: () => api('PUT', `${base}/status`, { status: 'ACTIVE' }), done: 'Access restored.' })}>Restore access</Button>
            : <Button look="danger" onClick={() => setConfirming('status')}>Deactivate</Button>}
        </div>
        {confirming && (
          <div role="alert" className="space-y-3 rounded-xl border border-danger/30 bg-danger/5 p-4 text-sm">
            <p>{confirming === 'status' ? `${person.fullName} will be signed out and lose access to this school now. Their records stay.`
              : `Only do this if you have confirmed it is really ${person.fullName} asking. They will be signed out and must set up a new phone.`}</p>
            <div className="flex gap-2">
              <Button look="danger" busy={act.isPending} onClick={() => act.mutate(confirming === 'status'
                ? { run: () => api('PUT', `${base}/status`, { status: 'DEACTIVATED' }), done: 'Deactivated.' }
                : { run: () => api('POST', `${base}/reset-mfa`), done: 'Two-step sign-in was reset.' })}>{confirming === 'status' ? 'Yes, deactivate' : 'Yes, reset it'}</Button>
              <Button look="secondary" onClick={() => setConfirming(null)}>Cancel</Button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
