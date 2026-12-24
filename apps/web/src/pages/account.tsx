import { normalisePhone, showPhone, usernameOf } from '@hankra/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, queryClient, useCurrent, useGet, useSend } from '../api';
import { toast, usePrefs } from '../state';
import { Badge, Button, Card, deviceName, ErrorNote, Field, fieldErrors, formValues, linkStyle, Loaded, Page, showDate, showTime } from '../ui';
import { MfaSetup } from './auth';
import { FeeEmails, PushCard } from './push-card';

type Session = { id: string; ip: string | null; userAgent: string | null; lastSeenAt: string; current: boolean };
type Device = { id: string; userAgent: string | null; createdAt: string; lastUsedAt: string };

export function Account() {
  const { me, can } = useCurrent();
  const [settingUp, setSettingUp] = useState(false);
  const { theme, setTheme } = usePrefs();
  const sessions = useGet<Session[]>('/auth/sessions');
  const devices = useGet<Device[]>('/auth/devices');
  const revoke = useSend((id: string) => api('DELETE', `/auth/sessions/${id}`), () => toast('That device was signed out.'));
  const others = useSend(() => api('POST', '/auth/sign-out-others'), () => toast('All other devices were signed out.'));
  const forget = useSend((id: string) => api('DELETE', `/auth/devices/${id}`), () => toast('Device forgotten.'));
  const profile = useSend((v: object) => api('PUT', '/auth/profile', v), () => toast('Your details are saved.'));
  const password = useSend((v: object) => api('POST', '/auth/change-password', v), () => toast('Password changed. Other devices were signed out.'));
  const disable = useSend((v: object) => api('POST', '/auth/mfa/disable', v), () => toast('Two-step sign-in is off.'));
  const errors = fieldErrors(password.error);
  const both = fieldErrors(profile.error);
  return (
    <Page title="My account" intro={me.studentId ? `Username: ${usernameOf(me.email) ?? me.email}` : me.email}>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {!me.studentId && <Card title="My details" action={me.membershipId && <Link to="/people/me" className={linkStyle}>Photo, address and emergency contact</Link>}>
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); profile.mutate(formValues(e.currentTarget)); }}>
            <Field label="Full name" name="fullName" defaultValue={me.fullName} required error={both.fullName} />
            <Field label="Phone" name="phone" type="tel" defaultValue={me.phone ? showPhone(normalisePhone(me.phone) ?? me.phone) : ''} error={both.phone} />
            <ErrorNote error={profile.error} />
            <Button type="submit" busy={profile.isPending}>Save details</Button>
          </form>
        </Card>}
        <Card title="Password">
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const form = e.currentTarget; password.mutate(formValues(form), { onSuccess: () => form.reset() }); }}>
            <Field label="Current password" name="currentPassword" type="password" autoComplete="current-password" required error={errors.currentPassword} />
            <Field label="New password" name="newPassword" type="password" autoComplete="new-password" minLength={12} required hint="At least 12 characters." error={errors.newPassword} />
            {!Object.keys(errors).length && <ErrorNote error={password.error} />}
            <Button type="submit" busy={password.isPending}>Change password</Button>
          </form>
        </Card>
        {!me.studentId && <Card title={<>Two-step sign-in <Badge tone={me.mfaEnabled ? 'green' : 'gold'}>{me.mfaEnabled ? (me.mfaMethod === 'EMAIL' ? 'By email' : 'By app') : 'Off'}</Badge></>}>
          {settingUp ? <MfaSetup me={me} onDone={() => { setSettingUp(false); void queryClient.invalidateQueries(); }} /> : (
            <div className="space-y-5">
              <p>{me.mfaRequired ? 'Your role requires this. If you lose access, use a recovery code or ask the Proprietor to reset it.' : 'Asks for a code as well as your password.'}</p>
              <Button look={me.mfaEnabled ? 'secondary' : 'primary'} onClick={() => setSettingUp(true)}>{me.mfaEnabled ? 'Change method or phone' : 'Turn on'}</Button>
              {me.mfaEnabled && !me.mfaRequired && (
                <form className="space-y-3 border-t border-line pt-5" onSubmit={(e) => { e.preventDefault(); disable.mutate(formValues(e.currentTarget)); }}>
                  <Field label="To turn it off, enter a code or recovery code" name="code" autoComplete="one-time-code" required error={disable.error?.message} />
                  <div className="flex flex-wrap gap-2"><Button type="submit" look="danger" busy={disable.isPending}>Turn off</Button>
                    {me.mfaMethod === 'EMAIL' && <Button look="secondary" onClick={() => api('POST', '/auth/mfa/send-code').then(() => toast('Code sent.'), (x: Error) => toast(x.message, true))}>Email me a code</Button>}</div>
                </form>
              )}
            </div>
          )}
        </Card>}
        <PushCard />
        {can('students.view.children') && <FeeEmails />}
        <Card title="Appearance">
          <fieldset><legend className="mb-2 text-sm text-soft">Saved in this browser.</legend>
            <div className="flex flex-wrap gap-2">{(['system', 'light', 'dark'] as const).map((t) => (
              <button key={t} type="button" aria-pressed={theme === t} onClick={() => setTheme(t)} className={`min-h-11 lg:min-h-10 rounded-full px-4 text-sm font-semibold ${theme === t ? 'bg-brand text-on-brand' : 'border border-line hover:bg-page'}`}>{t === 'system' ? 'Match device' : t === 'light' ? 'Light' : 'Dark'}</button>
            ))}</div></fieldset>
        </Card>
      </div>
      <Card flush title="Where you are signed in" action={sessions.data && sessions.data.length > 1 && <Button look="danger" busy={others.isPending} onClick={() => others.mutate()}>Sign out everywhere else</Button>}>
        <Loaded query={sessions} empty="No sessions.">{(rows) => <ul className="divide-y divide-line">{rows.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <div className="flex-1"><p className="font-semibold">{deviceName(s.userAgent)} {s.current && <Badge tone="green">This device</Badge>}</p><p className="text-sm text-soft">Last used {showTime(s.lastSeenAt)}{s.ip && ` · ${s.ip}`}</p></div>
            {!s.current && <Button look="danger" busy={revoke.isPending} onClick={() => revoke.mutate(s.id)}>Sign out</Button>}
          </li>
        ))}</ul>}</Loaded>
      </Card>
      {!!devices.data?.length && (
        <Card flush title="Devices that skip the code"><ul className="divide-y divide-line">{devices.data.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-3 px-5 py-3"><div className="flex-1"><p className="font-semibold">{deviceName(d.userAgent)}</p><p className="text-sm text-soft">Trusted since {showDate(d.createdAt)}</p></div>
            <Button look="danger" busy={forget.isPending} onClick={() => forget.mutate(d.id)}>Forget</Button></li>
        ))}</ul></Card>
      )}
    </Page>
  );
}
