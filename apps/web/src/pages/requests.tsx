import { FILE_LIMIT, REQUEST_KINDS, REQUEST_STATUS, type RequestKind, type RequestStatus } from '@hankra/shared';
import { CalendarOff, ChevronRight, CircleHelp, Clock, FileText, UserCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, useCurrent, useGet, useSend, type LearningFile } from '../api';
import { toast } from '../state';
import { Avatar, Badge, Button, Card, Dialog, ErrorNote, Field, fieldErrors, formValues, linkStyle, Page, Select, showDate, showTime, Skeleton, Tabs, TextArea } from '../ui';
import { between, thisDay } from './attendance-parts';
import { Steps } from './figures';
import { ACCEPT, EditFiles, Facts, Files, Prose, sendFile } from './parts';

type Req = { id: string; kind: RequestKind; details: string; startsOn: string | null; endsOn: string | null; atTime: string | null; status: RequestStatus; sentBy: string; createdAt: string; seenAt: string | null; seenBy: string | null; answeredAt: string | null; answeredBy: string | null; answer: string | null; answerSeenAt: string | null; files: LearningFile[]; student: { id: string; fullName: string; className: string | null; photoId: string | null } };
type Lists = { mine: Req[] | null; waiting: Req[] | null; done: Req[] | null };
const ICON = { ABSENCE: CalendarOff, EARLY_PICKUP: Clock, OTHER_COLLECTOR: UserCheck, DOCUMENT: FileText, OTHER: CircleHelp } as const;
const HINT: Record<RequestKind, string> = { ABSENCE: 'Ask for days off', EARLY_PICKUP: 'Take your child before the end', OTHER_COLLECTOR: 'A person the school does not know yet', DOCUMENT: 'A certificate, a letter, a copy', OTHER: 'Anything else you need' };
export const RequestBadge = ({ status, seen }: { status: RequestStatus; seen?: boolean }) => <Badge tone={status === 'APPROVED' ? 'green' : status === 'DECLINED' ? 'red' : status === 'WAITING' ? 'gold' : 'plain'}>{status === 'WAITING' && seen ? 'Read, waiting for an answer' : REQUEST_STATUS[status]}</Badge>;
const days = (r: Req) => r.startsOn && [between(r.startsOn, r.endsOn ?? r.startsOn), r.atTime && `at ${r.atTime}`].filter(Boolean).join(' ');

function Row({ r, mine }: { r: Req; mine?: boolean }) {
  const Icon = ICON[r.kind], isNew = mine ? !!r.answeredAt && !r.answerSeenAt : r.status === 'WAITING' && !r.seenAt;
  return <li><Link to={`/requests/${r.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 hover:bg-page sm:flex-nowrap sm:px-5">
    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-ink/8 text-brand-ink"><Icon className="size-5" aria-hidden /></span>
    <span className="min-w-0 flex-1 basis-44"><span className="font-semibold">{REQUEST_KINDS[r.kind].label}</span>{isNew && <> <Badge tone="gold">New</Badge></>}<span className="block text-sm text-soft">{[`${r.student.fullName}${mine ? '' : `, ${r.student.className ?? 'no class'}`}`, days(r)].filter(Boolean).join(' · ')}</span><span className="block truncate text-sm">{r.details}</span></span>
    <span className="text-right text-sm max-sm:flex max-sm:w-full max-sm:items-center max-sm:justify-between"><RequestBadge status={r.status} seen={!!r.seenAt} /><span className="mt-1 block text-soft">{showTime(r.answeredAt ?? r.createdAt)}</span></span><ChevronRight className="size-4 shrink-0 text-soft max-sm:hidden" aria-hidden /></Link></li>;
}
const List = ({ rows, mine, empty }: { rows: Req[]; mine?: boolean; empty: string }) => <Card flush>{rows.length ? <ul className="divide-y divide-line">{rows.map((r) => <Row key={r.id} r={r} mine={mine} />)}</ul> : <p className="px-5 py-8 text-center text-soft">{empty}</p>}</Card>;

export function Requests() {
  const q = useGet<Lists>('/requests', { every: 60_000 }), d = q.data;
  const [params, setParams] = useSearchParams();
  const asking = params.has('new'), child = params.get('child'), kind = params.get('kind');
  const tabs = [...(d?.waiting ? [{ id: 'waiting', label: `To answer${d.waiting.length ? ` (${d.waiting.length})` : ''}` }, { id: 'done', label: 'Answered' }] : []), ...(d?.mine ? [{ id: 'mine', label: 'My requests' }] : [])];
  const tab = tabs.find((t) => t.id === params.get('show'))?.id ?? tabs[0]?.id;
  return (
    <Page title="Requests" intro={d?.waiting ? 'What families ask the school. They see when you have read it, and what you answer.' : 'Ask the school for a day off, an early pick-up, a document, or anything else. You see when it is read and answered.'}
      action={d?.mine && <Button onClick={() => setParams({ show: 'mine', new: '1' })}>Ask the school</Button>}>
      {!d ? (q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={5} />) : <>
        <Tabs tabs={tabs} value={tab ?? ''} onChange={(show) => setParams({ show })} />
        {tab === 'waiting' && <List rows={d.waiting!} empty="Nobody is waiting for an answer." />}
        {tab === 'done' && <List rows={d.done!} empty="Nothing answered yet." />}
        {tab === 'mine' && <List rows={d.mine!} mine empty="You have not asked for anything yet." />}
      </>}
      {asking && d?.mine && <Ask child={child} first={kind && kind in REQUEST_KINDS ? kind as RequestKind : null} onClose={() => setParams({ show: 'mine' }, { replace: true })} />}
    </Page>
  );
}

function Ask({ child, first, onClose }: { child: string | null; first: RequestKind | null; onClose: () => void }) {
  const go = useNavigate();
  // Own children only. /students would also list the class of a parent who teaches here.
  const kids = useGet<{ id: string; fullName: string }[]>('/transport/mine').data;
  const [kind, setKind] = useState<RequestKind | null>(first);
  const [files, setFiles] = useState<File[]>([]);
  const send = useSend(async (v: Record<string, string>) => {
    const { id } = await api<{ id: string }>('POST', '/requests', { ...v, kind, endsOn: v.endsOn || null });
    // The request is with the school already. A file that fails can be added again on its page.
    try { for (const f of files) await sendFile(`/requests/${id}/files`, f); return { id, problem: null }; } catch (e) { return { id, problem: e instanceof Error ? e.message : 'The files could not be added.' }; }
  }, ({ id, problem }) => { toast(problem ? `Sent, but without the file. ${problem}` : 'Sent to the school.', !!problem); void go(`/requests/${id}`, { replace: true }); });
  const e = fieldErrors(send.error);
  return (
    <Dialog title="Ask the school" onClose={onClose}>
      {!kind ? <ul className="space-y-2">{(Object.keys(REQUEST_KINDS) as RequestKind[]).map((k) => { const Icon = ICON[k]; return <li key={k}><button type="button" onClick={() => setKind(k)} className="flex min-h-15 w-full items-center gap-4 rounded-xl border border-line px-4 py-2.5 text-left hover:bg-page"><Icon className="size-5 shrink-0 text-brand-ink" aria-hidden /><span className="flex-1"><span className="block font-semibold">{REQUEST_KINDS[k].label}</span><span className="text-sm text-soft">{HINT[k]}</span></span><ChevronRight className="size-4 text-soft" aria-hidden /></button></li>; })}</ul>
        : !kids ? <Skeleton rows={3} /> : <form className="space-y-4" onSubmit={(x) => { x.preventDefault(); send.mutate(formValues(x.currentTarget)); }}>
          <p className="flex items-center justify-between gap-3"><strong>{REQUEST_KINDS[kind].label}</strong><button type="button" className={linkStyle} onClick={() => setKind(null)}>Change</button></p>
          {kids.length > 1 ? <Select label="Child" name="studentId" defaultValue={child ?? kids[0]!.id}>{kids.map((k) => <option key={k.id} value={k.id}>{k.fullName}</option>)}</Select> : <input type="hidden" name="studentId" value={kids[0]?.id ?? ''} />}
          {REQUEST_KINDS[kind].dated && <div className="grid gap-4 sm:grid-cols-2"><Field label={kind === 'ABSENCE' ? 'First day' : 'Day'} name="startsOn" type="date" required min={thisDay()} defaultValue={thisDay()} error={e.startsOn} />
            {kind === 'ABSENCE' && <Field label="Last day" name="endsOn" type="date" min={thisDay()} error={e.endsOn} hint="Leave empty for one day." />}{kind === 'EARLY_PICKUP' && <Field label="Time" name="atTime" type="time" required error={e.atTime} />}</div>}
          <TextArea label={kind === 'ABSENCE' ? 'Why?' : kind === 'OTHER_COLLECTOR' ? 'Who comes, and their phone number' : kind === 'DOCUMENT' ? 'What do you need, and what for?' : kind === 'EARLY_PICKUP' ? 'Why, and who comes?' : 'What would you like to ask?'} name="details" rows={4} required maxLength={2000} error={e.details} hint="The class teacher and the school office read this." />
          <Field label="Files (optional)" type="file" multiple accept={ACCEPT} hint={`A letter, an ID card, a photo. Up to ${FILE_LIMIT.count} files of 5 MB.`} error={files.length > FILE_LIMIT.count ? `Choose up to ${FILE_LIMIT.count} files` : undefined} onChange={(x) => setFiles([...(x.target.files ?? [])])} />
          <ErrorNote error={send.error} /><Button type="submit" busy={send.isPending} disabled={files.length > FILE_LIMIT.count}>Send to the school</Button>
        </form>}
    </Dialog>
  );
}

export function RequestPage() {
  const { id } = useParams();
  const { can } = useCurrent();
  const q = useGet<Req & { mine: boolean; canAnswer: boolean }>(`/requests/${id}`), r = q.data;
  const [text, setText] = useState('');
  const answer = useSend((approve: boolean) => api('PUT', `/requests/${id}/answer`, { approve, answer: text }), () => toast('Your answer is sent.'));
  const back = useSend(() => api('POST', `/requests/${id}/withdraw`), () => toast('Taken back.'));
  const top = <Link to="/requests" className={`${linkStyle} inline-block`}>All requests</Link>;
  if (!r) return <div className="space-y-3">{top}{q.error ? <ErrorNote error={q.error} /> : <Skeleton rows={6} />}</div>;
  const ended = r.status === 'APPROVED' || r.status === 'DECLINED', gone = r.status === 'WITHDRAWN', e = fieldErrors(answer.error);
  const student = can('students.view.all', 'students.view.assigned', 'students.view.children') ? <Link to={`/students/${r.student.id}`} className={linkStyle}>{r.student.fullName}</Link> : r.student.fullName;
  return (
    <div className="space-y-5">
      {top}
      <Page title={REQUEST_KINDS[r.kind].label} intro={<>For {student}, {r.student.className ?? 'no class'}</>} action={<RequestBadge status={r.status} />}>
        {!gone && <Card><Steps steps={[
          { label: 'Sent', note: showTime(r.createdAt), done: true }, { label: r.seenAt ? 'Read' : 'Not read yet', note: r.seenAt && `${r.seenBy}, ${showTime(r.seenAt)}`, done: !!r.seenAt },
          { label: ended ? REQUEST_STATUS[r.status] : 'Answer', note: r.answeredAt && `${r.answeredBy}, ${showTime(r.answeredAt)}`, done: ended, bad: r.status === 'DECLINED' },
          ...(!r.mine ? [{ label: r.answerSeenAt ? 'Family has read it' : 'Read by the family', note: r.answerSeenAt && showTime(r.answerSeenAt), done: !!r.answerSeenAt }] : []),
        ]} /></Card>}
        <div className="grid items-start gap-4 lg:grid-cols-2 xl:gap-6">
          <Card title={r.mine ? 'What you asked' : <span className="flex items-center gap-3"><Avatar name={r.sentBy} />{r.sentBy}</span>}><div className="space-y-4">
            <Prose>{r.details}</Prose>
            {r.startsOn && <Facts rows={[[r.endsOn && r.endsOn !== r.startsOn ? 'Days' : 'Day', days(r)]]} />}
            {r.mine && r.status === 'WAITING' ? <EditFiles files={r.files} path={`/requests/${r.id}/files`} /> : <Files files={r.files} />}
            {r.mine && r.status === 'WAITING' && <div className="border-t border-line pt-4"><Button look="danger" busy={back.isPending} onClick={() => { if (confirm('Take this request back?')) back.mutate(); }}>Take it back</Button></div>}
            <ErrorNote error={back.error} /></div></Card>
          {r.canAnswer ? <Card title="Your answer"><div className="space-y-4">
            <TextArea label="Message to the family" rows={4} maxLength={1000} value={text} onChange={(x) => setText(x.target.value)} error={e.answer} hint="Needed when you decline." />
            {r.kind === 'ABSENCE' && <p className="text-sm text-soft">If you approve, the register shows these days as excused.</p>}{r.kind === 'OTHER_COLLECTOR' && <p className="text-sm text-soft">If you approve, the bus escort sees this on that day. Check who it is first.</p>}
            {!e.answer && <ErrorNote error={answer.error} />}
            <div className="flex flex-wrap gap-2"><Button busy={answer.isPending && answer.variables} disabled={answer.isPending} onClick={() => answer.mutate(true)}>Approve</Button><Button look="danger" busy={answer.isPending && !answer.variables} disabled={answer.isPending} onClick={() => answer.mutate(false)}>Decline</Button></div></div></Card>
            : <Card title="The school’s answer">{ended ? <div className="space-y-2">{r.answer ? <Prose>{r.answer}</Prose> : <p>{REQUEST_STATUS[r.status]}, without a message.</p>}<p className="text-sm text-soft">{r.answeredBy}, {showDate(r.answeredAt!)}</p></div> : <p className="text-soft">{gone ? 'You took this back.' : r.seenAt ? 'The school has read this. You get a notice with the answer.' : 'You get a notice as soon as someone answers.'}</p>}</Card>}
        </div>
      </Page>
    </div>
  );
}
