import { Download, Mail, MessageCircle, Printer, Share2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, ApiError, download, useCurrent, useGet, useSend } from '../api';
import { toast } from '../state';
import { Button, Checks, Dialog, ErrorNote, linkStyle, Skeleton } from '../ui';

type Person = { id: string; fullName: string; relationship: string; phone: string | null; email: string | null };
export type Paper = {
  /** The address of the PDF, without /api. */
  path: string; title: string; file: string;
  /** Choices of paper: the name of the setting, and its values. */
  choice?: { name: string; options: Record<string, string>; first: string };
  /** For the office: whose people may get it, and where to send it. */
  send?: { studentId: string; path: string }; /** A message that goes with it on WhatsApp. */ words?: string;
};
const LOOK = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold';
export const SIDEWAYS = { name: 'paper', options: { portrait: 'Upright', landscape: 'Sideways, more columns' }, first: 'landscape' };

/** One button for everything that can be done with a document: print it, save it, share it. */
export function PaperButton({ label = 'Print, PDF or share', look = 'secondary', ...paper }: Paper & { label?: string; look?: 'primary' | 'secondary' }) {
  const [open, setOpen] = useState(false);
  return <><Button look={look} className="print:hidden" onClick={() => setOpen(true)}><Printer className="size-4" aria-hidden />{label}</Button>{open && <PaperDialog {...paper} onClose={() => setOpen(false)} />}</>;
}

export function PaperDialog({ path, title, file, choice, send, words, onClose }: Paper & { onClose: () => void }) {
  const [paper, setPaper] = useState(choice?.first ?? '');
  const { can } = useCurrent();
  const url = `${path}${path.includes('?') ? '&' : '?'}${choice ? `${choice.name}=${paper}` : ''}`;
  const ready = useRef<{ url: string; file: File } | null>(null);
  const save = useSend(() => download(url, `${file}.pdf`));
  const share = useSend(async () => {
    if (ready.current?.url !== url) {
      const res = await fetch(`/api${url}`).catch(() => null);
      if (!res?.ok) throw new ApiError(res?.status ?? 0, 'The file could not be made. Please try again.');
      ready.current = { url, file: new File([await res.blob()], `${file}.pdf`, { type: 'application/pdf' }) };
    }
    try { await navigator.share({ files: [ready.current.file], title }); }
    catch (e) {
      // Some phones want a fresh tap once the file is there.
      if (e instanceof DOMException && e.name === 'NotAllowedError') toast('The file is ready. Tap Share again.');
      else if (!(e instanceof DOMException && e.name === 'AbortError')) throw e;
    }
  });
  const sharing = typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([''], 'a.pdf', { type: 'application/pdf' })] });
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="space-y-5">
        {choice && <fieldset><legend className="mb-1.5 text-sm font-semibold">Paper</legend><div className="grid gap-2 sm:grid-cols-2">{Object.entries(choice.options).map(([k, v]) => (
          <label key={k} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 text-sm ${paper === k ? 'border-brand-ink bg-page font-medium' : 'border-line'}`}><input type="radio" name="paper" className="size-4 accent-brand" checked={paper === k} onChange={() => setPaper(k)} />{v}</label>))}</div></fieldset>}
        <div className="flex flex-wrap gap-2">
          <a href={`/api${url}&show=true`} target="_blank" rel="noopener" className={`${LOOK} bg-brand text-on-brand hover:bg-brand-strong`}><Printer className="size-4" aria-hidden />Open to print</a>
          <Button look="secondary" busy={save.isPending} onClick={() => save.mutate()}><Download className="size-4" aria-hidden />Download PDF</Button>
          {sharing && <Button look="secondary" busy={share.isPending} onClick={() => share.mutate()}><Share2 className="size-4" aria-hidden />Share</Button>}
        </div>
        <ErrorNote error={save.error ?? share.error} />
        {send && can('fees.manage') && <SendTo {...send} words={words} />}
      </div>
    </Dialog>
  );
}

/** Straight to a parent: by email with the file, or a WhatsApp message the office sends from its own phone. */
function SendTo({ studentId, path, words }: { studentId: string; path: string; words?: string }) {
  const people = useGet<Person[]>(`/fees/students/${studentId}/people`);
  const [to, setTo] = useState<string[]>([]);
  const send = useSend(() => api<{ done: string[]; failed: string[] }>('POST', path, { to }), (r) => {
    if (r.done.length) toast(`Sent to ${r.done.join(' and ')}.`);
    if (r.failed.length) toast(`Could not send to ${r.failed.join(' and ')}. Check the email address.`, true);
    setTo([]);
  });
  if (!people.data) return people.error ? <ErrorNote error={people.error} /> : <Skeleton rows={2} />;
  const mail = people.data.filter((p) => p.email), phones = people.data.filter((p) => p.phone);
  return (
    <section className="space-y-4 border-t border-line pt-4">
      {!people.data.length && <p className="text-soft">There is nobody to write to on this student’s record yet.</p>}
      {mail.length > 0 && <div className="space-y-3"><Checks legend="Email it to" value={to} onChange={setTo} options={mail.map((p) => ({ value: p.id, label: `${p.fullName}, ${p.relationship}`, hint: p.email! }))} />
        <ErrorNote error={send.error} /><Button look="secondary" disabled={!to.length} busy={send.isPending} onClick={() => send.mutate()}><Mail className="size-4" aria-hidden />Send email</Button></div>}
      {words && phones.length > 0 && <div><p className="mb-1 text-sm font-semibold">Write on WhatsApp</p><p className="mb-1 text-sm text-soft">Opens WhatsApp on this device with the message typed in. Add the PDF there if you want to send it too.</p>
        <ul>{phones.map((p) => <li key={p.id}><a href={`https://wa.me/${p.phone!.replace(/\D/g, '')}?text=${encodeURIComponent(words)}`} target="_blank" rel="noopener noreferrer" className={`${linkStyle} inline-flex min-h-11 items-center gap-2`}><MessageCircle className="size-4" aria-hidden />{p.fullName}, {p.relationship}</a></li>)}</ul></div>}
    </section>
  );
}
