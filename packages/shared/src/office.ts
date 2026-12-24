// ---- Announcements ----

export const AUDIENCES = { ALL: 'All families', CLASSES: 'Some classes', STUDENTS: 'Parents of some students' } as const;
export type Audience = keyof typeof AUDIENCES;

// ---- Payment vouchers ----

export const VOUCHER_STATUS = { WAITING: 'Waiting for approval', APPROVED: 'Approved, to be paid', DECLINED: 'Declined', PAID: 'Paid', CANCELLED: 'Cancelled' } as const;
export type VoucherStatus = keyof typeof VOUCHER_STATUS;
export const voucherName = (n: number) => `PV-${String(n).padStart(5, '0')}`;
/** From the school's own requirements. A school adds them in one step and changes them later. */
export const USUAL_EXPENSES = ['Salaries', 'Utilities', 'Teaching and learning resources', 'Repairs and maintenance', 'Transportation', 'Food and refreshments', 'Office supplies', 'Other'] as const;
export type Voucher = {
  id: string; number: number; payee: string; payeeDetails: string | null; purpose: string; category: { id: string; name: string }; amount: number; neededOn: string | null; status: VoucherStatus;
  requestedBy: string; createdAt: string; decidedBy: string | null; decidedAt: string | null; decision: string | null;
  paidOn: string | null; method: 'CASH' | 'MOMO' | 'BANK' | 'CHEQUE' | null; reference: string | null; paidBy: string | null; cancelledBy: string | null; cancelledAt: string | null; cancelledWhy: string | null; files: number;
};

// ---- Stock ----

export const STOCK_KINDS = { STATIONERY: 'Stationery', TEXTBOOK: 'Textbooks', UNIFORM: 'Uniforms', CLEANING: 'Cleaning', FOOD: 'Food', ASSET: 'School assets', OTHER: 'Other' } as const;
export type StockKind = keyof typeof STOCK_KINDS;
/** What each move does to the stock. A count replaces the number, so its change can go either way. */
export const MOVE_KINDS = {
  RECEIVED: { label: 'Received', sign: 1 }, ISSUED: { label: 'Given out', sign: -1 }, RETURNED: { label: 'Brought back', sign: 1 },
  DAMAGED: { label: 'Damaged', sign: -1 }, MISSING: { label: 'Missing', sign: -1 }, COUNTED: { label: 'Counted', sign: 0 },
} as const;
export type MoveKind = keyof typeof MOVE_KINDS;
export const isLow = (i: { quantity: number; lowAt: number }) => i.lowAt > 0 && i.quantity <= i.lowAt;
export const ORDER_STATUS = { WAITING: 'Waiting for approval', ORDERED: 'Ordered', RECEIVED: 'Received', DECLINED: 'Declined', CANCELLED: 'Cancelled' } as const;
export type OrderStatus = keyof typeof ORDER_STATUS;
export const orderName = (n: number) => `PO-${String(n).padStart(5, '0')}`;
export const orderTotal = (lines: { quantity: number; price: number }[]) => lines.reduce((n, l) => n + l.quantity * l.price, 0);
