import { money, type ReminderRules } from '@hankra/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, useCurrent, useGet, useSend } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, ErrorNote, Field, fieldErrors, formValues, linkStyle, Loaded, showDate, showTime, Skeleton, Tick } from '../ui';
import { plural } from './fee-office';

type Settings = { reminders: ReminderRules; setBy: string | null; setAt: string | null };
type Sent = { id: string; at: string; amount: number; people: number; sentBy: string | null; student: { id: string; fullName: string; className: string | null } };

export function Reminders() {
  const s = useGet<Settings>('/fees/settings');
  const log = useGet<Sent[]>('/fees/reminders');
  return (
    <div className="space-y-4">
      {!s.data ? (s.error ? <ErrorNote error={s.error} /> : <Skeleton rows={4} />) : <Rules key={s.data.setAt} s={s.data} />}
      <Card flush title="Reminders sent"><Loaded query={log} empty="No reminders have gone out yet.">{(rows) => <ul className="divide-y divide-line">{rows.map((r) => (
        <li key={r.id} className="flex items-start justify-between gap-4 px-4 py-3 sm:px-5"><div className="min-w-0"><Link to={`/students/${r.student.id}?tab=fees`} className={linkStyle}>{r.student.fullName}</Link><p className="text-sm text-soft">{[r.student.className, showTime(r.at), r.sentBy ? `sent by ${r.sentBy}` : 'sent by itself', plural(r.people, 'parent')].filter(Boolean).join(' · ')}</p></div><strong className="shrink-0 tabular-nums">{money(r.amount)}</strong></li>))}</ul>}</Loaded></Card>
    </div>
  );
}

function Rules({ s }: { s: Settings }) {
  const { can } = useCurrent(), setup = can('fees.setup'), r = s.reminders;
  const [isOn, setOn] = useState(r.isOn), [email, setEmail] = useState(r.email);
  const save = useSend((v: Record<string, string>) => api('PUT', '/fees/reminder-rules', { ...v, isOn, email }), () => toast('Reminder rules saved.'));
  const e = fieldErrors(save.error);
  return (
    <Card title={<>Automatic reminders <Badge tone={r.isOn ? 'green' : 'plain'}>{r.isOn ? 'On' : 'Off'}</Badge></>}>
      <form className="space-y-4" onSubmit={(x) => { x.preventDefault(); save.mutate(formValues(x.currentTarget)); }}>
        <p className="max-w-3xl text-soft">Parents with an account get a notice in the app and on their phone, and an email if you allow it. A parent with several children gets one message. Nothing goes out between 21:00 and 06:00.</p>
        <fieldset disabled={!setup} className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2"><Tick label="Send reminders by themselves" hint="Off: reminders go out only when the office sends them." checked={isOn} onChange={(x) => setOn(x.target.checked)} /><Tick label="Also by email" hint="Parents can switch these emails off for themselves." checked={email} onChange={(x) => setEmail(x.target.checked)} /></div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Days before fees are due" name="beforeDays" type="number" min={0} max={30} required defaultValue={r.beforeDays} error={e.beforeDays} hint="0 means no reminder beforehand." />
            <Field label="First reminder, days after" name="afterDays" type="number" min={1} max={60} required defaultValue={r.afterDays} error={e.afterDays} />
            <Field label="Then every, days" name="everyDays" type="number" min={3} max={60} required defaultValue={r.everyDays} error={e.everyDays} />
            <Field label="At most, reminders for late fees" name="atMost" type="number" min={1} max={12} required defaultValue={r.atMost} error={e.atMost} />
            <Field label="Only if at least this is owed, GH₵" name="leastOwed" inputMode="decimal" maxLength={12} defaultValue={r.leastOwed ? (r.leastOwed / 100).toFixed(2) : ''} error={e.leastOwed} hint="Empty means any amount." />
            <Field label="Time of day" name="sendAt" type="time" min="06:00" max="20:59" required defaultValue={r.sendAt} error={e.sendAt} />
          </div>
        </fieldset>
        <ErrorNote error={save.error} />
        <div className="flex flex-wrap items-center gap-3">{setup && <Button type="submit" busy={save.isPending}>Save</Button>}{s.setBy && <p className="text-sm text-soft">Last changed by {s.setBy} on {showDate(s.setAt!)}</p>}</div>
      </form>
    </Card>
  );
}
