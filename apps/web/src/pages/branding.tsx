import { brandTheme, contrast } from '@hankra/shared';
import { useState } from 'react';
import { api, useGet, useSend } from '../api';
import { HANKRA, themeVars, toast, type Brand } from '../state';
import { BrandMark, Button, Card, ErrorNote, Field, fieldErrors, Section, Skeleton } from '../ui';

const PRESETS: [string, string, string][] = [
  ['Hankra', '#1e4a38', '#e2a93b'], ['Navy', '#1f3a8a', '#f59e0b'], ['Maroon', '#7f1d1d', '#fbbf24'], ['Teal', '#0f766e', '#fde68a'], ['Purple', '#5b21b6', '#f9a8d4'], ['Charcoal', '#1f2937', '#38bdf8'],
];

export function Branding() {
  const query = useGet<Brand>('/school/branding');
  return (
    <Section title="Branding" intro="Your name and colours on every screen, the sign-in page and all emails.">
      {query.data ? <Editor key={JSON.stringify(query.data)} saved={query.data} /> : query.error ? <ErrorNote error={query.error} /> : <Skeleton rows={6} />}
    </Section>
  );
}

function Editor({ saved }: { saved: Brand }) {
  const [b, setB] = useState(saved);
  const set = (k: keyof Brand) => (e: { target: { value: string } }) => setB({ ...b, [k]: e.target.value });
  const save = useSend(() => api('PUT', '/school/branding', b), () => toast('Branding saved. Everyone sees it on their next page.'));
  const errors = fieldErrors(save.error);
  const colour = (c: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : HANKRA.primaryColor);
  const safe = { ...b, primaryColor: colour(b.primaryColor), accentColor: colour(b.accentColor) };
  const signIn = `${location.origin}/s/${saved.slug}`;
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[1fr_22rem]">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Card title="Logo and icon"><div className="grid gap-5 sm:grid-cols-2">
          <ImagePicker kind="LOGO" label="Logo" hint="Shown in the menu, on the sign-in page and in emails. Wide images work best." url={saved.logoUrl} />
          <ImagePicker kind="ICON" label="App icon" hint="Shown in the browser tab and when installed. Square, 512 × 512." url={saved.iconUrl} />
        </div></Card>
        <Card title="Colours"><div className="space-y-4">
          <div className="flex flex-wrap gap-2">{PRESETS.map(([name, p, a]) => (
            <button key={name} type="button" onClick={() => setB({ ...b, primaryColor: p, accentColor: a })} className="flex min-h-11 lg:min-h-10 items-center gap-2 rounded-full border border-line px-3 text-sm hover:bg-page">
              <span aria-hidden className="flex"><span className="size-4 rounded-l-full" style={{ background: p }} /><span className="size-4 rounded-r-full" style={{ background: a }} /></span>{name}</button>
          ))}</div>
          <div className="grid gap-4 sm:grid-cols-2">
            {([['primaryColor', 'Main colour'], ['accentColor', 'Accent colour']] as const).map(([k, label]) => (
              <div key={k} className="flex items-end gap-2">
                <input type="color" aria-label={`Pick the ${label.toLowerCase()}`} value={colour(b[k])} onChange={set(k)} className="h-11 w-14 rounded-xl border border-line bg-surface p-1" />
                <div className="flex-1"><Field label={label} value={b[k]} onChange={set(k)} error={errors[k]} /></div>
              </div>
            ))}
          </div>
          <p className="text-sm text-soft">Text shades are adjusted automatically so they stay readable, in light and dark mode.
            {contrast(brandTheme(safe, false).brand, '#ffffff') < 1.6 && <strong className="block pt-1 text-danger">This main colour is very pale. Buttons will be hard to spot on white.</strong>}</p>
        </div></Card>
        <Card title="Words"><div className="space-y-4">
          <Field label="App name" value={b.appName} onChange={set('appName')} required maxLength={40} error={errors.appName} hint="For example Hankra, or your school’s own name." />
          <Field label="Tagline" value={b.tagline ?? ''} onChange={set('tagline')} maxLength={80} error={errors.tagline} />
          <Field label="Sign-in message" value={b.loginMessage ?? ''} onChange={set('loginMessage')} maxLength={240} error={errors.loginMessage} hint="Anyone can read this, even without an account." />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Help email" type="email" value={b.supportEmail ?? ''} onChange={set('supportEmail')} error={errors.supportEmail} hint="Replies to our emails go here." />
            <Field label="Help phone" type="tel" value={b.supportPhone ?? ''} onChange={set('supportPhone')} error={errors.supportPhone} />
          </div>
        </div></Card>
        <ErrorNote error={save.error} />
        <div className="flex flex-wrap gap-2"><Button type="submit" busy={save.isPending}>Save branding</Button><Button look="secondary" onClick={() => setB(saved)}>Undo changes</Button></div>
      </form>
      <aside className="space-y-4 xl:sticky xl:top-20">
        <Preview brand={safe} dark={false} /><Preview brand={safe} dark />
        <Card title="Your sign-in page"><p className="text-sm break-all">{signIn}</p><Button look="secondary" className="mt-3" onClick={() => navigator.clipboard.writeText(signIn).then(() => toast('Link copied.'), () => toast('Could not copy the link.', true))}>Copy link</Button></Card>
      </aside>
    </div>
  );
}

function Preview({ brand, dark }: { brand: Brand; dark: boolean }) {
  return (
    <figure>
      <div style={themeVars(brand, dark)} className={`${dark ? 'dark ' : ''}overflow-hidden rounded-2xl border border-line bg-page text-ink`}>
        <div className="bg-brand p-4 text-on-brand"><BrandMark brand={brand} /><p className="mt-1 text-sm text-accent-on-brand">{brand.tagline || ' '}</p></div>
        <div className="space-y-3 p-4"><p className="font-display font-bold">Example screen</p><p className="text-sm text-soft">Quieter text looks like this.</p>
          <p className="flex items-center gap-4 text-sm"><span className="rounded-xl bg-brand px-4 py-2 font-semibold text-on-brand">Button</span><span className="font-semibold text-brand-ink underline underline-offset-4">Link</span></p></div>
      </div>
      <figcaption className="mt-1.5 text-center text-xs text-soft">{dark ? 'Dark mode' : 'Light mode'}</figcaption>
    </figure>
  );
}

function ImagePicker({ kind, label, hint, url }: { kind: 'LOGO' | 'ICON'; label: string; hint: string; url: string | null }) {
  const upload = useSend((f: File) => {
    if (f.size > 500_000) throw new Error('Choose an image under 500 KB.');
    return api('PUT', `/school/branding/assets/${kind}`, f);
  }, () => toast(`${label} updated.`));
  const remove = useSend(() => api('DELETE', `/school/branding/assets/${kind}`), () => toast(`${label} removed.`));
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold">{label}</p>
      <div className="grid h-24 place-items-center rounded-xl border border-dashed border-line bg-[#fff] p-3">{url ? <img src={url} alt={`Current ${label.toLowerCase()}`} className="max-h-16 max-w-full object-contain" /> : <span className="text-sm text-[#5b6761]">None yet</span>}</div>
      <p className="text-sm text-soft">{hint} PNG, JPEG or WebP, under 500 KB.</p>
      <div className="flex gap-2">
        <label className="inline-flex min-h-11 lg:min-h-10 cursor-pointer items-center rounded-xl border border-line px-4 text-sm font-semibold focus-within:outline-2 focus-within:outline-focus hover:bg-page">{upload.isPending ? 'Uploading…' : url ? 'Replace' : 'Upload'}
          <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={`Upload ${label.toLowerCase()}`} disabled={upload.isPending} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload.mutate(f); }} /></label>
        {url && <Button look="danger" busy={remove.isPending} onClick={() => remove.mutate()}>Remove</Button>}
      </div>
      <ErrorNote error={upload.error ?? remove.error} />
    </div>
  );
}
