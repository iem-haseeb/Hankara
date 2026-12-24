import { useState } from 'react';
import { toast } from '../state';
import { api, useGet, useSend, type School } from '../api';
import { Button, Card, Dialog, ErrorNote, Field, fieldErrors, formValues, Loaded, Badge, Page, showDate } from '../ui';

type PlatformSchool = School & { createdAt: string; customDomain: string | null; showPoweredBy: boolean; primaryColor: string | null };

export function Platform() {
  const schools = useGet<PlatformSchool[]>('/platform/schools');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<PlatformSchool | null>(null);
  const create = useSend((v: Record<string, string>) => api<{ emailSent: boolean }>('POST', '/platform/schools', v).then((r) => {
    setAdding(false);
    toast(r.emailSent ? `${v.name} is ready. Its Proprietor has been invited.` : `${v.name} was created, but the invitation email could not be sent.`, !r.emailSent);
  }));
  const errors = fieldErrors(create.error);
  return (
    <Page title="Schools" intro="Open new schools on Hankra. You cannot see what is inside them." action={<Button onClick={() => { create.reset(); setAdding(true); }}>Add school</Button>}>
      <Card flush><Loaded query={schools} empty="No schools yet.">{(rows) => <ul className="divide-y divide-line">{rows.map((s) => (
        <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
          <span aria-hidden className="size-9 rounded-lg border border-line" style={{ background: s.primaryColor ?? '#1e4a38' }} />
          <div className="min-w-44 flex-1"><p className="font-semibold">{s.name}</p><p className="text-sm text-soft">Added {showDate(s.createdAt)}</p></div>
          <a className="flex-1 text-sm break-all text-brand-ink underline underline-offset-4" href={s.customDomain ? `https://${s.customDomain}` : `/s/${s.slug}`}>{s.customDomain ?? `/s/${s.slug}`}</a>
          {!s.showPoweredBy && <Badge>No badge</Badge>}
          <Button look="secondary" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s)}>Edit</Button></li>
      ))}</ul>}</Loaded></Card>
      {editing && <EditSchool school={editing} onClose={() => setEditing(null)} />}
      {adding && <Dialog title="Add school" onClose={() => setAdding(false)}>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(formValues(e.currentTarget)); }}>
          <ErrorNote error={create.error} />
          <Field label="School name" name="name" required error={errors.name} />
          <Field label="Short name" name="slug" required error={errors.slug} hint="Lowercase letters, numbers and hyphens. Must be unique." />
          <Field label="Proprietor’s full name" name="proprietorName" required error={errors.proprietorName} />
          <Field label="Proprietor’s email" name="proprietorEmail" type="email" required error={errors.proprietorEmail} />
          <Button type="submit" busy={create.isPending}>Create and invite</Button>
        </form>
      </Dialog>}
    </Page>
  );
}

function EditSchool({ school, onClose }: { school: PlatformSchool; onClose: () => void }) {
  const save = useSend((v: Record<string, string>) => api('PUT', `/platform/schools/${school.id}`, { customDomain: v.customDomain, showPoweredBy: v.showPoweredBy === 'on' }), () => { toast('Saved.'); onClose(); });
  return (
    <Dialog title={school.name} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(formValues(e.currentTarget)); }}>
        <ErrorNote error={save.error} />
        <Field label="Own web address (optional)" name="customDomain" defaultValue={school.customDomain ?? ''} placeholder="portal.school.edu.gh" error={fieldErrors(save.error).customDomain} hint="Set this only once the domain points at Hankra. Emails will link to it straight away." />
        <label className="flex min-h-11 items-center gap-3 text-sm font-medium"><input type="checkbox" name="showPoweredBy" defaultChecked={school.showPoweredBy} className="size-4 accent-brand" />Show “Powered by Hankra”</label>
        <Button type="submit" busy={save.isPending}>Save</Button>
      </form>
    </Dialog>
  );
}
