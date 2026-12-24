import { useState } from 'react';
import { api, useCurrent, useGet, useSend, type NewSignIn } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, Dialog, ErrorNote, showTime, Skeleton } from '../ui';

type Data = { account: { username: string; active: boolean; lastSeenAt: string | null } | null; may: { see: boolean; create: boolean; reset: boolean; switch: boolean } };

/** A student's own sign-in, for the office, their parents and their class teacher. */
export function StudentAccount({ id, name }: { id: string; name: string }) {
  const { data: d, error } = useGet<Data>(`/students/${id}/account`);
  const [made, setMade] = useState<NewSignIn | null>(null);
  const create = useSend(() => api<NewSignIn>('POST', `/students/${id}/account`), setMade);
  const reset = useSend(() => api<NewSignIn>('POST', `/students/${id}/account/password`), setMade);
  const turn = useSend((active: boolean) => api('PUT', `/students/${id}/account/status`, { active }), () => toast('Saved.'));
  if (d && !d.may.see) return null;
  const a = d?.account;
  return (
    <Card title="Student sign-in" action={a && <Badge tone={a.active ? 'green' : 'red'}>{a.active ? 'On' : 'Switched off'}</Badge>}>
      {!d ? (error ? <ErrorNote error={error} /> : <Skeleton rows={1} />) : <div className="space-y-4">
        {a ? <p>Username <strong className="break-all">{a.username}</strong><span className="block text-sm text-soft">{a.lastSeenAt ? `Last used ${showTime(a.lastSeenAt)}` : 'Not signed in at the moment'}</span></p>
          : <p className="text-soft">{name} has no sign-in of their own. With one, they see their homework, quizzes, marks and activities, and nothing about other people.</p>}
        <div className="flex flex-wrap gap-2">
          {!a && d.may.create && <Button busy={create.isPending} onClick={() => create.mutate()}>Create a sign-in</Button>}
          {a?.active && d.may.reset && <Button look="secondary" busy={reset.isPending} onClick={() => { if (confirm(`Make a new password for ${name}? The old one stops working, and they are signed out.`)) reset.mutate(); }}>New password</Button>}
          {a && d.may.switch && <Button look={a.active ? 'danger' : 'secondary'} busy={turn.isPending} onClick={() => turn.mutate(!a.active)}>{a.active ? 'Switch off' : 'Switch on'}</Button>}
        </div>
        <ErrorNote error={create.error ?? reset.error ?? turn.error} />
      </div>}
      {made && <SignIns rows={[made]} onClose={() => setMade(null)} />}
    </Card>
  );
}

/** Shown once: only a scrambled copy of each password is kept. */
export function SignIns({ rows, onClose }: { rows: NewSignIn[]; onClose: () => void }) {
  const { me } = useCurrent();
  return (
    <Dialog title={rows.length === 1 ? 'Sign-in details' : `${rows.length} new sign-ins`} onClose={onClose} print>
      <div className="space-y-4">
        <p className="print:hidden">Write {rows.length === 1 ? 'this' : 'these'} down or print now. <strong>The {rows.length === 1 ? 'password is' : 'passwords are'} not shown again</strong>, but you can make a new one at any time.</p>
        <Button className="print:hidden" onClick={() => print()}>Print</Button>
        <ul className="grid gap-3">{rows.map((r) => (
          <li key={r.id} className="break-inside-avoid rounded-xl border border-dashed border-line p-4"><p className="font-semibold">{r.fullName}</p><p className="text-sm text-soft">{me.school?.name} · {location.host}</p>
            <dl className="mt-2 grid grid-cols-[6rem_1fr] gap-1"><dt className="text-soft">Username</dt><dd className="font-mono break-all">{r.username}</dd><dt className="text-soft">Password</dt><dd className="font-mono break-all">{r.password}</dd></dl></li>
        ))}</ul>
      </div>
    </Dialog>
  );
}

/** For everyone in a class who has none yet. */
export function ClassSignIns({ classId, name }: { classId: string; name: string }) {
  const [made, setMade] = useState<NewSignIn[] | null>(null);
  const create = useSend(() => api<NewSignIn[]>('POST', '/students/accounts', { classId }), (r) => { if (r.length) setMade(r); else toast('Everyone in this class already has a sign-in.'); });
  return <>
    <Button look="secondary" busy={create.isPending} onClick={() => { if (confirm(`Create sign-ins for the students of ${name} who have none yet? Their parents are told.`)) create.mutate(); }}>Student sign-ins</Button>
    <ErrorNote error={create.error} />
    {made && <SignIns rows={made} onClose={() => setMade(null)} />}
  </>;
}
