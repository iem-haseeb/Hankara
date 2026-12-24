import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError, queryClient, startAfresh, useSend, type Me } from '../api';
import { pushOff } from '../push';
import { HANKRA, toast, usePrefs, type Brand } from '../state';
import { BrandMark, Button, ErrorNote, Field, fieldErrors, formValues, Notice } from '../ui';

function Shell({ title, intro, children, wide }: { title: string; intro?: ReactNode; children: ReactNode; wide?: ReactNode }) {
  const brand = usePrefs((p) => p.brand);
  const contact = [brand.supportEmail, brand.supportPhone].filter(Boolean).join(' · ');
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] lg:grid-cols-[2fr_3fr] lg:grid-rows-1">
      <aside className="flex items-center gap-3 bg-brand px-6 py-4 text-on-brand lg:flex-col lg:items-start lg:justify-center lg:gap-5 lg:px-14">
        <BrandMark brand={brand} size="large" />
        {brand.tagline && <p className="hidden font-display text-2xl text-accent-on-brand lg:block">{brand.tagline}</p>}
        {brand.schoolName && brand.schoolName !== brand.appName && <p className="hidden lg:block">{brand.schoolName}</p>}
      </aside>
      <main className="grid content-between justify-items-center gap-8 px-5 py-8">
        <span />
        <div className="w-full max-w-sm space-y-5">
          <div><h1 className="text-3xl">{title}</h1>{intro && <p className="mt-2 text-soft">{intro}</p>}</div>
          {children}
        </div>
        {wide ?? <span />}
        <footer className="text-center text-sm text-soft">{contact && <p>Need help? {contact}</p>}{brand.showPoweredBy && brand.appName !== HANKRA.appName && <p>Powered by Hankra</p>}</footer>
      </main>
    </div>
  );
}
const refresh = () => queryClient.invalidateQueries({ queryKey: ['me'] });
const linkStyle = 'font-semibold text-brand-ink underline underline-offset-4';

type Demo = { password: string; code: string; accounts: { email: string; label: string; note: string; group: string; code: boolean }[] };
/** Answers only when the API runs with DEMO_MODE on, which production refuses. */
const useDemo = () => useQuery<Demo | null>({ queryKey: ['demo'], queryFn: () => api<Demo>('GET', '/demo').catch((e) => { if (e instanceof ApiError && e.status === 404) return null; throw e; }), staleTime: Infinity });

export function Login() {
  const { slug } = useParams();
  const { brand, setBrand } = usePrefs();
  const [idle] = useState(() => sessionStorage.getItem('hankra.idle') === '1');
  // The address decides the look: a school's own domain, or /s/its-name. Otherwise the last school used here.
  useEffect(() => {
    const school = slug ?? brand.slug ?? '';
    api<Brand>('GET', `/branding?${new URLSearchParams({ school, host: location.hostname })}`).then(setBrand, () => {});
  }, [slug]);
  const demo = useDemo().data;
  const login = useSend((v: object) => api('POST', '/auth/login', { ...v, school: brand.slug ?? undefined }), () => startAfresh());
  const errors = fieldErrors(login.error);
  const groups = [...new Set(demo?.accounts.map((a) => a.group))];
  return (
    <Shell title="Sign in" intro={brand.loginMessage ?? 'Use the email address your school has for you. Students use their username.'} wide={demo && (
      <section className="w-full max-w-3xl space-y-4 rounded-2xl border border-dashed border-line bg-surface p-5">
        <div><h2 className="text-lg">Demo accounts</h2><p className="text-sm text-soft">Click one to sign in. Codes are filled in for you, except for the email one. This box never appears in production.</p></div>
        {groups.map((g) => (
          <div key={g}><h3 className="mb-1.5 text-sm text-soft">{g}</h3>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{demo.accounts.filter((a) => a.group === g).map((a) => (
              <button key={a.email} type="button" disabled={login.isPending} onClick={() => login.mutate({ email: a.email, password: demo.password })} className="rounded-xl border border-line px-3 py-2 text-left hover:bg-page disabled:opacity-55">
                <span className="block text-sm font-semibold">{a.label}</span><span className="block text-xs text-soft">{a.note}</span></button>
            ))}</div></div>
        ))}
      </section>
    )}>
      {idle && !login.isError && <Notice>You were signed out because you were away.</Notice>}
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); login.mutate(formValues(e.currentTarget)); }}>
        <ErrorNote error={login.error} />
        <Field label="Email or username" name="email" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required error={errors.email} />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required error={errors.password} />
        <Button type="submit" busy={login.isPending} className="w-full">Sign in</Button>
      </form>
      <Link to="/forgot-password" className={linkStyle}>Forgot your password?</Link>
    </Shell>
  );
}

export function Forgot() {
  const send = useSend((v: object) => api('POST', '/auth/forgot-password', { ...v, school: usePrefs.getState().brand.slug ?? undefined }));
  return (
    <Shell title="Reset your password" intro="We will email you a link to choose a new one.">
      {send.isSuccess ? <Notice>If that address has an account, a link is on its way. It works for 1 hour.</Notice> : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); send.mutate(formValues(e.currentTarget)); }}>
          <ErrorNote error={send.error} />
          <Field label="Email" name="email" type="email" autoComplete="username" required />
          <Button type="submit" busy={send.isPending} className="w-full">Send the link</Button>
        </form>
      )}
      <p className="text-sm text-soft">Are you a student? Ask a parent, your class teacher or the school office for a new password.</p>
      <Link to="/" className={linkStyle}>Back to sign in</Link>
    </Shell>
  );
}

/** Takes the one-time token out of the address bar, so it does not stay in history or screenshots. */
function useLinkToken() {
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('token') ?? '');
  useEffect(() => history.replaceState(history.state, '', location.pathname), []);
  return token;
}
function NewPassword({ error }: { error?: string }) {
  return <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={12} required hint="At least 12 characters. A few random words work well." error={error} />;
}

export function ResetPassword() {
  const token = useLinkToken();
  const reset = useSend((v: { password?: string }) => api('POST', '/auth/reset-password', { token, ...v }));
  return (
    <Shell title="Choose a new password">
      {reset.isSuccess ? <Notice>Your password is changed. You have been signed out everywhere.</Notice> : !token ? <ErrorNote error={new Error('This link is not complete. Open it again from your email.')} /> : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); reset.mutate(formValues(e.currentTarget)); }}>
          <ErrorNote error={reset.error} />
          <NewPassword error={fieldErrors(reset.error).password} />
          <Button type="submit" busy={reset.isPending} className="w-full">Save password</Button>
        </form>
      )}
      <Link to="/" className={linkStyle}>Go to sign in</Link>
    </Shell>
  );
}

type Invite = { email: string; fullName: string; school: string; needsPassword: boolean };
export function AcceptInvite() {
  const token = useLinkToken();
  const navigate = useNavigate();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => { api<Invite>('POST', '/auth/invite/inspect', { token }).then(setInvite, setError); }, [token]);
  const accept = useSend((v: object) => api('POST', '/auth/invite/accept', { token, ...v }), () => navigate('/'));
  if (!invite) return (
    <Shell title="Your invitation">
      {error ? <><ErrorNote error={new Error('This invitation is not valid or has expired. Ask the school office to send a new one.')} /><Link to="/" className={linkStyle}>Go to sign in</Link></> : <p role="status">Checking your invitation…</p>}
    </Shell>
  );
  return (
    <Shell title={`Join ${invite.school}`} intro={<>Hello {invite.fullName}. You will sign in with <strong className="text-ink">{invite.email}</strong>.</>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); accept.mutate(formValues(e.currentTarget)); }}>
        <ErrorNote error={accept.error} />
        {invite.needsPassword ? <NewPassword error={fieldErrors(accept.error).password} /> : <Notice>You already use Hankra. Your password stays the same.</Notice>}
        <Button type="submit" busy={accept.isPending} className="w-full">Accept invitation</Button>
      </form>
    </Shell>
  );
}

export function MfaGate({ me }: { me: Me }) {
  const byEmail = me.mfaMethod === 'EMAIL';
  const demo = useDemo().data;
  const isDemo = demo?.accounts.some((a) => a.email === me.email && a.code);
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const verify = useSend((v: Record<string, string>) => api('POST', '/auth/mfa/verify', { code: v.code, trustDevice: v.trust === 'on' }));
  const logout = useSend(async () => { await pushOff(); await api('POST', '/auth/logout'); }, () => startAfresh());
  const send = () => api('POST', '/auth/mfa/send-code').then(() => setSent(`We sent a code to ${me.email}.`), (e: Error) => setSent(e.message));
  const asked = useRef(false);
  useEffect(() => { if (me.mfa === 'verify' && byEmail && !asked.current) { asked.current = true; void send(); } }, []);
  const fillDemo = () => api<Demo>('GET', '/demo').then((d) => setCode(d.code));
  useEffect(() => { if (me.mfa === 'verify' && isDemo) void fillDemo(); }, [isDemo]);
  return (
    <Shell title="Two-step sign-in" intro={me.mfa === 'setup' ? 'Your role can see sensitive information, so signing in needs a code as well as your password.' : byEmail ? 'Enter the 6-digit code from your email, or one of your recovery codes.' : 'Enter the 6-digit code from your authenticator app, or one of your recovery codes.'}>
      {me.mfa === 'setup' ? <MfaSetup me={me} onDone={refresh} /> : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); verify.mutate(formValues(e.currentTarget)); }}>
          {sent && <Notice>{sent}</Notice>}
          <Field label="Code" name="code" autoComplete="one-time-code" autoFocus required value={code} onChange={(e) => setCode(e.target.value)} error={verify.error?.message} />
          {me.trustedDeviceDays > 0 && <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" name="trust" className="size-4 accent-brand" />Trust this device for {me.trustedDeviceDays} days</label>}
          <Button type="submit" busy={verify.isPending} className="w-full">Continue</Button>
          {isDemo && <p className="text-sm text-soft">Demo code filled in. Each works once per account: if it is refused, wait up to 30 seconds, then <button type="button" className={linkStyle} onClick={fillDemo}>get a new one</button>.</p>}
        </form>
      )}
      <div className="flex flex-wrap gap-5">
        {me.mfa === 'verify' && byEmail && <button type="button" className={linkStyle} onClick={send}>Send a new code</button>}
        <button type="button" className={linkStyle} onClick={() => logout.mutate()}>Sign out</button>
      </div>
    </Shell>
  );
}

export function MfaSetup({ me, onDone }: { me: Me; onDone: () => void }) {
  const [method, setMethod] = useState<'APP' | 'EMAIL' | null>(null);
  const [app, setApp] = useState<{ secret: string; qr: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e as Error); } finally { setBusy(false); } };
  const choose = (m: 'APP' | 'EMAIL') => run(async () => {
    if (m === 'APP') setApp(await api('POST', '/auth/mfa/setup')); else await api('POST', '/auth/mfa/setup-email');
    setMethod(m);
  });
  const errors = fieldErrors(error);

  if (codes) return (
    <div className="space-y-4">
      <Notice>Two-step sign-in is on.</Notice>
      <p>Save these recovery codes somewhere safe. Each one works once if you cannot get a code. <strong>They will not be shown again.</strong></p>
      <ul className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-surface p-4 font-mono text-sm">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="flex flex-wrap gap-2">
        <Button look="secondary" onClick={() => navigator.clipboard.writeText(codes.join('\n')).then(() => toast('Codes copied.'), () => toast('Could not copy. Write them down.', true))}>Copy codes</Button>
        <Button onClick={onDone}>I have saved them</Button>
      </div>
    </div>
  );
  if (!method) return (
    <div className="space-y-3">
      <ErrorNote error={error} />
      <Choice title="Authenticator app" text="Safest, and works without signal. Google Authenticator or Microsoft Authenticator, for example." busy={busy} onClick={() => choose('APP')} />
      {me.emailCodesAllowed && <Choice title="Code by email" text={`We send a code to ${me.email} each time.`} busy={busy} onClick={() => choose('EMAIL')} />}
    </div>
  );
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const v = formValues(e.currentTarget); void run(async () => setCodes((await api<{ recoveryCodes: string[] }>('POST', '/auth/mfa/enable', { ...v, method })).recoveryCodes)); }}>
      {method === 'APP' && app ? <>
        <p>Scan this with your authenticator app.</p>
        <img src={app.qr} alt="QR code for your authenticator app" width={220} height={220} className="rounded-xl border border-line bg-[#fff] p-2" />
        <p className="text-sm text-soft">Cannot scan? Enter this key: <span className="font-mono break-all text-ink">{app.secret}</span></p>
      </> : <Notice>We sent a code to {me.email}. It works for 10 minutes.</Notice>}
      <Field label="6-digit code" name="code" inputMode="numeric" autoComplete="one-time-code" required error={errors.code} />
      {me.mfaEnabled && <Field label="Your password" name="password" type="password" autoComplete="current-password" required error={errors.password} />}
      {!Object.keys(errors).length && <ErrorNote error={error} />}
      <div className="flex gap-2"><Button type="submit" busy={busy}>Turn on</Button><Button look="secondary" onClick={() => { setMethod(null); setError(null); }}>Back</Button></div>
    </form>
  );
}
function Choice({ title, text, busy, onClick }: { title: string; text: string; busy: boolean; onClick: () => void }) {
  return <button type="button" disabled={busy} onClick={onClick} className="block w-full rounded-xl border border-line bg-surface p-4 text-left hover:border-brand-ink disabled:opacity-55"><span className="block font-semibold">{title}</span><span className="block text-sm text-soft">{text}</span></button>;
}
