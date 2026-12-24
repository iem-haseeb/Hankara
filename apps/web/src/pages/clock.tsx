import { STAFF_AWAY, type StaffAway } from '@hankra/shared';
import { CircleCheck, CircleX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { api, useCurrent, useGet, useSend } from '../api';
import { Badge, Card, Glyph, Loaded, Page } from '../ui';
import { shortDay } from './attendance-parts';

export type StaffDay = { date: string; inAt: string | null; outAt: string | null; away: StaffAway | null; note: string | null; byHand: string | null; late: boolean };
export const hours = (d: StaffDay) => (d.away ? STAFF_AWAY[d.away] : `${d.inAt} to ${d.outAt ?? 'not signed out'}`);

/** Opened by scanning the screen at the gate. */
export function ClockIn() {
  const { me } = useCurrent();
  const [params, setParams] = useSearchParams();
  const code = params.get('code');
  const sent = useRef(false);
  const clock = useSend((c: string) => api<{ did: 'in' | 'out' | 'already'; at: string }>('POST', '/staff-attendance/clock', { code: c }));
  const mine = useGet<{ days: StaffDay[] }>('/staff-attendance/mine');
  const { mutate } = clock;
  useEffect(() => {
    if (!code || sent.current) return;
    sent.current = true;
    mutate(code, { onSettled: () => setParams({}, { replace: true }) }); // So a refresh does not scan again.
  }, [code, mutate, setParams]);
  const r = clock.data;
  return (
    <Page title="Sign in at the gate">
      <Card><div className="flex flex-col items-center gap-3 py-6 text-center" role="status">
        {r ? <><CircleCheck className="size-16 text-brand-ink" aria-hidden /><p className="font-display text-3xl font-bold">{r.did === 'out' ? 'Signed out' : 'Signed in'} at {r.at}</p><p className="text-soft">{r.did === 'already' ? 'You had already signed in. Scan again when you leave.' : r.did === 'in' ? `Welcome, ${me.fullName}. Scan again when you leave.` : `Thank you, ${me.fullName}.`}</p></>
          : clock.error ? <><CircleX className="size-16 text-danger" aria-hidden /><p className="max-w-sm font-semibold">{clock.error.message}</p></>
            : code ? <p className="text-soft">One moment…</p> : <p className="max-w-sm text-soft">Point your phone’s camera at the code on the screen at the gate, and open the link it shows.</p>}
      </div></Card>
      <Card flush title="My last 30 days"><Loaded query={{ ...mine, data: mine.data?.days }} empty="Nothing yet.">{(rows) => <ul className="divide-y divide-line">{rows.map((d) => <li key={d.date} className="flex min-h-12 flex-wrap items-center gap-x-4 px-4 py-2 sm:px-5"><span className="w-28 font-medium">{shortDay(d.date)}</span><span className="flex-1">{hours(d)}</span>{d.late && <Badge tone="gold">Late</Badge>}</li>)}</ul>}</Loaded></Card>
    </Page>
  );
}

/** For a tablet by the gate. Nobody is signed in on it, and it shows no names. */
export function ClockScreen() {
  const { school, key } = useParams();
  const [d, setD] = useState<{ school: string; qr: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer = 0, stopped = false;
    const load = async () => {
      let wait = 5000;
      try { const x = await api<{ school: string; qr: string; nextIn: number }>('GET', `/staff-attendance/screen/${school}/${key}`); if (stopped) return; setD(x); setProblem(null); wait = x.nextIn + 200; } catch (e) { if (stopped) return; setProblem((e as Error).message); setD(null); }
      timer = window.setTimeout(load, wait);
    };
    void load();
    const tick = setInterval(() => setNow(new Date()), 1000);
    // Keeps the tablet awake, where the browser allows it.
    const awake = () => { if (document.visibilityState === 'visible') void navigator.wakeLock?.request('screen').catch(() => {}); };
    awake(); document.addEventListener('visibilitychange', awake);
    return () => { stopped = true; clearTimeout(timer); clearInterval(tick); document.removeEventListener('visibilitychange', awake); };
  }, [school, key]);
  return (
    <main className="grid min-h-dvh place-items-center bg-brand p-6 text-on-brand">
      <div className="flex max-w-5xl flex-col items-center gap-8 text-center landscape:flex-row landscape:gap-16 landscape:text-left">
        {d ? <img src={d.qr} alt="Code to scan" className="w-[min(80vw,60dvh)] rounded-3xl bg-[#fff] p-3 landscape:w-[min(45vw,80dvh)]" /> : <div className="grid aspect-square w-[min(80vw,50dvh)] place-items-center rounded-3xl border-2 border-dashed border-current p-6 text-lg" role="status">{problem ?? 'One moment…'}</div>}
        <div><Glyph className="mx-auto size-12 landscape:mx-0" /><p className="mt-4 text-lg font-semibold text-accent-on-brand">{d?.school}</p>
          <p className="font-display text-7xl font-bold tabular-nums sm:text-8xl">{now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Accra' })}</p>
          <p className="mt-4 text-xl">Staff: scan with your phone’s camera when you arrive and when you leave.</p></div>
      </div>
    </main>
  );
}
