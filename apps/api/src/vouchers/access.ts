import type { SchoolCtx } from '../common/context.js';

export const VOUCHERS = ['vouchers.create', 'vouchers.approve', 'vouchers.pay'] as const;
export const seesVouchers = (ctx: SchoolCtx) => VOUCHERS.some((p) => ctx.permissions.includes(p));
