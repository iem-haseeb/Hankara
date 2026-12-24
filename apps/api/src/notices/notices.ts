import { ROLE_PERMISSIONS, ROLES, type Permission } from '@hankra/shared';
import type { Tx } from '../db/db.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { AT_SCHOOL } from '../students/records.js';

/** The people behind each student: parents with an account, and the student's own login if it is on. */
export async function familiesOf(tx: Tx, where: Prisma.StudentWhereInput) {
  const rows = await tx.student.findMany({ where, select: { id: true, fullName: true, account: { select: { id: true, status: true } }, guardians: { where: AT_SCHOOL, select: { membershipId: true } } } });
  return rows.map((s) => ({ id: s.id, fullName: s.fullName, parents: s.guardians.map((g) => g.membershipId), self: s.account?.status === 'ACTIVE' ? s.account.id : null }));
}
export const everyone = (families: Awaited<ReturnType<typeof familiesOf>>) => families.flatMap((f) => [...f.parents, ...(f.self ? [f.self] : [])]);

export type NoticeEmail = { subject: string; lines: string[]; button: string };
export type Notice = { people: (string | null)[]; title: string; link: string; /** Also by email, for those who want it. */ email?: NoticeEmail; /** About a child's safety: leaves the app at any hour. */ urgent?: boolean };

/** Puts notices in the app, in the caller's transaction. Someone who has not read the same notice yet does not get it twice. */
export async function notifyMany(tx: Tx, schoolId: string, notices: Notice[]) {
  const wanted = new Map(notices.flatMap((n) => n.people.filter((p) => p !== null).map((membershipId) => [`${membershipId}|${n.link}|${n.title}`, { membershipId, title: n.title, link: n.link, email: n.email, urgent: n.urgent ?? false }] as const)));
  if (!wanted.size) return;
  const ids = [...new Set([...wanted.values()].map((x) => x.membershipId))];
  const unread = await tx.notification.findMany({ where: { membershipId: { in: ids }, readAt: null, link: { in: [...new Set(notices.map((n) => n.link))] } }, select: { membershipId: true, link: true, title: true } });
  for (const u of unread) { const key = `${u.membershipId}|${u.link}|${u.title}` as const; if (!wanted.get(key)?.email) wanted.delete(key); }
  // Only what still has to leave the app waits in the queue: to a phone, or by email.
  const people = new Map((await tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, userId: true, feeEmails: true } })).map((m) => [m.id, m]));
  const devices = new Set((await tx.pushDevice.findMany({ where: { userId: { in: [...people.values()].map((p) => p.userId) } }, select: { userId: true } })).map((x) => x.userId));
  const sendAfter = new Date();
  await tx.notification.createMany({ data: [...wanted.values()].map(({ email, ...n }) => {
    const m = people.get(n.membershipId), mail = m?.feeEmails && email;
    return { ...n, schoolId, email: mail || Prisma.DbNull, sendAfter: mail || (m && devices.has(m.userId)) ? sendAfter : null };
  }) });
}
export const notify = (tx: Tx, schoolId: string, people: (string | null)[], n: Omit<Notice, 'people'>) => notifyMany(tx, schoolId, [{ ...n, people }]);
/** When the thing itself is gone, so are the notices about it. */
export const forget = (tx: Tx, link: string) => tx.notification.deleteMany({ where: { link } });
/** Everyone here now whose roles carry this permission. */
export async function holders(tx: Tx, permission: Permission) {
  const roles = ROLES.filter((r) => ROLE_PERMISSIONS[r].includes(permission));
  return tx.membership.findMany({ where: { status: 'ACTIVE', roles: { hasSome: roles } }, select: { id: true, userId: true } });
}
