import { FILE_LIMIT, normalisePhone, showPhone } from '@hankra/shared';
import { FileText, Paperclip, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { api, download, useSend, type LearningFile } from '../api';
import { toast } from '../state';
import { Avatar, Button, Dialog, ErrorNote, fieldErrors, formValues, linkStyle } from '../ui';

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="grid grid-cols-[8rem_1fr] items-baseline gap-x-4 gap-y-2.5 sm:grid-cols-[10rem_1fr]">{rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-sm text-soft">{k}</dt><dd className="min-w-0 break-words whitespace-pre-line">{v || <span className="text-soft">Not recorded</span>}</dd></div>)}</dl>;
}

/** A dialog that holds one form, sends it, and closes when it is saved. */
export function FormDialog({ title, onClose, send, done, button = 'Save', children, extra }: { title: string; onClose: () => void; send: (v: Record<string, string>) => Promise<unknown>; done: string; button?: string; children: (errors: Record<string, string>) => ReactNode; extra?: ReactNode }) {
  const save = useSend(send, () => { toast(done); onClose(); });
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(formValues(e.currentTarget)); }}>
        {children(fieldErrors(save.error))}
        <ErrorNote error={save.error} />
        <div className="flex flex-wrap gap-2"><Button type="submit" busy={save.isPending}>{button}</Button>{extra}</div>
      </form>
    </Dialog>
  );
}

/** Phone cameras make huge files, and hide the place a photo was taken inside them. Redrawing it here fixes both before anything is sent. */
async function redraw(file: File, max: number, square: boolean): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw new Error('This picture could not be opened. Choose a JPEG or PNG photo.'); });
  const side = Math.min(image.width, image.height);
  const [w, h] = square ? [side, side] : [image.width, image.height];
  const scale = Math.min(1, max / Math.max(w, h));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) });
  const draw = canvas.getContext('2d')!;
  draw.fillStyle = 'white'; // Otherwise see-through parts turn black.
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(image, (image.width - w) / 2, (image.height - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('This picture could not be used.'))), 'image/jpeg', 0.85));
}

/** A square photo, ready to send. */
export const facePhoto = (f: File) => redraw(f, 512, true);

/** The large picture at the top of a profile, with its buttons for those who may change it. */
export function Photo({ name, photo, path, manage }: { name: string; photo: string | null; path: string; manage: boolean }) {
  const upload = useSend(async (f: File) => api('PUT', path, await facePhoto(f)), () => toast('Photo saved.'));
  const remove = useSend(() => api('DELETE', path), () => toast('Photo removed.'));
  return (
    <div className="space-y-1.5 text-center">
      <Avatar name={name} photo={photo} large />
      {manage && <p className="flex justify-center gap-3 text-sm">
        <label className={`${linkStyle} cursor-pointer focus-within:outline-2 focus-within:outline-focus`}>{upload.isPending ? 'Saving…' : photo ? 'Change' : 'Add photo'}
          <input type="file" accept="image/*" aria-label="Photo" className="sr-only" disabled={upload.isPending} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload.mutate(f); }} /></label>
        {photo && <button type="button" className={linkStyle} onClick={() => remove.mutate()}>Remove</button>}
      </p>}
      <ErrorNote error={upload.error ?? remove.error} />
    </div>
  );
}

// ---- Files for lessons and homework ----

export const ACCEPT = 'image/*,.pdf,.docx,.pptx,.xlsx';
export async function sendFile(path: string, file: File, more: Record<string, string> = {}) {
  const body = file.type.startsWith('image/') ? await redraw(file, 1800, false) : file;
  if (body.size > FILE_LIMIT.bytes) throw new Error(`${file.name} is larger than 5 MB.`);
  return api<LearningFile>('POST', `${path}?${new URLSearchParams({ name: file.name, ...more })}`, body);
}
const size = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`);

export function Files({ files, onRemove }: { files: LearningFile[]; onRemove?: (id: string) => void }) {
  if (!files.length) return null;
  return (
    <ul className="space-y-2">{files.map((f) => (
      <li key={f.id} className="flex items-center gap-2">
        <button type="button" onClick={() => download(`/learning/files/${f.id}`, f.name).catch((e: Error) => toast(e.message, true))} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl border border-line px-3 py-1.5 text-left text-sm hover:bg-page">
          {f.contentType.startsWith('image/') ? <img src={`/api/learning/files/${f.id}`} alt="" loading="lazy" className="size-12 shrink-0 rounded-lg object-cover" /> : <FileText className="size-5 shrink-0 text-brand-ink" aria-hidden />}
          <span className="min-w-0 flex-1"><span className="block truncate font-medium">{f.name}</span><span className="text-soft">{size(f.size)}</span></span>
        </button>
        {onRemove && <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f.id)} className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-page"><X className="size-4" /></button>}
      </li>
    ))}</ul>
  );
}
/** Files that are already saved somewhere: adding or removing one takes effect at once. */
export function EditFiles({ files, path }: { files: LearningFile[]; path: string }) {
  const add = useSend(async (list: File[]) => { for (const f of list) await sendFile(path, f); }, () => toast('File added.'));
  const remove = useSend((id: string) => api('DELETE', `/learning/files/${id}`), () => toast('File removed.'));
  return (
    <div className="space-y-2">
      <Files files={files} onRemove={(id) => remove.mutate(id)} />
      {files.length < FILE_LIMIT.count && <label className="inline-flex min-h-11 lg:min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-4 text-sm font-semibold focus-within:outline-2 focus-within:outline-focus hover:bg-page">
        <Paperclip className="size-4" aria-hidden />{add.isPending ? 'Adding…' : 'Add a photo or file'}
        <input type="file" multiple accept={ACCEPT} className="sr-only" disabled={add.isPending} onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; if (list.length) add.mutate(list); }} />
      </label>}
      <ErrorNote error={add.error ?? remove.error} />
    </div>
  );
}

/** Plain text as it was typed, with web addresses made clickable. */
export function Prose({ children }: { children: string }) {
  return <p className="break-words whitespace-pre-line">{children.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)])/).map((part, i): ReactNode => (i % 2 ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" className={linkStyle}>{part}</a> : part))}</p>;
}

export const Phone = ({ n }: { n: string }) => <a className={linkStyle} href={`tel:${normalisePhone(n) ?? n}`}>{showPhone(normalisePhone(n) ?? n)}</a>;
/** A calm label until the date is near, then one that is hard to miss. */
export const daysLeft = (iso: string) => Math.ceil((Date.parse(iso) - Date.parse(new Date().toISOString().slice(0, 10))) / 86_400_000);
