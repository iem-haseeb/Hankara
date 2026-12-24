import { DOCUMENT_TYPES, documentTypesOf, type DocumentType } from '@hankra/shared';
import { FileText } from 'lucide-react';
import { useState } from 'react';
import { api, ApiError, download, useGet, useSend } from '../api';
import { toast } from '../state';
import { Badge, Button, Card, ErrorNote, Field, Select, showDate, Skeleton, Tick } from '../ui';
import { Until } from './person';
import { ACCEPT, FormDialog, sendFile } from './parts';

type Doc = { id: string; type: DocumentType; title: string | null; issuedOn: string | null; expiresOn: string | null; shared: boolean; name: string; size: number; uploadedBy: string; createdAt: string };
type Data = { items: Doc[]; missing: DocumentType[]; canAdd: boolean; canManage: boolean };
const label = (d: Doc) => d.title ?? DOCUMENT_TYPES[d.type].label;

/** Papers of one student or one colleague. Draws nothing for someone who may not see them. */
export function Documents({ of, id }: { of: 'student' | 'staff'; id: string }) {
  const path = `/documents/${of === 'student' ? 'students' : 'people'}/${id}`;
  const { data: d, error } = useGet<Data>(path);
  const [open, setOpen] = useState<Doc | 'new' | null>(null);
  if (error instanceof ApiError && error.status === 404) return null;
  return (
    <Card flush title="Documents" action={d?.canAdd && <Button look="secondary" onClick={() => setOpen('new')}>Add document</Button>}>
      {!d ? (error ? <div className="p-5"><ErrorNote error={error} /></div> : <Skeleton rows={2} />) : <>
        {d.missing.length > 0 && <p className="border-b border-line px-5 py-3 text-sm"><Badge tone="gold">Still needed</Badge> {d.missing.map((t) => DOCUMENT_TYPES[t].label).join(', ')}</p>}
        {d.items.length ? <ul className="divide-y divide-line">{d.items.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
            <button type="button" onClick={() => download(`/documents/${x.id}/file`, x.name).catch((e: Error) => toast(e.message, true))} className="flex min-h-11 min-w-52 flex-1 items-center gap-3 text-left hover:underline">
              <FileText className="size-5 shrink-0 text-brand-ink" aria-hidden /><span className="min-w-0"><span className="block font-semibold break-words">{label(x)}</span><span className="block text-sm break-words text-soft">{[x.title && DOCUMENT_TYPES[x.type].label, x.issuedOn && `issued ${showDate(x.issuedOn)}`, `added by ${x.uploadedBy}, ${showDate(x.createdAt)}`].filter(Boolean).join(' · ')}</span></span></button>
            {x.expiresOn && <Until on={x.expiresOn} />}{d.canManage && x.shared && <Badge tone="green">Parents can see it</Badge>}
            {d.canManage && <Button look="secondary" aria-label={`Edit ${label(x)}`} onClick={() => setOpen(x)}>Edit</Button>}
          </li>
        ))}</ul> : <p className="px-5 py-6 text-soft">Nothing on file yet.</p>}
        {!d.canManage && d.canAdd && <p className="border-t border-line px-5 py-3 text-sm text-soft">The school sees what you add here. Only the school can remove it.</p>}
      </>}
      {open && d && <Edit of={of} path={path} d={open === 'new' ? null : open} office={d.canManage} first={d.missing[0]} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function Edit({ of, path, d, office, first, onClose }: { of: 'student' | 'staff'; path: string; d: Doc | null; office: boolean; first?: DocumentType; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [type, setType] = useState<DocumentType>(d?.type ?? first ?? documentTypesOf(of)[0]!);
  const remove = useSend(() => api('DELETE', `/documents/${d!.id}`), () => { toast('Document removed.'); onClose(); });
  return (
    <FormDialog title={d ? 'Edit document' : 'Add document'} onClose={onClose} done={d ? 'Saved.' : 'Document added.'} button={d ? 'Save' : 'Add document'}
      extra={d && <Button look="danger" busy={remove.isPending} onClick={() => { if (confirm(`Remove “${label(d)}”? The file is deleted.`)) remove.mutate(); }}>Remove</Button>}
      send={(v) => {
        const about = { type, title: v.title ?? '', issuedOn: v.issuedOn ?? '', expiresOn: v.expiresOn ?? '' };
        if (d) return api('PUT', `/documents/${d.id}`, { ...about, shared: !!v.shared });
        if (!file) throw new Error('Choose a file first.');
        return sendFile(path, file, { ...about, shared: v.shared ? '1' : '0' });
      }}>{(e) => <>
        {!d && <Field label="File" type="file" accept={ACCEPT} required hint="A clear photo or a PDF, up to 5 MB." onChange={(x) => setFile(x.target.files?.[0] ?? null)} />}
        <Select label="What is it?" value={type} onChange={(x) => setType(x.target.value as DocumentType)}>{documentTypesOf(of).map((t) => <option key={t} value={t}>{DOCUMENT_TYPES[t].label}</option>)}</Select>
        <Field label="Title" name="title" maxLength={140} defaultValue={d?.title ?? ''} error={e.title} required={type === 'OTHER'} hint={type === 'OTHER' ? undefined : 'Only if the kind of document does not say enough.'} />
        <div className="grid gap-4 sm:grid-cols-2"><Field label="Issued on" name="issuedOn" type="date" defaultValue={d?.issuedOn ?? ''} error={e.issuedOn} /><Field label="Runs out on" name="expiresOn" type="date" defaultValue={d?.expiresOn ?? ''} error={e.expiresOn} /></div>
        {of === 'student' && office && <Tick name="shared" label="Parents can see it" hint="Every parent linked to this child, and they get a notice." defaultChecked={d?.shared} />}
        <ErrorNote error={remove.error} />
      </>}</FormDialog>
  );
}
