import { AGES, bandText, COMMENTS, COMMENT_KINDS, FEE_KINDS, gradeKey, money, ordinal, PAY_METHODS, receiptName, type Ageing, type FeeTerm, type IssuedCard, type PayMethod, type Receipt, type ReceiptPaper, type Transcript, isLow, ORDER_STATUS, orderName, orderTotal, STOCK_KINDS, VOUCHER_STATUS, voucherName, type OrderStatus, type Scheme, type StockKind, type Voucher } from '@hankra/shared';
import { Sheet, type Letterhead } from './pdf.js';

const RED = '#a3271c';
export const nice = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const owed = (n: number) => (n > 0 ? 'Still to pay' : n < 0 ? 'Paid in advance' : 'Nothing left to pay');

export function receiptPdf(head: Letterhead, r: Receipt, size: ReceiptPaper, today: string) {
  return Sheet.make({ title: `Receipt ${receiptName(r.receiptNo)}`, head, size }, (s) => {
    s.letterhead('Receipt', receiptName(r.receiptNo));
    if (r.cancelled) s.text('CANCELLED. This receipt is not valid.', { bold: true, size: s.base + 3, color: RED, gap: 8 });
    s.figure('Received', money(r.amount), r.cancelled ? RED : undefined);
    s.facts([['Student', r.student.fullName], ['Admission no.', r.student.admissionNo], ['Class', r.student.className], ['For', r.term], ['Paid on', nice(r.on)], ['Paid by', PAY_METHODS[r.method]], ['Reference', r.reference], ['Payer', r.payer], ['Received by', r.by]], 1);
    s.rule();
    s.text(`${owed(r.balance)} on ${nice(today)}${r.balance ? `: ${money(Math.abs(r.balance))}` : ''}`, { bold: true });
    s.soft('Made by the school’s records system. Keep this receipt.');
  });
}

export type StatementData = { student: { fullName: string; admissionNo: string; className: string | null }; balance: number; ages: Ageing; terms: (FeeTerm & { dueOn: string })[]; payHow: string | null };
/** One statement, or a whole class with each student on new pages. */
export function statementPdf(head: Letterhead, list: StatementData[], title: string, today: string) {
  return Sheet.make({ title, head }, (s) => list.forEach((d, i) => {
    if (i) s.newPage();
    s.letterhead('Fee statement', nice(today));
    s.facts([['Student', d.student.fullName], ['Admission no.', d.student.admissionNo], ['Class', d.student.className]]);
    s.figure(owed(d.balance), money(Math.abs(d.balance)), d.balance > 0 ? RED : undefined);
    if (d.ages.late > 0) s.text(`${money(d.ages.late)} of this is late, since ${nice(d.ages.since!)}.`, { bold: true });
    if (d.ages.next) s.text(`${money(d.ages.next.amount)} is due on ${nice(d.ages.next.on)}.`);
    s.space(4);
    for (const t of d.terms) {
      s.room(110);
      s.text(`${t.name}, ${t.year}`, { bold: true, size: s.base + 2, gap: 2 });
      s.soft(`Fees due ${nice(t.dueOn)}`, { gap: 5 });
      let left = t.before - t.entries.filter((e) => e.kind === 'PREVIOUS' && !e.cancelled).reduce((n, e) => n + e.amount, 0);
      const rows = [{ cells: ['', 'Brought forward', '', '', money(left)], soft: true }, ...t.entries.map((e) => {
        const plus = FEE_KINDS[e.kind].owes, what = e.payment ? `Payment, ${PAY_METHODS[e.payment.method].toLowerCase()}. ${receiptName(e.payment.receiptNo)}` : e.kind === 'DISCOUNT' ? `Discount: ${e.label}` : e.label;
        if (e.cancelled) return { cells: [nice(e.on), `${what} (cancelled, ${money(e.amount)})`, '', '', money(left)], soft: true };
        left += plus ? e.amount : -e.amount;
        return { cells: [nice(e.on), what, plus ? money(e.amount) : '', plus ? '' : money(e.amount), money(left)] };
      }), { cells: ['', 'Total', money(t.charged + t.entries.filter((e) => e.kind === 'PREVIOUS' && !e.cancelled).reduce((n, e) => n + e.amount, 0)), money(t.discounts + t.paid), money(t.balance)], bold: true }];
      s.table([{ label: 'Date', width: 15 }, { label: 'What', width: 40 }, { label: 'Charged', width: 16, right: true }, { label: 'Paid or taken off', width: 17, right: true }, { label: 'Balance', width: 16, right: true }], rows);
    }
    if (!d.terms.length) s.soft('Nothing has been charged or paid yet.');
    if (d.payHow) { s.room(40); s.text('How to pay', { bold: true, gap: 2 }); s.text(d.payHow); }
  }));
}

export type ArrearsRow = { fullName: string; admissionNo: string; className: string | null; left: boolean; ages: Ageing; lastPaid: string | null; contact: { fullName: string; phone: string | null } | null };
export function arrearsPdf(head: Letterhead, rows: ArrearsRow[], what: string, landscape: boolean, today: string) {
  return Sheet.make({ title: 'Fees still to pay', head, landscape }, (s) => {
    s.letterhead('Fees still to pay', nice(today));
    s.text(`${what}. ${rows.length} ${rows.length === 1 ? 'student' : 'students'}.`);
    const ages = Object.keys(AGES) as (keyof typeof AGES)[], sum = (f: (a: Ageing) => number) => rows.reduce((n, r) => n + f(r.ages), 0), plain = (n: number) => (n ? money(n).replace('GH₵ ', '') : '–');
    const wide = [...ages.map((a) => ({ label: AGES[a].replace(' late', ''), width: 11, right: true }))], narrow = [{ label: 'Late', width: 13, right: true }, { label: 'Late since', width: 13 }];
    s.table([{ label: 'Student', width: landscape ? 20 : 27 }, { label: 'Class', width: 12 }, ...(landscape ? wide : narrow), { label: 'Owes, GH₵', width: 14, right: true }, { label: 'Last paid', width: 12 }, { label: 'Who to call', width: landscape ? 17 : 24 }], [
      ...rows.map((r) => ({ cells: [`${r.fullName}\n${r.admissionNo}`, r.left ? 'Has left' : r.className ?? '–', ...(landscape ? ages.map((a) => plain(r.ages[a])) : [plain(r.ages.late), r.ages.since ? nice(r.ages.since) : '–']), plain(r.ages.owed), r.lastPaid ? nice(r.lastPaid) : 'Never', r.contact ? [r.contact.fullName, r.contact.phone].filter(Boolean).join('\n') : '–'] })),
      { cells: ['Total', '', ...(landscape ? ages.map((a) => plain(sum((x) => x[a]))) : [plain(sum((x) => x.late)), '']), plain(sum((x) => x.owed)), '', ''], bold: true },
    ], landscape ? 7.8 : 8);
    s.soft('Confidential. For the school office only.');
  });
}

export type PaymentRow = { receiptNo: number; on: string; fullName: string; className: string | null; method: PayMethod; reference: string | null; payer: string | null; by: string; amount: number; cancelled: boolean };
export function paymentsPdf(head: Letterhead, rows: PaymentRow[], range: string, landscape: boolean) {
  return Sheet.make({ title: 'Payments received', head, landscape }, (s) => {
    s.letterhead('Payments received', range);
    const good = rows.filter((r) => !r.cancelled), total = good.reduce((n, r) => n + r.amount, 0);
    s.figure(`${good.length} ${good.length === 1 ? 'payment' : 'payments'}`, money(total));
    s.facts((Object.keys(PAY_METHODS) as PayMethod[]).map((m) => { const own = good.filter((r) => r.method === m); return [PAY_METHODS[m], own.length ? `${money(own.reduce((n, r) => n + r.amount, 0))} (${own.length})` : null]; }));
    s.table([{ label: 'Receipt', width: 12 }, { label: 'Date', width: 13 }, { label: 'Student', width: 26 }, { label: 'How', width: 24 }, { label: 'Recorded by', width: 18 }, { label: 'GH₵', width: 14, right: true }], [
      ...rows.map((r) => ({ cells: [receiptName(r.receiptNo), nice(r.on), [r.fullName, r.className].filter(Boolean).join('\n'), [PAY_METHODS[r.method], r.reference].filter(Boolean).join('\n'), r.by, r.cancelled ? `Cancelled (${money(r.amount).slice(4)})` : money(r.amount).slice(4)], soft: r.cancelled })),
      { cells: ['Total', '', '', '', '', money(total).slice(4)], bold: true },
    ], 8);
    s.space(18);
    s.facts([['Counted by', '______________________'], ['Checked by', '______________________']]);
  });
}

export function cardsPdf(head: Letterhead, cards: IssuedCard[], title: string) {
  return Sheet.make({ title, head }, (s) => cards.forEach((c, i) => {
    if (i) s.newPage();
    s.letterhead('Report card', `${c.term}, ${c.year}`);
    s.facts([['Name', c.student.fullName], ['Admission no.', c.student.admissionNo], ['Class', c.className], ['Days at school', c.attendance.marked ? `${c.attendance.here} of ${c.attendance.marked}` : 'Not recorded'],
      ['Average', c.average === null ? null : `${c.average}%`], ['Place in class', c.place ? `${ordinal(c.place)} of ${c.classSize}` : null], ['Class teacher', c.teachers.join(', ')], ['Next term begins', c.nextTerm && nice(c.nextTerm)]]);
    const keys = gradeKey(c), w = keys[0]!.scheme.classWeight, mixed = keys.some((k) => k.scheme.classWeight !== w), pc = (n: number) => (mixed ? '' : ` ${n}%`), marks = c.subjects.some((x) => x.total !== null || x.classScore !== null || x.examScore !== null), places = c.subjects.some((x) => x.place), n = (v: number | null) => (v === null ? '' : String(v));
    s.table([{ label: 'Subject', width: 26 }, ...(marks ? [...(mixed || w > 0 ? [{ label: `Class work${pc(w)}`, width: 11, right: true }] : []), ...(mixed || w < 100 ? [{ label: `Exam${pc(100 - w)}`, width: 10, right: true }] : []), { label: 'Total', width: 9, right: true }, { label: 'Grade', width: 9 }] : []), ...(places ? [{ label: 'Place', width: 9 }] : []), { label: 'Remark', width: 32 }],
      c.subjects.map((x) => ({ cells: [x.subject + (x.curriculum ? ` (${x.curriculum})` : '') + (x.teacher ? `\n${x.teacher}` : ''), ...(marks ? [...(mixed || w > 0 ? [n(x.classScore)] : []), ...(mixed || w < 100 ? [n(x.examScore)] : []), n(x.total), x.grade ?? ''] : []), ...(places ? [x.place ? ordinal(x.place) : ''] : []), [x.remark, x.comment].filter(Boolean).join('. ')] })));
    s.facts(COMMENT_KINDS.map((k) => [COMMENTS[k], c.comments[k]]), 1);
    if (marks) for (const k of keys) s.soft(`${k.name ? `${k.name}: ` : ''}${mixed ? `class work ${k.scheme.classWeight}%, exam ${100 - k.scheme.classWeight}%. ` : ''}${bandText(k.scheme.bands)}`);
    s.soft(`Approved by ${c.approvedBy} on ${nice(c.approvedOn)}`);
  }));
}

export function transcriptPdf(head: Letterhead, t: Transcript, today: string) {
  const n = (v: number | null | undefined) => (v === null || v === undefined ? '–' : String(v));
  return Sheet.make({ title: 'Transcript of results', head }, (s) => {
    s.letterhead('Transcript of results', nice(today));
    s.facts([['Name', t.student.fullName], ['Admission no.', t.student.admissionNo], ['Date of birth', t.student.dateOfBirth && nice(t.student.dateOfBirth)], ['Sex', t.student.sex && (t.student.sex === 'FEMALE' ? 'Female' : 'Male')],
      ['Admitted', t.student.admittedOn && nice(t.student.admittedOn)], t.student.leftOn ? ['Left', nice(t.student.leftOn)] : ['Class now', t.student.className]]);
    for (const y of t.years) {
      s.room(120);
      s.text(`${y.name}  ·  ${y.className}`, { bold: true, size: s.base + 2, gap: 4 });
      const w = 14;
      s.table([{ label: 'Subject', width: 34 }, ...y.terms.map((x) => ({ label: x.name, width: w, right: true })), { label: 'Year', width: 10, right: true }], [
        ...y.subjects.map((x) => ({ cells: [x.subject, ...x.results.map((r) => (!r ? '–' : r.total === null ? (r.remark ?? '–') : [n(r.total), r.grade].filter(Boolean).join('  '))), n(x.average)] })),
        { cells: ['Average', ...y.terms.map((x) => n(x.average)), n(y.average)], bold: true },
        ...(y.terms.some((x) => x.attendance.marked) ? [{ cells: ['Days at school', ...y.terms.map((x) => (x.attendance.marked ? `${x.attendance.here} of ${x.attendance.marked}` : '–')), ''], soft: true }] : []),
      ]);
    }
    if (t.average !== null) s.figure('Average of all terms', `${t.average}%`);
    for (const k of t.keys) s.soft(`${k.name ? `${k.name}: ` : ''}${bandText(k.scheme.bands)}`);
    s.soft('Totals are out of 100 and are taken from report cards the school has approved. Not valid without the school’s stamp and signature.');
    s.room(60);
    s.space(26);
    s.facts([['Headteacher', '______________________'], ['Date and stamp', '______________________']]);
  });
}

export type ClassPerformance = {
  className: string; term: string; approved: boolean; teachers: string[]; average: number | null; keys: { name: string | null; scheme: Scheme }[];
  subjects: { name: string; curriculum: string | null; scored: boolean; teacher: string | null; marked: number; average: number | null; highest: number | null; lowest: number | null; grades: { grade: string; count: number }[] }[];
  students: { fullName: string; admissionNo: string; marks: { total: number | null; text: string }[]; average: number | null; place: number | null; here: number; marked: number }[];
};
export function classReportPdf(head: Letterhead, d: ClassPerformance, today: string) {
  const n = (v: number | null) => (v === null ? '–' : String(v));
  return Sheet.make({ title: `Class report, ${d.className}`, head, landscape: true }, (s) => {
    s.letterhead('Class report', d.term);
    if (!d.approved) s.text('DRAFT. These results are not approved yet.', { bold: true, color: RED });
    s.facts([['Class', d.className], ['Class teacher', d.teachers.join(', ')], ['Students', String(d.students.length)], ['Class average', d.average === null ? null : `${d.average}%`]]);
    s.text('Each subject', { bold: true, size: s.base + 2 });
    s.table([{ label: 'Subject', width: 26 }, { label: 'Teacher', width: 22 }, { label: 'Marked', width: 9, right: true }, { label: 'Average', width: 9, right: true }, { label: 'Highest', width: 9, right: true }, { label: 'Lowest', width: 9, right: true }, { label: 'How many got each grade', width: 40 }],
      d.subjects.map((x) => ({ cells: [x.name + (x.curriculum ? ` (${x.curriculum})` : ''), x.teacher ?? '–', String(x.marked), n(x.average), n(x.highest), n(x.lowest), x.grades.filter((g) => g.count).map((g) => `${g.grade}: ${g.count}`).join('   ') || '–'] })), 8);
    s.newPage();
    s.text(`Every student, ${d.term}`, { bold: true, size: s.base + 2 });
    s.table([{ label: 'Student', width: 17 }, ...d.subjects.map((x) => ({ label: x.name, width: Math.max(6, 92 / d.subjects.length), right: x.scored })), { label: 'Average', width: 7.5, right: true }, { label: 'Place', width: 6, right: true }, { label: 'Days here', width: 8, right: true }],
      d.students.map((x) => ({ cells: [x.fullName, ...x.marks.map((m) => m.text || '–'), n(x.average), x.place ? ordinal(x.place) : '–', x.marked ? `${x.here}/${x.marked}` : '–'] })), d.subjects.length > 9 ? 6.8 : 7.6);
    for (const k of d.keys) s.soft(`${k.name ? `${k.name}: ` : ''}class work ${k.scheme.classWeight}%, exam ${100 - k.scheme.classWeight}%. ${bandText(k.scheme.bands)}`);
    s.soft(`Made on ${nice(today)}. Confidential. For school staff only.`);
  });
}

// ---- Money out ----

export function voucherPdf(head: Letterhead, v: Voucher, today: string) {
  return Sheet.make({ title: `Payment voucher ${voucherName(v.number)}`, head, size: 'A4' }, (s) => {
    s.letterhead('Payment voucher', voucherName(v.number));
    if (v.status !== 'PAID' && v.status !== 'APPROVED') s.text(v.status === 'WAITING' ? 'NOT APPROVED YET. Do not pay.' : `${VOUCHER_STATUS[v.status].toUpperCase()}. Do not pay.`, { bold: true, size: s.base + 3, color: RED, gap: 8 });
    s.figure('Amount', money(v.amount));
    s.facts([['Pay to', v.payee], ['Payee’s details', v.payeeDetails], ['For', v.purpose], ['Kind of spending', v.category.name], ['Needed on', v.neededOn && nice(v.neededOn)]], 1);
    s.rule();
    s.facts([['Asked for by', `${v.requestedBy}, ${nice(v.createdAt.slice(0, 10))}`], [v.status === 'DECLINED' ? 'Declined by' : 'Approved by', v.decidedBy && `${v.decidedBy}, ${nice(v.decidedAt!.slice(0, 10))}`], ['Note', v.decision], ['Paid on', v.paidOn && nice(v.paidOn)], ['How', v.method && [PAY_METHODS[v.method], v.reference].filter(Boolean).join(', ')], ['Recorded by', v.paidBy],
      ['Cancelled by', v.cancelledBy && `${v.cancelledBy}, ${nice(v.cancelledAt!.slice(0, 10))}: ${v.cancelledWhy}`]], 1);
    s.space(26);
    s.facts([['Paid by (signature)', '______________________'], ['Received by', '______________________']]);
    s.soft(`Printed on ${nice(today)}`);
  });
}
export type Spending = { total: number; count: number; byCategory: { name: string; amount: number; count: number }[]; byMethod: { method: PayMethod; amount: number }[]; rows: Voucher[] };
export function spendingPdf(head: Letterhead, d: Spending, range: string, landscape: boolean) {
  return Sheet.make({ title: 'Money spent', head, landscape }, (s) => {
    s.letterhead('Money spent', range);
    s.figure(`${d.count} ${d.count === 1 ? 'payment' : 'payments'}`, money(d.total));
    s.table([{ label: 'Kind of spending', width: 50 }, { label: 'Payments', width: 14, right: true }, { label: 'GH₵', width: 20, right: true }], [...d.byCategory.map((c) => ({ cells: [c.name, String(c.count), money(c.amount).slice(4)] })), { cells: ['Total', String(d.count), money(d.total).slice(4)], bold: true }]);
    s.table([{ label: 'Voucher', width: 11 }, { label: 'Paid on', width: 13 }, { label: 'Paid to', width: 34 }, { label: 'Kind', width: 20 }, { label: 'How', width: 19 }, { label: 'GH₵', width: 14, right: true }], d.rows.map((r) => ({ cells: [voucherName(r.number), nice(r.paidOn!), `${r.payee}\n${r.purpose}`, r.category.name, [PAY_METHODS[r.method!], r.reference].filter(Boolean).join('\n'), money(r.amount).slice(4)] })), 8);
    s.space(18);
    s.facts([['Prepared by', '______________________'], ['Checked by', '______________________']]);
  });
}

// ---- Stock ----

export type StockRow = { name: string; kind: StockKind; unit: string; place: string | null; quantity: number; lowAt: number };
export function stockPdf(head: Letterhead, rows: StockRow[], today: string) {
  return Sheet.make({ title: 'Stock list', head }, (s) => {
    s.letterhead('Stock list', nice(today));
    const low = rows.filter(isLow).length;
    s.text(`${rows.length} ${rows.length === 1 ? 'item' : 'items'}${low ? `, ${low} running low` : ''}.`);
    s.table([{ label: 'Item', width: 34 }, { label: 'Kind', width: 16 }, { label: 'Where', width: 20 }, { label: 'In stock', width: 16, right: true }, { label: 'Low at', width: 9, right: true }, { label: 'Counted', width: 14 }], rows.map((r) => ({ cells: [r.name, STOCK_KINDS[r.kind], r.place ?? '', `${r.quantity} ${r.unit}`, r.lowAt ? String(r.lowAt) : '–', ''], bold: isLow(r) })));
    s.soft('Bold lines are running low.');
  });
}
export type OrderPaper = { number: number; status: OrderStatus; supplier: { name: string; phone: string | null; email: string | null; address: string | null }; note: string | null; askedBy: string; createdAt: string; decidedBy: string | null; lines: { name: string; unit: string; quantity: number; price: number }[] };
export function orderPdf(head: Letterhead, o: OrderPaper) {
  return Sheet.make({ title: `Purchase order ${orderName(o.number)}`, head }, (s) => {
    s.letterhead('Purchase order', orderName(o.number));
    if (o.status !== 'ORDERED' && o.status !== 'RECEIVED') s.text(`${ORDER_STATUS[o.status].toUpperCase()}. Not a valid order.`, { bold: true, color: RED, size: s.base + 3 });
    s.facts([['To', o.supplier.name], ['Phone', o.supplier.phone], ['Address', o.supplier.address], ['Date', nice(o.createdAt.slice(0, 10))], ['Asked for by', o.askedBy], ['Approved by', o.decidedBy]]);
    s.table([{ label: 'Item', width: 46 }, { label: 'Quantity', width: 18, right: true }, { label: 'Price for one', width: 18, right: true }, { label: 'GH₵', width: 18, right: true }], [...o.lines.map((l) => ({ cells: [l.name, `${l.quantity} ${l.unit}`, money(l.price).slice(4), money(l.price * l.quantity).slice(4)] })), { cells: ['Total', '', '', money(orderTotal(o.lines)).slice(4)], bold: true }]);
    if (o.note) s.text(o.note);
    s.space(26);
    s.facts([['For the school', '______________________'], ['For the supplier', '______________________']]);
  });
}
