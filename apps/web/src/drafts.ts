import type { AttendanceCode } from '@hankra/shared';
import { useEffect } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { api, ApiError, queryClient } from './api';
import { toast } from './state';

export type Mark = { code: AttendanceCode; note: string | null };
/** A register being filled in, kept on this phone until the school has it. It holds student ids and codes, never names. */
export type Draft = { who: string; classId: string; className: string; date: string; version: number; marks: Record<string, Mark>; /** Ready to go as soon as there is a signal. */ send: boolean; problem: string | null; at: number };
const KEEP = 14 * 86_400_000;
export const draftKey = (who: string, classId: string, date: string) => `${who}|${classId}|${date}`;

export const useDrafts = create<{ all: Record<string, Draft>; put: (d: Draft) => void; drop: (key: string) => void }>()(persist((set) => ({
  all: {},
  put: (d) => set((s) => ({ all: { ...s.all, [draftKey(d.who, d.classId, d.date)]: d } })),
  drop: (key) => set((s) => { const { [key]: _, ...all } = s.all; return { all }; }),
}), { name: 'hankra.registers', version: 1, partialize: (s) => ({ all: Object.fromEntries(Object.entries(s.all).filter(([, d]) => Date.now() - d.at < KEEP)) }) }));

const sending = new Set<string>();
/** Sends one saved register. The server treats a repeat as the same register, so trying again is always safe. */
export async function sendDraft(d: Draft): Promise<'sent' | 'waiting' | 'refused'> {
  const key = draftKey(d.who, d.classId, d.date);
  if (sending.has(key)) return 'waiting';
  sending.add(key);
  const { put, drop } = useDrafts.getState();
  put({ ...d, send: true, problem: null });
  try {
    await api('PUT', `/attendance/registers/${d.classId}/${d.date}`, { version: d.version, marks: Object.entries(d.marks).map(([studentId, m]) => ({ studentId, ...m })) });
    drop(key);
    toast(`${d.className} register sent.`);
    void queryClient.invalidateQueries();
    return 'sent';
  } catch (e) {
    // No answer, or a server that is restarting: keep it and try again. Anything else needs a person.
    if (e instanceof ApiError && (e.status === 0 || e.status === 401 || e.status === 429 || e.status >= 500)) return 'waiting';
    put({ ...d, send: false, problem: (e as Error).message });
    void queryClient.invalidateQueries();
    return 'refused';
  } finally { sending.delete(key); }
}

/** Runs while someone is signed in, on whatever screen they are. */
export function useRegisterSender(who: string | null) {
  useEffect(() => {
    if (!who) return;
    const go = () => { for (const d of Object.values(useDrafts.getState().all)) if (d.who === who && d.send) void sendDraft(d); };
    go();
    addEventListener('online', go);
    const timer = setInterval(go, 20_000);
    return () => { removeEventListener('online', go); clearInterval(timer); };
  }, [who]);
}
