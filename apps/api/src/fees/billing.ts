import { discountOn, isStaff, money } from '@hankra/shared';
import type { Tx } from '../db/db.service.js';

export type BillLine = { classFeeId: string; kind: 'FEES' | 'EXTRA'; label: string; amount: number };
export type BillStudent = {
  id: string; fullName: string; admissionNo: string; classId: string; className: string; lines: BillLine[]; discounts: { discountId: string; label: string; amount: number }[];
  total: number; /** Why the office should look before billing this one. */ check: string | null;
};
const PARENT = /mother|father|parent|guardian|mum|mom|dad/i, OTHER = /grand|aunt|uncle|god/i;
/** People who only help the family, such as a driver, never see what it owes. */
export const isHelper = (relationship: string) => /\b(drivers?|nann(y|ies)|house ?-?help|maid|neighbou?rs?|teachers?|nurse|security|cook|cleaner)\b/i.test(relationship);
const isParent = (relationship: string) => PARENT.test(relationship) && !OTHER.test(relationship);

/** Children who share a parent or guardian, oldest first. The place in the family is counted from 1. */
export async function familyPlaces(tx: Tx): Promise<Map<string, { place: number; size: number }>> {
  const students = await tx.student.findMany({ where: { status: 'ACTIVE' }, select: { id: true, dateOfBirth: true, admissionNo: true, guardians: { select: { membershipId: true, relationship: true } }, contacts: { select: { contactId: true, relationship: true } } } });
  const head = new Map(students.map((s) => [s.id, s.id]));
  const find = (id: string): string => { let at = id; while (head.get(at) !== at) at = head.get(at)!; head.set(id, at); return at; };
  const seen = new Map<string, string>();
  for (const s of students) for (const adult of [...s.guardians.filter((g) => isParent(g.relationship)).map((g) => g.membershipId), ...s.contacts.filter((c) => isParent(c.relationship)).map((c) => c.contactId)]) {
    const first = seen.get(adult);
    if (first) head.set(find(s.id), find(first)); else seen.set(adult, s.id);
  }
  const families = new Map<string, typeof students>();
  for (const s of students) families.set(find(s.id), [...(families.get(find(s.id)) ?? []), s]);
  // Without a date of birth a child counts as the youngest.
  const age = (s: (typeof students)[number]) => s.dateOfBirth?.getTime() ?? Infinity;
  return new Map([...families.values()].flatMap((f) => f.sort((a, b) => (age(a) === age(b) ? a.admissionNo.localeCompare(b.admissionNo) : age(a) < age(b) ? -1 : 1)).map((s, i) => [s.id, { place: i + 1, size: f.length }] as const)));
}

/**
 * What billing would add for each student in these classes. Lines a student already has, even cancelled ones, are never added again,
 * so billing a class a second time only reaches new students and new lines.
 */
export async function planBill(tx: Tx, termId: string, classIds?: string[], studentIds?: string[]): Promise<BillStudent[]> {
  const fees = await tx.classFee.findMany({ where: { termId, takenBackAt: null, ...(classIds && { classId: { in: classIds } }) }, orderBy: [{ position: 'asc' }, { id: 'asc' }] });
  if (!fees.length) return [];
  const students = await tx.student.findMany({
    where: { status: 'ACTIVE', classId: { in: [...new Set(fees.map((f) => f.classId))] }, ...(studentIds && { id: { in: studentIds } }) }, orderBy: [{ class: { level: 'asc' } }, { class: { name: 'asc' } }, { fullName: 'asc' }],
    include: { class: true, discounts: { select: { discountId: true } }, fees: { where: { termId }, include: { classFee: { include: { class: true } } } }, guardians: { select: { membership: { select: { roles: true, status: true } } } } },
  });
  const rules = await tx.discountRule.findMany({ where: { isActive: true }, orderBy: { id: 'asc' } });
  const together = (await tx.feeSettings.findFirst({ select: { combineDiscounts: true } }))?.combineDiscounts ?? false;
  const places = rules.some((r) => r.kind === 'SIBLING') ? await familyPlaces(tx) : new Map<string, { place: number; size: number }>();

  return students.flatMap((s): BillStudent[] => {
    const had = new Set(s.fees.map((e) => e.classFeeId)), live = s.fees.filter((e) => !e.cancelledAt);
    const lines = fees.filter((f) => f.classId === s.classId && !had.has(f.id)).map((f) => ({ classFeeId: f.id, kind: f.kind as 'FEES' | 'EXTRA', label: f.label, amount: f.amount }));
    if (!lines.length) return [];
    const sum = (list: { amount: number }[]) => list.reduce((n, x) => n + x.amount, 0);
    const added = sum(lines.filter((l) => l.kind === 'FEES')), place = places.get(s.id);

    // Of the sibling rules only the one furthest along counts, so "from the 3rd child" replaces "from the 2nd".
    const sibling = rules.filter((r) => r.kind === 'SIBLING' && place && place.size > 1 && place.place >= r.fromChild!).sort((a, b) => b.fromChild! - a.fromChild!)[0];
    const staffChild = s.guardians.some((g) => g.membership.status === 'ACTIVE' && isStaff(g.membership.roles));
    let given = !added ? [] : rules.filter((r) => (r.kind === 'SIBLING' ? r === sibling : r.kind === 'STAFF' ? staffChild : s.discounts.some((d) => d.discountId === r.id)))
      // A fixed amount is given once a term. A percentage follows every new line of school fees.
      .filter((r) => r.percent !== null || !live.some((e) => e.discountId === r.id)).map((r) => ({ discountId: r.id, label: r.name, amount: discountOn(r, added) }));
    if (!together) given = given.sort((a, b) => b.amount - a.amount).slice(0, 1);
    // All discounts of a term together never come to more than its school fees.
    let room = Math.max(0, added + sum(live.filter((e) => e.kind === 'FEES')) - sum(live.filter((e) => e.kind === 'DISCOUNT')));
    const discounts = given.map((g) => { const amount = Math.min(g.amount, room); room -= amount; return { ...g, amount }; }).filter((g) => g.amount > 0);

    const elsewhere = live.find((e) => e.classFee && e.classFee.classId !== s.classId), typed = sum(live.filter((e) => e.kind === 'FEES' && !e.classFeeId));
    const check = elsewhere ? `Already billed in ${elsewhere.classFee!.class.name} this term` : added && typed ? `Already has ${money(typed)} of school fees this term, typed in by hand` : null;
    return [{ id: s.id, fullName: s.fullName, admissionNo: s.admissionNo, classId: s.classId!, className: s.class!.name, lines, discounts, total: sum(lines) - sum(discounts), check }];
  });
}
