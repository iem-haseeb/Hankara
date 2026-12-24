import { bandText, COMMENT_KINDS, gradeKey, COMMENTS, ordinal, type IssuedCard } from '@hankra/shared';
import { Link, useParams, useSearchParams } from 'react-router';
import { useCurrent, useGet } from '../api';
import { PaperButton } from './paper';
import { BrandMark, Card, ErrorNote, linkStyle, Notice, Page, showDate, Skeleton } from '../ui';


export function CardPage() {
  const { id } = useParams();
  const q = useGet<IssuedCard>(`/results/cards/${id}`);
  if (!q.data) return <Page title="Report card">{q.error ? <ErrorNote error={q.error} /> : <Card flush><Skeleton rows={8} /></Card>}</Page>;
  return <div className="mx-auto max-w-4xl space-y-4 print:max-w-none"><div className="flex flex-wrap items-center justify-between gap-3 print:hidden"><Link to="/results" className={linkStyle}>All report cards</Link><PaperButton path={`/results/cards/${id}/pdf`} title="Report card" file={`report-card-${q.data.student.admissionNo}`} /></div><ReportCard c={q.data} /></div>;
}
export function ClassCardsPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const term = params.get('term');
  const q = useGet<{ draft: boolean; cards: IssuedCard[] }>(`/results/classes/${id}/cards${term ? `?termId=${term}` : ''}`);
  if (!q.data) return <Page title="Report cards">{q.error ? <ErrorNote error={q.error} /> : <Card flush><Skeleton rows={8} /></Card>}</Page>;
  return <div className="mx-auto max-w-4xl space-y-5 print:max-w-none print:space-y-0">
    <div className="flex flex-wrap items-center justify-between gap-3 print:hidden"><Link to={`/results/classes/${id}${term ? `?term=${term}` : ''}`} className={linkStyle}>Back to the class</Link>{!q.data.draft && <PaperButton path={`/results/classes/${id}/cards/pdf${term ? `?termId=${term}` : ''}`} title="Report cards of the class" file="report-cards" />}</div>
    {q.data.draft && <Notice>A draft of what families will get. It can be printed once it is approved.</Notice>}
    {q.data.cards.map((c) => <ReportCard key={c.student.id} c={c} draft={q.data.draft} />)}
    {!q.data.cards.length && <Card><p className="text-soft">There is nobody in this class for this term.</p></Card>}
  </div>;
}

/** Shown exactly as it was approved. The colours and logo are the school's own. */
export function ReportCard({ c, draft }: { c: IssuedCard; draft?: boolean }) {
  const { branding } = useCurrent().me;
  const marks = c.subjects.some((s) => s.total !== null || s.classScore !== null || s.examScore !== null), places = c.subjects.some((s) => s.place), keys = gradeKey(c), w = keys[0]!.scheme.classWeight;
  // Subjects under different rules share the table, so the parts lose their percentages there and the key below carries them.
  const mixed = keys.some((k) => k.scheme.classWeight !== w), work = mixed || w > 0, exam = mixed || w < 100;
  const box = 'rounded-xl border border-line px-3.5 py-2.5 print:rounded-none print:py-1.5';
  return (
    <article aria-label={`Report card of ${c.student.fullName}`} className="break-after-page overflow-hidden rounded-2xl border border-line bg-surface last:break-after-auto print:rounded-none print:border-0 print:text-[12px]">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b-4 border-brand p-4 sm:p-6 print:flex-nowrap print:p-0 print:pb-3">
        {branding.logoUrl || branding.iconUrl ? <BrandMark brand={branding} compact={!branding.logoUrl} /> : null}
        <div className="min-w-0 flex-1 basis-60"><p className="font-display text-2xl font-bold break-words">{c.school.name}</p>{c.school.motto && <p className="text-soft italic">{c.school.motto}</p>}<p className="text-sm text-soft">{[c.school.address, c.school.phone, c.school.email].filter(Boolean).join(' · ')}</p></div>
        <div className="sm:text-right"><p className="font-display text-xl font-bold">{draft ? 'Draft report' : 'Report card'}</p><p>{c.term}, {c.year}</p></div>
      </header>
      <div className="space-y-5 p-4 sm:p-6 print:space-y-3 print:p-0 print:pt-3">
        <dl className="grid grid-cols-2 gap-2.5 lg:grid-cols-4 print:grid-cols-4">
          <div className={`${box} col-span-2`}><dt className="text-xs text-soft">Name</dt><dd className="text-lg font-bold">{c.student.fullName}</dd></div>
          <div className={box}><dt className="text-xs text-soft">Class</dt><dd className="font-semibold">{c.className}</dd></div><div className={box}><dt className="text-xs text-soft">Admission no.</dt><dd className="font-semibold">{c.student.admissionNo}</dd></div>
          {c.average !== null && <div className={box}><dt className="text-xs text-soft">Average</dt><dd className="font-semibold">{c.average}%</dd></div>}
          {c.place && <div className={box}><dt className="text-xs text-soft">Place in class</dt><dd className="font-semibold">{ordinal(c.place)} of {c.classSize}</dd></div>}
          <div className={box}><dt className="text-xs text-soft">Days at school</dt><dd className="font-semibold">{c.attendance.marked ? `${c.attendance.here} of ${c.attendance.marked}` : 'Not recorded'}</dd></div>
          {c.nextTerm && <div className={box}><dt className="text-xs text-soft">Next term begins</dt><dd className="font-semibold">{showDate(c.nextTerm)}</dd></div>}
        </dl>

        {/* On a phone each subject is a block of its own: a table this wide would need scrolling sideways. */}
        <ul className="space-y-2.5 md:hidden print:hidden">{c.subjects.map((s) => (
          <li key={s.subject} className="rounded-xl border border-line p-3.5"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-semibold">{s.subject}</p>{(s.teacher || s.curriculum) && <p className="text-sm text-soft">{[s.teacher, s.curriculum].filter(Boolean).join(' · ')}</p>}</div>{s.total !== null ? <p className="shrink-0 text-right"><strong className="font-display text-2xl">{s.total}</strong> <strong className="text-lg text-brand-ink">{s.grade}</strong><span className="block text-sm text-soft">{s.remark}</span></p> : <p className="text-right font-semibold text-brand-ink">{s.remark ?? '–'}</p>}</div>
            {(s.classScore !== null || s.examScore !== null) && <p className="mt-1 text-sm text-soft">{[s.classScore !== null && work && `Class work ${s.classScore}`, s.examScore !== null && exam && `Exam ${s.examScore}`, s.place && `${ordinal(s.place)} in class`].filter(Boolean).join(' · ')}</p>}{s.comment && <p className="mt-1.5">{s.comment}</p>}</li>
        ))}</ul>
        <table className="w-full border-collapse text-sm max-md:hidden print:table print:text-[11px]"><thead><tr className="border-b-2 border-ink text-left align-bottom"><th scope="col" className="py-2 pr-2">Subject</th>{marks && <>{work && <th scope="col" className="px-2 py-2 text-right">Class{mixed ? ' work' : ` ${w}%`}</th>}{exam && <th scope="col" className="px-2 py-2 text-right">Exam{!mixed && ` ${100 - w}%`}</th>}<th scope="col" className="px-2 py-2 text-right">Total</th><th scope="col" className="px-2 py-2 text-center">Grade</th></>}{places && <th scope="col" className="px-2 py-2 text-center">Place</th>}<th scope="col" className="px-2 py-2">Remark</th></tr></thead>
          <tbody>{c.subjects.map((s) => <tr key={s.subject} className="break-inside-avoid border-b border-line align-top"><th scope="row" className="py-2 pr-2 text-left font-semibold print:py-1">{s.subject}{(s.teacher || s.curriculum) && <span className="block text-xs font-normal text-soft">{[s.teacher, s.curriculum].filter(Boolean).join(' · ')}</span>}</th>{marks && <>{work && <td className="px-2 py-2 text-right tabular-nums print:py-1">{s.classScore ?? '–'}</td>}{exam && <td className="px-2 py-2 text-right tabular-nums print:py-1">{s.examScore ?? '–'}</td>}<td className="px-2 py-2 text-right font-bold tabular-nums print:py-1">{s.total ?? '–'}</td><td className="px-2 py-2 text-center font-bold print:py-1">{s.grade ?? '–'}</td></>}{places && <td className="px-2 py-2 text-center print:py-1">{s.place ? ordinal(s.place) : '–'}</td>}<td className="px-2 py-2 print:py-1">{s.remark}{s.comment && <span className="block text-soft">{s.comment}</span>}</td></tr>)}</tbody></table>
        {!c.subjects.length && <p className="text-soft">No marks yet.</p>}

        {COMMENT_KINDS.some((k) => c.comments[k]) && <dl className="grid gap-2.5 md:grid-cols-3 print:grid-cols-3">{COMMENT_KINDS.filter((k) => c.comments[k]).map((k) => <div key={k} className={`${box} break-inside-avoid ${k.endsWith('Remark') ? 'md:col-span-3 print:col-span-3' : ''}`}><dt className="text-xs text-soft">{COMMENTS[k]}{k === 'teacherRemark' && c.teachers.length ? `, ${c.teachers.join(' and ')}` : ''}</dt><dd>{c.comments[k]}</dd></div>)}</dl>}
        <footer className="flex flex-wrap justify-between gap-x-6 gap-y-2 border-t border-line pt-3 text-xs text-soft">{marks && <div className="max-w-xl space-y-1">{keys.map((k) => <p key={k.name}>{k.name && <strong>{k.name}: </strong>}{mixed && `class work ${k.scheme.classWeight}%, exam ${100 - k.scheme.classWeight}%. `}{bandText(k.scheme.bands)}</p>)}</div>}{!draft && <p>Approved by {c.approvedBy} on {showDate(c.approvedOn)}</p>}</footer>
      </div>
    </article>
  );
}
