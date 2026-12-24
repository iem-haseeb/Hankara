import { Bell as BellIcon } from 'lucide-react';
import { Link } from 'react-router';
import { api, useGet, useSend } from '../api';
import { PushCard } from './push-card';
import { Button, Card, ErrorNote, Page, showTime, Skeleton } from '../ui';

type Notices = { unread: number; items: { id: string; title: string; link: string; readAt: string | null; createdAt: string }[] };
const useNotices = () => useGet<Notices>('/notices', { every: 60_000 });

export function Bell() {
  const n = useNotices().data?.unread ?? 0;
  return (
    <Link to="/notices" aria-label={n ? `Notices, ${n} new` : 'Notices'} title="Notices" className="relative grid size-11 place-items-center rounded-lg md:hover:bg-page">
      <BellIcon className="size-5" aria-hidden />
      {n > 0 && <span aria-hidden className="absolute right-0.5 top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-accent-on-brand px-1 text-[11px] font-bold text-brand md:bg-brand md:text-on-brand">{n > 99 ? '99+' : n}</span>}
    </Link>
  );
}

export function NoticesPage() {
  const { data: d, error } = useNotices();
  const read = useSend((id?: string) => api('POST', '/notices/read', id ? { id } : {}));
  return (
    <Page title="Notices" intro="What happened that concerns you." action={!!d?.unread && <Button look="secondary" busy={read.isPending} onClick={() => read.mutate(undefined)}>Mark all as read</Button>}>
      <ErrorNote error={read.error} />
      <PushCard offer />
      <Card flush>{!d ? (error ? <div className="p-5"><ErrorNote error={error} /></div> : <Skeleton rows={4} />) : d.items.length ? <ul className="divide-y divide-line">{d.items.map((n) => (
        <li key={n.id}><Link to={n.link} onClick={() => { if (!n.readAt) read.mutate(n.id); }} className="flex min-h-14 items-center gap-3 px-5 py-2.5 hover:bg-page">
          <span className={`size-2.5 shrink-0 rounded-full ${n.readAt ? '' : 'bg-mark'}`}>{!n.readAt && <span className="sr-only">New</span>}</span>
          <span className={`min-w-0 flex-1 break-words ${n.readAt ? '' : 'font-semibold'}`}>{n.title}</span><span className="shrink-0 text-sm text-soft">{showTime(n.createdAt)}</span></Link></li>
      ))}</ul> : <p className="px-5 py-8 text-center text-soft">Nothing yet.</p>}</Card>
    </Page>
  );
}
