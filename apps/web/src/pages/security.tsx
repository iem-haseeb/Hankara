import { ROLE_LABELS, type Role, type SecurityPolicyInput } from '@hankra/shared';
import { api, useCurrent, useGet, useSend } from '../api';
import { toast } from '../state';
import { Avatar, Badge, Button, Card, deviceName, ErrorNote, Field, fieldErrors, formValues, Loaded, Section, showTime, Skeleton } from '../ui';

type OpenSession = { id: string; fullName: string; roles: Role[]; ip: string | null; userAgent: string | null; lastSeenAt: string; current: boolean; canEnd: boolean };

export function Security() {
  const { can } = useCurrent();
  const sessions = useGet<OpenSession[]>('/school/sessions', { every: 60_000 });
  const end = useSend((id: string) => api('DELETE', `/school/sessions/${id}`), () => toast('Session ended.'));
  return (
    <Section title="Security" intro="How people sign in, and who is signed in now.">
      {can('security.manage') && <Policy />}
      <ErrorNote error={end.error} />
      <Card flush title={`Signed in now${sessions.data ? ` (${sessions.data.length})` : ''}`}>
        <Loaded query={sessions} empty="Nobody is signed in.">{(rows) => <ul className="divide-y divide-line">{rows.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
            <Avatar name={s.fullName} />
            <div className="min-w-44 flex-1"><p className="font-semibold">{s.fullName} {s.current && <Badge tone="green">You, now</Badge>}</p><p className="text-sm text-soft">{s.roles.map((r) => ROLE_LABELS[r]).join(', ')}</p></div>
            <p className="min-w-44 flex-1 text-sm text-soft">{deviceName(s.userAgent)}{s.ip && ` · ${s.ip}`}<br />Last used {showTime(s.lastSeenAt)}</p>
            <span className="text-right sm:w-24">{s.canEnd && <Button look="danger" busy={end.isPending && end.variables === s.id} aria-label={`Sign out ${s.fullName}`} onClick={() => end.mutate(s.id)}>Sign out</Button>}</span>
          </li>
        ))}</ul>}</Loaded>
      </Card>
    </Section>
  );
}

function Policy() {
  const query = useGet<SecurityPolicyInput>('/school/security');
  const save = useSend((v: Record<string, string>) => api('PUT', '/school/security', { ...v, allowEmailCodes: v.allowEmailCodes === 'on' }), () => toast('Sign-in rules saved. They apply now.'));
  const errors = fieldErrors(save.error);
  const p = query.data;
  if (!p) return query.error ? <ErrorNote error={query.error} /> : <Skeleton />;
  const number = (name: Exclude<keyof SecurityPolicyInput, 'allowEmailCodes'>, label: string, hint: string, min: number, max: number) =>
    <Field label={label} name={name} type="number" min={min} max={max} required defaultValue={p[name]} hint={hint} error={errors[name]} />;
  return (
    <Card title="Sign-in rules">
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); save.mutate(formValues(e.currentTarget)); }}>
        <div className="grid gap-5 sm:grid-cols-2">
          {number('privilegedIdleMinutes', 'Sign staff out when away for (minutes)', 'For roles that use two-step sign-in. 5 to 240.', 5, 240)}
          {number('privilegedSessionHours', 'Longest staff session (hours)', 'After this they sign in again. 1 to 24.', 1, 24)}
          {number('standardSessionDays', 'Keep teachers and parents signed in for (days)', 'For all other roles. 1 to 90.', 1, 90)}
          {number('trustedDeviceDays', 'Trust a device for (days)', 'Skips the code on that device. 0 turns this off.', 0, 30)}
        </div>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="allowEmailCodes" defaultChecked={p.allowEmailCodes} className="mt-0.5 size-4 accent-brand" />
          <span><strong className="block">Allow codes by email</strong><span className="text-soft">Easier, but weaker: someone who gets into a staff member’s email could reset the password and receive the code too. Turning this off moves those people to an authenticator app at their next request.</span></span></label>
        <ErrorNote error={save.error} />
        <Button type="submit" busy={save.isPending}>Save rules</Button>
      </form>
    </Card>
  );
}
