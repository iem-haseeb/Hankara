import { useState } from 'react';
import { api, useCurrent, useGet, useSend } from '../api';
import { canPush, isApplePhone, pushChoice, pushOff, pushOn, pushTest } from '../push';
import { toast } from '../state';
import { Badge, Button, Card, ErrorNote, Tick } from '../ui';

/** Switches notices on for this one phone or computer. `offer` shows it only to those who could still switch it on. */
export function PushCard({ offer }: { offer?: boolean }) {
  const { me } = useCurrent(), who = me.membershipId;
  const key = useGet<{ key: string | null }>('/push').data?.key;
  const [on, setOn] = useState(() => (canPush() ? pushChoice(who) : null));
  const refresh = () => setOn(pushChoice(who));
  const start = useSend((hide: boolean) => pushOn(who!, key!, hide), () => { refresh(); toast('Notices are on for this device.'); });
  const stop = useSend(pushOff, () => { refresh(); toast('Notices are off for this device.'); });
  const test = useSend(pushTest, () => toast('Sent. It should appear in a moment.'));
  if (!who || !key || (offer && on)) return null;
  if (!canPush()) return isApplePhone()
    ? <Card title="Notices on this phone"><p>On an iPhone or iPad, first add this app to your Home Screen: tap Share, then “Add to Home Screen”. Open it from there and come back to this page.</p></Card>
    : offer ? null : <Card title="Notices on this device"><p className="text-soft">This browser cannot show notices. Try Chrome, Edge, Firefox or Safari.</p></Card>;
  return (
    <Card title={<>Notices on this device {on && <Badge tone="green">On</Badge>}</>}>
      <div className="space-y-4">
        <p>{on ? 'New notices appear here even when the app is closed.' : 'See new notices, such as fees and absences, even when the app is closed.'} Nothing is sent between 21:00 and 06:00.</p>
        {on && <Tick label="Hide the details" hint="The screen only says that there is a new notice. Good for a shared phone." checked={on.hide} disabled={start.isPending} onChange={(e) => start.mutate(e.target.checked)} />}
        <ErrorNote error={start.error ?? stop.error ?? test.error} />
        <div className="flex flex-wrap gap-2">{on ? <><Button look="secondary" busy={test.isPending} onClick={() => test.mutate()}>Send a test</Button><Button look="danger" busy={stop.isPending} onClick={() => stop.mutate()}>Switch off</Button></>
          : <Button busy={start.isPending} onClick={() => start.mutate(false)}>Switch on</Button>}</div>
      </div>
    </Card>
  );
}
export function FeeEmails() {
  const s = useGet<{ feeEmails: boolean }>('/notices/settings');
  const save = useSend((feeEmails: boolean) => api('PUT', '/notices/settings', { feeEmails }), () => toast('Saved.'));
  if (!s.data) return null;
  return <Card title="Emails"><div className="space-y-3"><Tick label="Send me emails from the school" hint="Fee reminders, and important announcements. They always show in the app too." checked={s.data.feeEmails} disabled={save.isPending} onChange={(e) => save.mutate(e.target.checked)} /><ErrorNote error={save.error} /></div></Card>;
}
