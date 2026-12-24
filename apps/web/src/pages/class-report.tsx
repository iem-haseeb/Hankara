import { COMMENT_KINDS, COMMENTS, ordinal, type CommentKind, type GradeType, type Grading } from '@hankra/shared';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, photoUrl, useGet, useSend } from '../api';
import { toast } from '../state';
import { ActionBar, Avatar, Badge, Button, Card, Dialog, ErrorNote, linkStyle, Notice, Page, showTime, Skeleton, TextArea } from '../ui';
import { PaperButton } from './paper';
import { ExcelButton } from './period';
import type { BankRow } from './grading';
import { SendBack, StageBadge, TermPicker, type Stage } from './results-parts';

type Student = { id: string; fullName: string; photoId: string | null; average: number | null; place: number | null; attendance: { here: number; marked: number }; cardId: string | null; seenAt: string | null; subjects: { courseId: string; total: number | null; grade: string | null; remark: string | null }[]; comments: Record<CommentKind, string | null> };
type Report = {
  id: string; name: string; term: { id: string; name: string; year: string }; teachers: string[]; grading: Grading; stage: Stage; returned: string | null; submittedBy: string | null; publishedBy: string | null;
  can: { comment: boolean; headRemark: boolean; submit: boolean; approve: boolean };
  subjects: { id: string; name: string; teacher: string | null; gradeType: GradeType; used: boolean; handedIn: boolean; count: number; average: number | null; highest: number | null; lowest: number | null }[]; students: Student[];
};

export function ClassReportPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const q = useGet<Report>(`/results/classes/${id}${params.get('term') ? `?termId=${params.get('term')}` : ''}`);
  const [open, setOpen] = useState<number | null>(null);
  const [back, setBack] = useState<'send-back' | 'withdraw' | null>(null);
  const d = q.data;
  const step = useSend((s: 'submit' | 'publish') => api('POST', `/results/classes/${id}/${s}`, { termId: d!.term.id }).then(() => s), (s) => toast(s === 'submit' ? 'Sent to the Headteacher.' : 'Published. Families have been told.'));
  if (!d) return <Page title="Class report">{q.error ? <ErrorNote error={q.error} /> : <Card flush><Skeleton rows={8} /></Card>}</Page>;
  const used = d.subjects.filter((s) => s.used), waiting = used.filter((s) => !s.handedIn), at = `?term=${d.term.id}`;
  const written = d.students.filter((s) => s.comments.teacherRemark).length;
  const scored = used.filter((s) => s.average !== null);

  return (
    <Page title={`${d.name} reports`} intro={d.teachers.length ? `Class teacher: ${d.teachers.join(', ')}` : 'No class teacher'} action={<div className="flex w-full flex-wrap items-end gap-2 sm:w-auto"><div className="w-full sm:w-52"><TermPicker value={d.term.id} onChange={(term) => setParams({ term })} /></div>{used.length > 0 && d.students.length > 0 && <><PaperButton label="Class report" path={`/results/classes/${d.id}/report?termId=${d.term.id}&format=pdf`} title={`${d.name}: class report`} file={`class-report-${d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`} /><ExcelButton path={`/results/classes/${d.id}/report?termId=${d.term.id}&format=xlsx`} /></>}</div>}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><StageBadge stage={d.stage} />{d.stage === 'SENT' && <span className="text-sm text-soft">Sent by {d.submittedBy}</span>}{d.stage === 'PUBLISHED' && <span className="text-sm text-soft">Approved by {d.publishedBy}. Opened by {d.students.filter((s) => s.seenAt).length} of {d.students.filter((s) => s.cardId).length} families.</span>}<Link className={linkStyle} to={`/results/classes/${d.id}/cards${at}`}>{d.stage === 'PUBLISHED' ? 'See and print all cards' : 'See the cards as they are now'}</Link></div>
      {d.returned && d.stage === 'OPEN' && <Notice><strong>Sent back:</strong> {d.returned}</Notice>}

      <div className="grid items-start gap-4 2xl:grid-cols-[1fr_22rem]">
        <Card flush title="Students">{!d.students.length ? <p className="px-5 py-6 text-soft">No students in this class for this term.</p> : <>
          <ul className="divide-y divide-line md:hidden">{d.students.map((s, i) => <li key={s.id}><button type="button" onClick={() => setOpen(i)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-page"><Avatar name={s.fullName} photo={photoUrl(s)} /><span className="min-w-0 flex-1"><span className="block font-medium">{s.fullName}</span><span className="text-sm text-soft">{s.comments.teacherRemark ? 'Remark written' : 'No remark yet'}{s.place && ` · ${ordinal(s.place)}`}{d.stage === 'PUBLISHED' && (s.seenAt ? ' · opened' : ' · not opened')}</span></span><span className="text-lg font-semibold tabular-nums">{s.average === null ? '–' : `${s.average}%`}</span></button></li>)}</ul>
          <div className="overflow-x-auto max-md:hidden" tabIndex={0} role="region" aria-label="Marks of the class"><table className="w-full text-sm">
            <thead><tr className="border-b border-line align-bottom"><th scope="col" className="sticky left-0 z-[1] bg-surface px-5 py-2.5 text-left">Student</th>{used.map((s) => <th key={s.id} scope="col" className="px-2 py-2.5 text-center text-xs font-medium">{s.name}</th>)}<th scope="col" className="px-2 py-2.5 text-center">Average</th><th scope="col" className="px-2 py-2.5 text-center">Place</th><th scope="col" className="px-2 py-2.5 text-center">Days</th><th scope="col" className="px-5 py-2.5 text-right">Remark</th>{d.stage === 'PUBLISHED' && <th scope="col" className="px-5 py-2.5 text-right">Family</th>}</tr></thead>
            <tbody>{d.students.map((s, i) => <tr key={s.id} className="border-b border-line last:border-0"><th scope="row" className="sticky left-0 z-[1] bg-surface px-5 py-2 text-left font-medium"><button type="button" onClick={() => setOpen(i)} className="min-h-11 lg:min-h-9 text-left hover:underline">{s.fullName}</button></th>
              {used.map((u) => { const r = s.subjects.find((x) => x.courseId === u.id); return <td key={u.id} className="px-2 text-center tabular-nums">{r?.total !== null && r ? <>{r.total} <span className="text-soft">{r.grade}</span></> : <span className="text-xs text-soft">{r?.remark ?? '–'}</span>}</td>; })}
              <td className="px-2 text-center font-semibold tabular-nums">{s.average ?? '–'}</td><td className="px-2 text-center">{s.place ? ordinal(s.place) : '–'}</td><td className="px-2 text-center whitespace-nowrap">{s.attendance.marked ? `${s.attendance.here}/${s.attendance.marked}` : '–'}</td>
              <td className="px-5 text-right"><button type="button" onClick={() => setOpen(i)} className={linkStyle}>{s.comments.teacherRemark ? 'Written' : d.can.comment ? 'Write' : 'None'}</button></td>{d.stage === 'PUBLISHED' && <td className="px-5 text-right whitespace-nowrap">{s.seenAt ? <span title={showTime(s.seenAt)}>Opened</span> : <span className="text-soft">Not opened</span>}</td>}</tr>)}</tbody>
          </table></div></>}
        </Card>
        <div className="space-y-4">
          <Card flush title="Subjects"><ul className="divide-y divide-line">{d.subjects.map((s) => (
            <li key={s.id}><Link to={`/results/courses/${s.id}${at}`} className="flex min-h-12 items-center gap-2 px-4 py-2 hover:bg-page sm:px-5"><span className="min-w-0 flex-1">{s.name}</span>{s.handedIn ? <Badge tone="green">Handed in</Badge> : s.used ? <Badge tone="gold">Still open</Badge> : <span className="text-sm text-soft">Not on the reports</span>}</Link></li>
          ))}</ul></Card>
          {scored.length > 0 && <Card title="How the class did"><ul className="space-y-3">{scored.map((s) => (
            <li key={s.id} className="text-sm"><p className="flex justify-between gap-2"><span>{s.name}</span><strong className="tabular-nums">{s.average}%</strong></p>
              <div className="relative mt-1 h-2.5" title={`Lowest ${s.lowest}, average ${s.average}, highest ${s.highest}`}><span className="absolute inset-y-[4px] inset-x-0 rounded bg-line" /><span className="absolute inset-y-0.5 rounded bg-mark/45" style={{ left: `${s.lowest}%`, width: `${s.highest! - s.lowest!}%` }} /><span className="absolute inset-y-0 w-1 -translate-x-1/2 rounded bg-ink" style={{ left: `${s.average}%` }} /></div>
              <p className="mt-0.5 text-xs text-soft">Lowest {s.lowest}, highest {s.highest}</p></li>
          ))}</ul></Card>}
        </div>
      </div>

      <ErrorNote error={step.error} />
      {(d.can.submit || d.can.approve) && d.students.length > 0 && <ActionBar>
        <p className="min-w-0 flex-1 basis-52 text-sm">{d.stage === 'PUBLISHED' ? 'Families can see these cards.' : d.stage === 'SENT' ? 'Check the marks and remarks, then approve.' : waiting.length ? `Still open: ${waiting.map((s) => s.name).join(', ')}` : !used.length ? 'No marks yet.' : `All marks are in. ${written} of ${d.students.length} remarks written.`}</p>
        <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:*:flex-1">
          {d.can.submit && <Button look={d.can.approve ? 'secondary' : 'primary'} disabled={!used.length || waiting.length > 0} busy={step.isPending} onClick={() => { if (written === d.students.length || confirm(`${d.students.length - written} remarks are not written yet. Send anyway?`)) step.mutate('submit'); }}>Send for approval</Button>}
          {d.can.approve && d.stage === 'SENT' && <><Button look="secondary" onClick={() => setBack('send-back')}>Send back</Button><Button busy={step.isPending} onClick={() => { if (confirm(`Publish ${d.students.length} report cards? Families see them at once.`)) step.mutate('publish'); }}>Approve and publish</Button></>}
          {d.can.approve && d.stage === 'PUBLISHED' && <Button look="danger" onClick={() => setBack('withdraw')}>Take the cards back</Button>}
        </div>
      </ActionBar>}
      {back && <SendBack title={back === 'withdraw' ? 'Take the cards back' : 'Send the reports back'} warn={back === 'withdraw' ? 'Families stop seeing these cards at once. The class teacher can then correct and send them again.' : undefined} path={`/results/classes/${d.id}/${back}`} termId={d.term.id} done={back === 'withdraw' ? 'The cards were taken back.' : 'Sent back to the class teacher.'} onClose={() => setBack(null)} />}
      {open !== null && d.students[open] && <Remarks key={d.students[open].id} d={d} s={d.students[open]} onClose={() => setOpen(null)} go={(n) => setOpen(open + n)} first={open === 0} last={open === d.students.length - 1} />}
    </Page>
  );
}

function Remarks({ d, s, onClose, go, first, last }: { d: Report; s: Student; onClose: () => void; go: (n: number) => void; first: boolean; last: boolean }) {
  const bank = useGet<BankRow[]>('/results/comments').data ?? [];
  const [v, setV] = useState(() => Object.fromEntries(COMMENT_KINDS.map((k) => [k, s.comments[k] ?? ''])) as Record<CommentKind, string>);
  const mine = COMMENT_KINDS.filter((k) => (k === 'headRemark' ? d.can.headRemark : d.can.comment));
  const changed = mine.filter((k) => v[k].trim() !== (s.comments[k] ?? ''));
  const save = useSend(async (_: number) => { if (changed.length) await api('PUT', `/results/classes/${d.id}/students/${s.id}`, { termId: d.term.id, ...Object.fromEntries(changed.map((k) => [k, v[k]])) }); });
  const leave = (n: number) => save.mutate(n, { onSuccess: () => (n ? go(n) : onClose()) });
  return (
    <Dialog title={s.fullName} onClose={() => { if (!changed.length || confirm('Leave without saving these remarks?')) onClose(); }} wide><div className="space-y-4">
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-soft">{s.average !== null && <span>Average <strong className="text-ink">{s.average}%</strong></span>}{s.place && <span>{ordinal(s.place)} of {d.students.length}</span>}{s.attendance.marked > 0 && <span>At school {s.attendance.here} of {s.attendance.marked} days</span>}</p>
      <ul className="flex flex-wrap gap-2 text-sm">{s.subjects.map((x) => <li key={x.courseId} className="rounded-lg border border-line px-2.5 py-1">{d.subjects.find((u) => u.id === x.courseId)?.name} <strong>{x.total !== null ? `${x.total} ${x.grade}` : (x.remark ?? '–')}</strong></li>)}</ul>
      <div className="grid gap-4 md:grid-cols-2">{COMMENT_KINDS.map((k) => (
        <div key={k} className={k.endsWith('Remark') ? 'md:col-span-2' : ''}>{mine.includes(k) ? <>
          <TextArea label={COMMENTS[k]} value={v[k]} maxLength={400} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
          {bank.some((b) => b.kind === k) && <select aria-label={`Pick a sentence for ${COMMENTS[k]}`} value="" onChange={(e) => setV({ ...v, [k]: [v[k].trim(), e.target.value].filter(Boolean).join(' ') })} className="mt-1.5 min-h-11 w-full min-w-0 rounded-xl border border-line bg-page px-3 text-base text-soft sm:text-sm lg:min-h-9"><option value="">Pick from the comments bank…</option>{bank.filter((b) => b.kind === k).map((b) => <option key={b.id}>{b.text}</option>)}</select>}
        </> : <><p className="text-sm font-semibold">{COMMENTS[k]}</p><p className={s.comments[k] ? '' : 'text-soft'}>{s.comments[k] ?? 'Not written'}</p></>}</div>
      ))}</div>
      <ErrorNote error={save.error} />
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="flex gap-2"><Button look="secondary" disabled={first} onClick={() => leave(-1)}>Previous</Button><Button look={mine.length ? 'primary' : 'secondary'} disabled={last} busy={save.isPending} onClick={() => leave(1)}>{changed.length ? 'Save and next' : 'Next'}</Button></span>{mine.length > 0 && <Button look="secondary" onClick={() => leave(0)}>Save and close</Button>}</div>
    </div></Dialog>
  );
}
