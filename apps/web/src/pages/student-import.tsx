import { applyMapping, IMPORT_FIELDS, IMPORT_KEYS, type ImportKey, type Mapping } from '@hankra/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, download, useCurrent, useSend } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, ErrorNote, linkStyle, Notice, Page, Stat } from '../ui';
import { Back } from './students';

type FileData = { headers: string[]; mapping: Mapping; rows: { row: number; cells: string[] }[] };
type Row = { row: number; action: 'create' | 'update' | 'skip' | 'error'; name: string; admissionNo: string | null; className: string | null; messages: { level: 'error' | 'warning'; text: string }[] };
type Result = { saved: boolean; created: number; updated: number; skipped: number; errors: number; rows: Row[] };
const ACTION = { create: ['green', 'New'], update: ['green', 'Update'], skip: ['plain', 'Left alone'], error: ['red', 'Problem'] } as const;
const count = (n: number) => `${n} ${n === 1 ? 'student' : 'students'}`;

/** Three steps: choose a file, match its columns, look at what will happen. Nothing is saved before the last button. */
export function ImportStudents() {
  const { can } = useCurrent();
  const [name, setName] = useState('');
  const [file, setFile] = useState<FileData | null>(null);
  const [mapping, setMapping] = useState<Mapping>([]);
  const [existing, setExisting] = useState<'skip' | 'update'>('skip');
  const [result, setResult] = useState<Result | null>(null);
  const read = useSend((f: File) => { setName(f.name); return api<FileData>('POST', '/students/import/file', new Blob([f], { type: 'application/octet-stream' })); }, (r) => {
    const mayMedical = can('students.medical.manage');
    setMapping(r.mapping.map((k) => (k && IMPORT_FIELDS[k].group === 'Medical' && !mayMedical ? null : k))); setResult(null); setFile(r);
  });
  const template = useSend(() => download('/students/import/template'));
  const send = useSend((save: boolean) => api<Result>('POST', '/students/import', { save, existing, rows: applyMapping(file!.headers, mapping, file!.rows) }), (r) => {
    setResult(r); scrollTo(0, 0);
    if (r.saved) toast(`${count(r.created + r.updated)} saved.`);
  });
  const again = () => { setFile(null); setResult(null); send.reset(); read.reset(); };
  const named = mapping.includes('fullName') || mapping.includes('surname') || mapping.includes('firstName') || (existing === 'update' && mapping.includes('admissionNo'));
  const step = !file ? 1 : !result ? 2 : 3;

  return (
    <Page title="Import students" intro={step === 1 ? 'Bring in a list from Excel or CSV. You see every problem before anything is saved.' : undefined} action={<Back />}>
      <ol className="flex flex-wrap gap-2 text-sm font-semibold" aria-label="Steps">{['Choose a file', 'Match the columns', 'Check and save'].map((t, i) => <li key={t} aria-current={step === i + 1 ? 'step' : undefined} className={`rounded-full px-4 py-1.5 ${step === i + 1 ? 'bg-brand text-on-brand' : 'bg-surface text-soft'}`}>{i + 1}. {t}</li>)}</ol>

      {step === 1 && <>
        <Card title="Your file">
          <div className="space-y-4">
            <label className="grid min-h-36 cursor-pointer place-items-center rounded-2xl border-2 border-dashed border-line p-6 text-center focus-within:outline-2 focus-within:outline-focus hover:bg-page"
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && !read.isPending) read.mutate(f); }}>
              <span><strong>{read.isPending ? 'Reading the file…' : 'Choose a file, or drop it here'}</strong><span className="mt-1 block text-sm text-soft">.xlsx or .csv, up to 2,000 students and 3 MB</span></span>
              <input type="file" accept=".xlsx,.csv,.txt,.xls" aria-label="Student file" className="sr-only" disabled={read.isPending} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) read.mutate(f); }} />
            </label>
            <ErrorNote error={read.error} />
          </div>
        </Card>
        <Card title="Starting from nothing?">
          <p className="mb-3 text-soft">The template has every column and a list of your classes. Your own list also works: headings like “Pupil name”, “DOB” or “Mother’s contact” are recognised.</p>
          <Button look="secondary" busy={template.isPending} onClick={() => template.mutate()}>Download the template</Button><ErrorNote error={template.error} />
        </Card>
      </>}

      {step === 2 && file && <Card title={`${name}: ${count(file.rows.length)}`} flush>
        <div className="overflow-x-auto"><table className="w-full min-w-xl text-left text-sm">
          <thead><tr className="border-b border-line text-soft"><th className="px-5 py-2.5 font-semibold">In your file</th><th className="px-3 py-2.5 font-semibold">First values</th><th className="px-5 py-2.5 font-semibold">Goes to</th></tr></thead>
          <tbody className="divide-y divide-line">{file.headers.map((h, i) => (
            <tr key={i}>
              <td className="px-5 py-2 font-semibold">{h || `Column ${i + 1}`}</td>
              <td className="max-w-64 truncate px-3 py-2 text-soft">{file.rows.map((r) => r.cells[i]).filter(Boolean).slice(0, 3).join(', ') || 'Empty'}</td>
              <td className="px-5 py-2"><select aria-label={`${h || `Column ${i + 1}`} goes to`} value={mapping[i] ?? ''} onChange={(e) => setMapping(mapping.map((k, n) => (n === i ? (e.target.value || null) as ImportKey | null : k === e.target.value ? null : k)))}
                className={`min-h-11 lg:min-h-10 w-full rounded-xl border border-line bg-surface px-3 ${mapping[i] ? '' : 'text-soft'}`}>
                <option value="">Do not import</option>
                {(['Student', 'First contact', 'Second contact', ...(can('students.medical.manage') ? ['Medical'] : [])]).map((g) => <optgroup key={g} label={g}>{IMPORT_KEYS.filter((k) => IMPORT_FIELDS[k].group === g).map((k) => <option key={k} value={k}>{IMPORT_FIELDS[k].label}</option>)}</optgroup>)}
              </select></td>
            </tr>
          ))}</tbody>
        </table></div>
        <div className="space-y-4 border-t border-line p-5">
          <fieldset><legend className="mb-1.5 text-sm font-semibold">Students who are already in Hankra</legend>
            {([['skip', 'Leave them as they are'], ['update', 'Update them from the file (empty cells change nothing)']] as const).map(([v, t]) => <label key={v} className="flex min-h-11 lg:min-h-9 items-center gap-3 text-sm"><input type="radio" name="existing" className="size-4 accent-brand" checked={existing === v} onChange={() => setExisting(v)} />{t}</label>)}
          </fieldset>
          {!named && <Notice>Choose which column holds the student’s name.</Notice>}
          <ErrorNote error={send.error} />
          <div className="flex flex-wrap gap-2"><Button busy={send.isPending} disabled={!named} onClick={() => send.mutate(false)}>Check the list</Button><Button look="secondary" onClick={again}>Choose another file</Button></div>
        </div>
      </Card>}

      {step === 3 && result && <>
        {result.saved && <Notice>Done. {count(result.created)} added{result.updated > 0 && `, ${result.updated} updated`}. {result.errors > 0 && `${count(result.errors)} with problems ${result.errors === 1 ? 'was' : 'were'} not saved: correct the file and import it again, and only the missing ones are added. `}<Link to="/students" className={linkStyle}>See all students</Link></Notice>}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat label={result.saved ? 'Added' : 'Will be added'} value={result.created} /><Stat label={result.saved ? 'Updated' : 'Will be updated'} value={result.updated} />
          <Stat label="Already here, left alone" value={result.skipped} /><Stat label="With problems" value={result.errors} warn note={result.errors > 0 ? 'Not saved' : undefined} />
        </div>
        <ErrorNote error={send.error} />
        {!result.saved && <div className="flex flex-wrap gap-2">
          <Button busy={send.isPending} disabled={!(result.created + result.updated)} onClick={() => send.mutate(true)}>Save {count(result.created + result.updated)}</Button>
          <Button look="secondary" onClick={() => setResult(null)}>Back to the columns</Button><Button look="secondary" onClick={again}>Choose another file</Button>
        </div>}
        <Rows rows={result.rows} />
        {result.saved && <Button look="secondary" onClick={again}>Import another file</Button>}
      </>}
    </Page>
  );
}

function Rows({ rows }: { rows: Row[] }) {
  const notes = rows.filter((r) => r.messages.length && r.action !== 'skip');
  const [show, setShow] = useState<'notes' | 'all'>(notes.length ? 'notes' : 'all');
  const [limit, setLimit] = useState(50);
  const list = (show === 'notes' ? notes : rows).toSorted((a, b) => Number(b.action === 'error') - Number(a.action === 'error') || a.row - b.row);
  return (
    <Card flush title="Row by row" action={<select aria-label="Rows to show" value={show} onChange={(e) => setShow(e.target.value as 'notes')} className="min-h-11 lg:min-h-10 rounded-xl border border-line bg-surface px-3 text-sm"><option value="notes">Problems and notes ({notes.length})</option><option value="all">Every row ({rows.length})</option></select>}>
      {list.length ? <ul className="divide-y divide-line">{list.slice(0, limit).map((r) => (
        <li key={r.row} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3 text-sm">
          <span className="w-16 text-soft">Row {r.row}</span><span className="w-24"><Badge tone={ACTION[r.action][0]}>{ACTION[r.action][1]}</Badge></span>
          <span className="min-w-40 flex-1 font-semibold">{r.name}<span className="block font-normal text-soft">{[r.admissionNo, r.className].filter(Boolean).join(' · ') || 'Number given on saving'}</span></span>
          <span className="min-w-56 flex-[2]">{r.messages.map((m) => <span key={m.text} className={`block ${m.level === 'error' ? 'text-danger' : 'text-soft'}`}>{m.text}</span>)}</span>
        </li>
      ))}</ul> : <p className="px-5 py-6 text-soft">No problems found.</p>}
      {list.length > limit && <div className="border-t border-line p-4 text-center"><Button look="secondary" onClick={() => setLimit(limit + 200)}>Show more ({list.length - limit} left)</Button></div>}
    </Card>
  );
}
