import { useInfiniteQuery } from '@tanstack/react-query';
import { actionText, line } from '../activity';
import { api } from '../api';
import { Button, Card, Loaded, Section, showTime } from '../ui';

type Entry = { id: string; actorName: string | null; action: string; detail: Record<string, unknown> | null; ip: string | null; createdAt: string };
export function AuditLog() {
  const log = useInfiniteQuery({
    queryKey: ['audit'], initialPageParam: '',
    queryFn: ({ pageParam }) => api<Entry[]>('GET', `/school/audit${pageParam ? `?before=${pageParam}` : ''}`),
    getNextPageParam: (last) => (last.length === 50 ? last.at(-1)!.id : undefined),
  });
  return (
    <Section title="Activity log" intro="Important changes and sign-ins. Entries cannot be edited or deleted from Hankra.">
      <Card flush>
        <Loaded query={{ data: log.data?.pages.flat(), error: log.error, refetch: log.refetch }} empty="Nothing recorded yet.">{(rows) => (
          <ul className="divide-y divide-line">{rows.map((e) => (
            <li key={e.id} className="flex flex-wrap gap-x-4 px-5 py-3">
              <time dateTime={e.createdAt} className="w-32 text-sm text-soft">{showTime(e.createdAt)}</time>
              <div className="min-w-60 flex-1"><p><strong>{e.actorName ?? 'Hankra'}</strong> {actionText(e.action)}</p>
                {e.detail && <p className="text-sm break-words text-soft">{Object.entries(e.detail).map(([k, v]) => line(e.action, k, v)).join(' · ')}</p>}</div>
              <span className="text-sm text-soft">{e.ip}</span>
            </li>
          ))}</ul>
        )}</Loaded>
      </Card>
      {log.hasNextPage && <Button look="secondary" busy={log.isFetchingNextPage} onClick={() => log.fetchNextPage()}>Show older</Button>}
    </Section>
  );
}
