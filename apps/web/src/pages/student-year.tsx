import { useState } from 'react';
import { Link } from 'react-router';
import { api, useGet, useSend, type SchoolClass, type Student, type Year } from '../api';
import { Button, Card, Dialog, ErrorNote, Field, fieldErrors, linkStyle, Notice, Page, Select, showDate, Skeleton } from '../ui';
import { Back, today } from './students';

type Result = { promoted: number; repeated: number; graduated: number; alreadyDone: number; joined: number };
const count = (n: number) => `${n} ${n === 1 ? 'student' : 'students'}`;

export function NewSchoolYear() {
  const classes = useGet<SchoolClass[]>('/school/classes').data;
  const students = useGet<Student[]>('/students').data;
  const years = useGet<Year[]>('/school/years').data;
  return (
    <Page title="New school year" intro="Move every class up in one step. Each student’s old class stays in their history." action={<Back />}>
      {classes && students && years ? <Plan classes={classes.filter((c) => c.isActive).toSorted((a, b) => a.level - b.level)} students={students.filter((s) => s.status === 'ACTIVE' && s.class)} years={years} /> : <Skeleton rows={6} />}
    </Page>
  );
}

function Plan({ classes, students, years }: { classes: SchoolClass[]; students: Student[]; years: Year[] }) {
  const current = years.find((y) => y.isCurrent);
  const choices = years.filter((y) => !current || y.startsOn >= current.startsOn).toSorted((a, b) => a.startsOn.localeCompare(b.startsOn));
  const next = choices.find((y) => current && y.startsOn > current.startsOn);
  const [yearId, setYearId] = useState(next?.id ?? choices[0]?.id ?? '');
  const [on, setOn] = useState(today());
  // Up one class by default. 'leave' means finished school, '' means leave this class out.
  const [to, setTo] = useState<Record<string, string>>(() => Object.fromEntries(classes.map((c, i) => [c.id, classes[i + 1]?.id ?? 'leave'])));
  const [stay, setStay] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const moving = classes.filter((c) => to[c.id]);
  const inClass = (id: string) => students.filter((s) => s.class!.id === id);
  const affected = moving.flatMap((c) => inClass(c.id).map((s) => ({ s, to: stay.has(s.id) ? c.id : to[c.id]!, from: c.id })));
  const up = affected.filter((a) => a.to !== 'leave' && a.to !== a.from).length, out = affected.filter((a) => a.to === 'leave').length;
  const send = useSend(() => api<Result>('POST', '/students/promote', { yearId, on, stay: [...stay], moves: moving.map((c) => ({ classId: c.id, toClassId: to[c.id] === 'leave' ? null : to[c.id] })) }), (r) => { setResult(r); setAsking(false); scrollTo(0, 0); });
  const year = years.find((y) => y.id === yearId);

  if (result) return <Notice>{count(result.promoted)} moved up, {result.repeated} stayed and {result.graduated} finished school.{result.joined > 0 && ` ${count(result.joined)} registered ahead joined their class.`}{result.alreadyDone > 0 && ` ${count(result.alreadyDone)} had already been moved for this year and were left alone.`} When the year begins, choose its first term under <Link className={linkStyle} to="/school?part=years">Settings, Years and terms</Link>. <Link className={linkStyle} to="/students">See all students</Link></Notice>;
  if (!next) return <Card title="Add the next school year first"><p className="text-soft">Hankra needs to know which year students are moving into. Add it under <Link className={linkStyle} to="/school?part=years">Settings, Years and terms</Link>.</p></Card>;
  return <>
    <Card title="When"><div className="grid max-w-xl gap-4 sm:grid-cols-2">
      <Select label="Moving into" value={yearId} onChange={(e) => setYearId(e.target.value)}>{choices.map((y) => <option key={y.id} value={y.id}>{y.name}{y.isCurrent ? ' (current)' : ''}</option>)}</Select>
      <Field label="Date" type="date" max={today()} value={on} onChange={(e) => setOn(e.target.value)} error={fieldErrors(send.error).on} />
    </div><p className="mt-3 text-sm text-soft">Classes change straight away, so do this once the old year is finished.</p></Card>
    <Card title="Where each class goes" flush><ul className="divide-y divide-line">{classes.map((c) => {
      const list = inClass(c.id), staying = list.filter((s) => stay.has(s.id)).length;
      return (
        <li key={c.id} className="px-5 py-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-32 flex-1"><strong>{c.name}</strong><span className="block text-sm text-soft">{count(list.length)}{staying > 0 && `, ${staying} staying`}</span></p>
            <select aria-label={`${c.name} goes to`} value={to[c.id]} onChange={(e) => setTo({ ...to, [c.id]: e.target.value })} className="min-h-11 lg:min-h-10 w-52 rounded-xl border border-line bg-surface px-3 text-sm">
              <option value="">Leave out for now</option>{classes.filter((x) => x.id !== c.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}<option value="leave">Finished school</option>
            </select>
            <Button look="secondary" className="w-40" disabled={!list.length || !to[c.id]} aria-expanded={openId === c.id} onClick={() => setOpenId(openId === c.id ? null : c.id)}>Who stays back</Button>
          </div>
          {openId === c.id && <fieldset className="mt-3 grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3"><legend className="mb-1 text-sm text-soft">Tick anyone who stays in {c.name}.</legend>{list.map((s) => (
            <label key={s.id} className="flex min-h-11 lg:min-h-9 items-center gap-3 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={stay.has(s.id)} onChange={(e) => { const n = new Set(stay); if (e.target.checked) n.add(s.id); else n.delete(s.id); setStay(n); }} />{s.fullName}</label>
          ))}</fieldset>}
        </li>
      );
    })}</ul></Card>
    <ErrorNote error={send.error} />
    <Button disabled={!affected.length || !on} onClick={() => setAsking(true)}>Review and move</Button>
    {asking && <Dialog title={`Move into ${year?.name}?`} onClose={() => setAsking(false)}><div className="space-y-4">
      <ul className="list-disc space-y-1 pl-5"><li>{count(up)} will change class</li><li>{count(affected.length - up - out)} will stay in the same class</li><li>{count(out)} will be marked as finished, and leave the current list</li></ul>
      {current && today() < current.endsOn && <p className="font-semibold text-danger">{current.name} runs until {showDate(current.endsOn)}. Moving now changes everyone’s class before the year is over.</p>}
      <p className="text-soft">This cannot be undone in one step. Take a backup first if you are unsure.</p>
      <ErrorNote error={send.error} />
      <div className="flex flex-wrap gap-2"><Button busy={send.isPending} onClick={() => send.mutate()}>Move them now</Button><Button look="secondary" onClick={() => setAsking(false)}>Not yet</Button></div>
    </div></Dialog>}
  </>;
}
