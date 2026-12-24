/** Money is kept as whole pesewas, so sums are always exact. */
export const FEE_KINDS = {
  PREVIOUS: { label: 'Previous balance', owes: true }, FEES: { label: 'School fees', owes: true }, EXTRA: { label: 'Additional charge', owes: true },
  PENALTY: { label: 'Penalty', owes: true }, DISCOUNT: { label: 'Discount', owes: false }, PAYMENT: { label: 'Payment', owes: false },
} as const;
export type FeeKind = keyof typeof FEE_KINDS;
export const CHARGE_KINDS = ['PREVIOUS', 'FEES', 'EXTRA', 'PENALTY', 'DISCOUNT'] as const satisfies readonly FeeKind[];
export const PAY_METHODS = { CASH: 'Cash', MOMO: 'Mobile money', BANK: 'Bank transfer', CHEQUE: 'Cheque' } as const;
export type PayMethod = keyof typeof PAY_METHODS;
export const METHODS = Object.keys(PAY_METHODS) as [PayMethod, ...PayMethod[]];

/** GH₵ 1,250.00 */
export const money = (pesewas: number) => `${pesewas < 0 ? '-' : ''}GH₵ ${(Math.abs(pesewas) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const receiptName = (n: number) => `R-${String(n).padStart(6, '0')}`;
/** What an entry does to what the family owes. Cancelled entries stay on the statement and count for nothing. */
export const effect = (e: { kind: FeeKind; amount: number; cancelled: boolean }) => (e.cancelled ? 0 : FEE_KINDS[e.kind].owes ? e.amount : -e.amount);

export type FeeEntry = {
  id: string; termId: string; kind: FeeKind; label: string; amount: number; on: string; note: string | null; by: string; cancelled: boolean; cancelledWhy: string | null; cancelledBy: string | null;
  payment: { method: PayMethod; reference: string | null; payer: string | null; receiptNo: number } | null;
};
export type FeeTerm = { id: string; name: string; year: string; current: boolean; /** Owed from everything before this term. */ before: number; charged: number; discounts: number; paid: number; balance: number; entries: FeeEntry[] };
export type Receipt = { id: string; receiptNo: number; amount: number; on: string; method: PayMethod; reference: string | null; payer: string | null; by: string; cancelled: boolean; student: { id: string; fullName: string; admissionNo: string; className: string | null }; term: string; balance: number; school: { name: string; address: string | null; phone: string | null; email: string | null } };

/** Groups a student's entries into terms, oldest first, and carries the balance from one to the next. */
export function feeTerms(terms: { id: string; name: string; year: string; current: boolean }[], entries: FeeEntry[]): FeeTerm[] {
  let running = 0;
  return terms.flatMap((t) => {
    const own = entries.filter((e) => e.termId === t.id);
    if (!own.length && !t.current) return [];
    const sum = (f: (e: FeeEntry) => boolean) => own.filter((e) => !e.cancelled && f(e)).reduce((n, e) => n + e.amount, 0);
    const before = running + sum((e) => e.kind === 'PREVIOUS');
    const charged = sum((e) => FEE_KINDS[e.kind].owes && e.kind !== 'PREVIOUS'), discounts = sum((e) => e.kind === 'DISCOUNT'), paid = sum((e) => e.kind === 'PAYMENT');
    running = before + charged - discounts - paid;
    return [{ ...t, before, charged, discounts, paid, balance: running, entries: own }];
  });
}

// ---- Discounts ----

export const DISCOUNT_KINDS = {
  SIBLING: { label: 'Brothers and sisters', hint: 'Given by itself when children share a parent or guardian' }, STAFF: { label: 'Children of staff', hint: 'Given by itself when a parent works here' },
  CHOSEN: { label: 'Students you choose', hint: 'Scholarships and other approved help' },
} as const;
export type DiscountKind = keyof typeof DISCOUNT_KINDS;
export const DISCOUNTS = Object.keys(DISCOUNT_KINDS) as [DiscountKind, ...DiscountKind[]];
export type DiscountRule = { id: string; name: string; kind: DiscountKind; fromChild: number | null; percent: number | null; amount: number | null };
/** What a rule takes off these school fees. Never more than the fees themselves. */
export const discountOn = (r: Pick<DiscountRule, 'percent' | 'amount'>, fees: number) => Math.min(fees, r.percent !== null ? Math.round((fees * r.percent) / 100) : (r.amount ?? 0));

// ---- What is late, and since when ----

export type Debt = { termId: string; kind: FeeKind; amount: number; on: string; /** The day the term's fees are due. */ dueOn: string };
export const AGES = { notDue: 'Not due yet', d30: '1 to 30 days late', d60: '31 to 60 days late', d90: '61 to 90 days late', older: 'Over 90 days late' } as const;
export type Age = keyof typeof AGES;
export type Ageing = Record<Age, number> & { owed: number; late: number; /** The oldest day something unpaid was due. */ since: string | null; next: { on: string; amount: number } | null };
const DAY = 86_400_000;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

/** Discounts come off their own term. Payments then clear the oldest debt first. */
export function ageing(rows: Debt[], today: string): Ageing {
  const debts = rows.filter((r) => FEE_KINDS[r.kind].owes).map((r) => ({ termId: r.termId, left: r.amount, due: r.kind === 'PREVIOUS' || r.on > r.dueOn ? r.on : r.dueOn }))
    .sort((a, b) => a.due.localeCompare(b.due));
  let pool = rows.reduce((n, r) => n + (r.kind === 'PAYMENT' ? r.amount : 0), 0);
  const use = (list: typeof debts, amount: number) => { for (const d of list) { const x = Math.min(d.left, amount); d.left -= x; amount -= x; } return amount; };
  for (const r of rows) if (r.kind === 'DISCOUNT') pool += use(debts.filter((d) => d.termId === r.termId), r.amount);
  pool = use(debts, pool);
  const out: Ageing = { notDue: 0, d30: 0, d60: 0, d90: 0, older: 0, owed: 0, late: 0, since: null, next: null };
  for (const d of debts) {
    if (!d.left) continue;
    const days = daysBetween(d.due, today);
    out[days <= 0 ? 'notDue' : days <= 30 ? 'd30' : days <= 60 ? 'd60' : days <= 90 ? 'd90' : 'older'] += d.left;
    out.owed += d.left;
    if (days > 0) { out.late += d.left; out.since ??= d.due; }
    else if (!out.next || out.next.on === d.due) out.next = { on: d.due, amount: (out.next?.amount ?? 0) + d.left };
  }
  if (pool) out.owed = -pool;
  return out;
}

// ---- Reminders ----

/** Nothing is sent between 21:00 and 06:00. Ghana keeps UTC all year. */
export const QUIET = { from: 21, to: 6 } as const;
export const isQuiet = (now: Date) => now.getUTCHours() >= QUIET.from || now.getUTCHours() < QUIET.to;
export type ReminderRules = { isOn: boolean; beforeDays: number; afterDays: number; everyDays: number; atMost: number; leastOwed: number; sendAt: string; email: boolean };
export const DEFAULT_REMINDERS: ReminderRules = { isOn: false, beforeDays: 7, afterDays: 3, everyDays: 14, atMost: 4, leastOwed: 0, sendAt: '09:00', email: true };
/** Which reminder, if any, a family should have today. The key is written down, so nobody gets the same one twice. */
export function reminderDue(a: Ageing, r: ReminderRules, today: string): { key: string; kind: 'BEFORE' | 'AFTER' } | null {
  if (a.late > 0 && a.since) {
    if (a.late < r.leastOwed) return null;
    const days = daysBetween(a.since, today) - r.afterDays, n = Math.floor(days / r.everyDays);
    return days >= 0 && n < r.atMost ? { key: `after:${a.since}:${n}`, kind: 'AFTER' } : null;
  }
  if (a.next && r.beforeDays > 0 && a.next.amount >= r.leastOwed && daysBetween(today, a.next.on) <= r.beforeDays) return { key: `before:${a.next.on}`, kind: 'BEFORE' };
  return null;
}

// ---- Paper ----

export const RECEIPT_PAPER = { A5: 'A5, half a page', A4: 'A4, full page', ROLL: '80 mm receipt roll' } as const;
export type ReceiptPaper = keyof typeof RECEIPT_PAPER;
