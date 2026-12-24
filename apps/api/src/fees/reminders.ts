import { DEFAULT_REMINDERS, isQuiet, money, reminderDue, type Ageing, type ReminderRules } from '@hankra/shared';
import type { Tx } from '../db/db.service.js';
import { familiesOf, notifyMany, type Notice } from '../notices/notices.js';
import { day, iso } from '../students/records.js';
import { agesOf, owing } from './accounts.js';

const nice = (d: string) => day(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
type Due = { studentId: string; key: string; a: Ageing };
/** What to ask for now: everything late, or else what falls due next. */
const asked = (a: Ageing) => (a.late ? { amount: a.late, when: `was due on ${nice(a.since!)}` } : { amount: a.next!.amount, when: `is due on ${nice(a.next!.on)}` });

export async function reminderRules(tx: Tx): Promise<ReminderRules & { payHow: string | null }> {
  const s = await tx.feeSettings.findFirst();
  return s ? { isOn: s.isOn, beforeDays: s.beforeDays, afterDays: s.afterDays, everyDays: s.everyDays, atMost: s.atMost, leastOwed: s.leastOwed, sendAt: s.sendAt, email: s.email, payHow: s.payHow } : { ...DEFAULT_REMINDERS, payHow: null };
}

/** Tells the parents, once for each key. A parent with several children here gets one message about all of them. */
export async function remind(tx: Tx, schoolId: string, list: Due[], sentBy: string | null) {
  const due = new Map(list.map((d) => [d.studentId, d]));
  const families = (await familiesOf(tx, { id: { in: [...due.keys()] } })), reachable = families.filter((f) => f.parents.length);
  const fresh = new Set((await tx.feeReminder.createManyAndReturn({
    skipDuplicates: true, select: { studentId: true },
    data: reachable.map((f) => { const d = due.get(f.id)!; return { schoolId, studentId: f.id, key: d.key, amount: asked(d.a).amount, people: f.parents.length, sentBy }; }),
  })).map((r) => r.studentId));
  const rules = await reminderRules(tx), school = await tx.school.findUniqueOrThrow({ where: { id: schoolId } });
  const byParent = new Map<string, typeof families>();
  for (const f of reachable) if (fresh.has(f.id)) for (const p of f.parents) byParent.set(p, [...(byParent.get(p) ?? []), f]);
  const notices = [...byParent].map(([parent, children]): Notice => {
    const lines = children.map((c) => { const x = asked(due.get(c.id)!.a); return { ...x, text: `${c.fullName}: ${money(x.amount)} ${x.when}.` }; });
    const one = children.length === 1, total = money(lines.reduce((n, l) => n + l.amount, 0));
    return {
      people: [parent], title: one ? `School fees for ${lines[0]!.text}` : `School fees for your ${children.length} children: ${total} to pay.`, link: one ? `/students/${children[0]!.id}?tab=fees` : '/fees',
      email: rules.email ? { subject: `School fees at ${school.name}`, button: 'See the fee account', lines: ['This is a reminder about school fees.', ...lines.map((l) => l.text), ...(one ? [] : [`Together: ${total}.`]),
        ...(rules.payHow ? [`How to pay: ${rules.payHow}`] : []), 'If you have just paid, thank you, and please ignore this message. You can switch these emails off under My account.'] } : undefined,
    };
  });
  await notifyMany(tx, schoolId, notices);
  return { sent: fresh.size, already: reachable.length - fresh.size, nobody: families.length - reachable.length };
}

/** Once a day, at the hour the school chose. The caller's transaction holds the day's turn, so two servers cannot both send. */
export async function runReminders(tx: Tx, schoolId: string, now: Date) {
  if (isQuiet(now)) return 0;
  const today = iso(now), rules = await tx.feeSettings.findFirst({ select: { isOn: true, sendAt: true, checkedOn: true } });
  if (!rules?.isOn || now.toISOString().slice(11, 16) < rules.sendAt || (rules.checkedOn && iso(rules.checkedOn) >= today)) return 0;
  const { count } = await tx.feeSettings.updateMany({ where: { schoolId, isOn: true, OR: [{ checkedOn: null }, { checkedOn: { lt: day(today) } }] }, data: { checkedOn: day(today) } });
  if (!count) return 0;
  const all = await reminderRules(tx), ages = await agesOf(tx, (await owing(tx, schoolId)).map((o) => o.id), today);
  // Someone the office has just reminded is left in peace for two days.
  const recent = new Set((await tx.feeReminder.findMany({ where: { createdAt: { gt: new Date(now.getTime() - 2 * 86_400_000) } }, select: { studentId: true } })).map((r) => r.studentId));
  const here = new Set((await tx.student.findMany({ where: { status: 'ACTIVE', id: { in: [...ages.keys()] } }, select: { id: true } })).map((s) => s.id));
  const due = [...ages].flatMap(([studentId, a]): Due[] => { const r = here.has(studentId) && !recent.has(studentId) ? reminderDue(a, all, today) : null; return r ? [{ studentId, key: r.key, a }] : []; });
  return due.length ? (await remind(tx, schoolId, due, null)).sent : 0;
}
