import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { feeTerms, isQuiet, money, pdfQuerySchema, receiptName, sendToSchema, usernameOf, type Receipt } from '@hankra/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { audit } from '../audit/audit.js';
import { BrandingService } from '../branding/branding.service.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { pdfFile } from '../common/files.js';
import { zod } from '../common/zod.pipe.js';
import { Db, LONG, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { receiptPdf, statementPdf, type StatementData } from '../papers/documents.js';
import { PapersService } from '../papers/papers.service.js';
import { iso, today } from '../students/records.js';
import { isHelper } from './billing.js';
import { agesOf, balanceOf, feeStudents, show } from './accounts.js';

const Id = () => Param('id', ParseUUIDPipe);
type PdfQuery = z.output<typeof pdfQuerySchema>;
const file = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export async function receiptOf(tx: Tx, ctx: SchoolCtx, id: string): Promise<Receipt> {
  const e = await tx.feeEntry.findFirst({ where: { id, kind: 'PAYMENT', student: feeStudents(ctx) }, include: { student: { include: { class: true } }, term: { include: { year: true } } } });
  if (!e?.method || !e.receiptNo) throw new NotFoundException('Receipt not found');
  const { name, address, phone, email } = await tx.school.findFirstOrThrow();
  return {
    id, receiptNo: e.receiptNo, amount: e.amount, on: iso(e.on), method: e.method, reference: e.reference, payer: e.payer, by: e.recordedBy, cancelled: !!e.cancelledAt,
    student: { id: e.studentId, fullName: e.student.fullName, admissionNo: e.student.admissionNo, className: e.student.class?.name ?? null }, term: `${e.term.name}, ${e.term.year.name}`,
    balance: balanceOf(await tx.feeEntry.findMany({ where: { studentId: e.studentId } })), school: { name, address, phone, email },
  };
}

/** Receipts and statements on paper, as PDF files, and by email. */
@Controller('fees')
export class FeePapersController {
  constructor(private readonly db: Db, private readonly papers: PapersService, private readonly mail: MailService, private readonly branding: BrandingService) {}

  @Get('receipts/:id/pdf') @Can('fees.view', 'students.view.children')
  async receipt(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Query(zod(pdfQuerySchema)) q: PdfQuery, @Res({ passthrough: true }) res: Response) {
    const r = await this.db.forSchool(ctx.school.id, (tx) => receiptOf(tx, ctx, id));
    return pdfFile(res, `receipt-${receiptName(r.receiptNo)}.pdf`, await receiptPdf(await this.papers.letterhead(ctx.school.id), r, q.size, today()), q.show);
  }
  @Get('students/:id/pdf') @Can('fees.view', 'students.view.children')
  async statement(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Query(zod(pdfQuerySchema)) q: PdfQuery, @Res({ passthrough: true }) res: Response) {
    const [s] = await this.db.forSchool(ctx.school.id, (tx) => this.statements(tx, { AND: [{ id }, feeStudents(ctx)] }, q.termId));
    if (!s) throw new NotFoundException('Student not found');
    return pdfFile(res, `fee-statement-${file(s.student.admissionNo)}.pdf`, await statementPdf(await this.papers.letterhead(ctx.school.id), [s], 'Fee statement', today()), q.show);
  }
  /** Every student of a class in one file, to print and send home. */
  @Get('classes/:id/pdf') @Can('fees.view')
  async classStatements(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Query(zod(pdfQuerySchema)) q: PdfQuery, @Res({ passthrough: true }) res: Response) {
    const { c, list } = await this.db.forSchool(ctx.school.id, async (tx) => {
      const c = await tx.schoolClass.findUnique({ where: { id } });
      if (!c) throw new NotFoundException('Class not found');
      const list = await this.statements(tx, { classId: id, status: 'ACTIVE' }, q.termId);
      if (!list.length) throw new BadRequestException('There is nobody in this class');
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'fees.list_downloaded', detail: { list: 'Fee statements', class: c.name, students: list.length } });
      return { c, list };
    }, LONG);
    return pdfFile(res, `fee-statements-${file(c.name)}.pdf`, await statementPdf(await this.papers.letterhead(ctx.school.id), list, `Fee statements, ${c.name}`, today()), q.show);
  }

  // ---- Sending ----

  /** The people on this student's record who can be written to. */
  @Get('students/:id/people') @Can('fees.manage')
  people(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => (await this.reach(tx, id)).people);
  }
  @Post('receipts/:id/send') @Can('fees.manage') @HttpCode(200)
  async sendReceipt(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(sendToSchema)) { to }: z.output<typeof sendToSchema>) {
    const r = await this.db.forSchool(ctx.school.id, (tx) => receiptOf(tx, ctx, id));
    if (r.cancelled) throw new BadRequestException('This receipt was cancelled');
    const name = receiptName(r.receiptNo);
    return this.send(ctx, r.student.id, to, `Receipt ${name}`, [`${r.school.name} received ${money(r.amount)} for ${r.student.fullName}. Receipt ${name} is attached. Thank you.`],
      { name: `receipt-${name}.pdf`, make: async () => receiptPdf(await this.papers.letterhead(ctx.school.id), r, 'A5', today()) });
  }
  @Post('students/:id/send') @Can('fees.manage') @HttpCode(200)
  async sendStatement(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(sendToSchema)) { to }: z.output<typeof sendToSchema>) {
    const [s] = await this.db.forSchool(ctx.school.id, (tx) => this.statements(tx, { id }));
    if (!s) throw new NotFoundException('Student not found');
    return this.send(ctx, id, to, `Fee statement for ${s.student.fullName}`, [`The fee statement for ${s.student.fullName} is attached.`, s.balance > 0 ? `Still to pay: ${money(s.balance)}.` : 'There is nothing left to pay.', ...(s.payHow && s.balance > 0 ? [`How to pay: ${s.payHow}`] : [])],
      { name: `fee-statement-${file(s.student.admissionNo)}.pdf`, make: async () => statementPdf(await this.papers.letterhead(ctx.school.id), [s], 'Fee statement', today()) });
  }

  // ---- Helpers ----

  private async send(ctx: SchoolCtx, studentId: string, to: string[], subject: string, lines: string[], pdf: { name: string; make: () => Promise<Buffer> }) {
    if (isQuiet(new Date())) throw new BadRequestException('The school sends nothing between 21:00 and 06:00. Send this in the morning, or download it.');
    const { student, people } = await this.db.forSchool(ctx.school.id, (tx) => this.reach(tx, studentId));
    const chosen = people.filter((p) => to.includes(p.id) && p.email);
    if (chosen.length !== to.length) throw new BadRequestException('One of these people has no email address on this student’s record');
    const brand = await this.branding.forSchool(ctx.school.id), bytes = await pdf.make();
    const sent = await Promise.all(chosen.map((p) => this.mail.notice(p.email!, brand, { subject: `${subject}, ${ctx.school.name}`, lines: [`Hello ${p.fullName},`, ...lines], file: { name: pdf.name, bytes } })));
    const done = chosen.filter((_, i) => sent[i]).map((p) => p.fullName), failed = chosen.filter((_, i) => !sent[i]).map((p) => p.fullName);
    if (done.length) await this.db.forSchool(ctx.school.id, (tx) => audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'fees.sent', entity: 'Student', entityId: studentId, detail: { student: student.fullName, what: subject.startsWith('Receipt') ? subject : 'Fee statement', to: done } }));
    return { done, failed };
  }
  private async reach(tx: Tx, id: string) {
    const s = await tx.student.findUnique({ where: { id }, include: { contacts: { orderBy: { position: 'asc' }, include: { contact: true } }, guardians: { where: { membership: { status: 'ACTIVE' } }, include: { membership: { include: { user: true } } } } } });
    if (!s) throw new NotFoundException('Student not found');
    const seen = new Set<string>(), people = [
      ...s.contacts.filter((c) => !isHelper(c.relationship)).map((c) => ({ id: c.contactId, fullName: c.contact.fullName, relationship: c.relationship, phone: c.contact.phone, email: c.contact.email })),
      ...s.guardians.filter((g) => !isHelper(g.relationship)).map((g) => ({ id: g.membershipId, fullName: g.membership.user.fullName, relationship: g.relationship, phone: g.membership.user.phone, email: usernameOf(g.membership.user.email) ? null : g.membership.user.email })),
    ].filter((p) => { const key = p.email?.toLowerCase() ?? p.id; return !seen.has(key) && !!seen.add(key); });
    return { student: s, people };
  }
  private async statements(tx: Tx, where: Prisma.StudentWhereInput, termId?: string): Promise<StatementData[]> {
    const students = await tx.student.findMany({ where, orderBy: { fullName: 'asc' }, include: { class: true, fees: { orderBy: [{ on: 'asc' }, { id: 'asc' }] } } });
    const terms = await tx.term.findMany({ orderBy: { startsOn: 'asc' }, include: { year: true } }), ages = await agesOf(tx, students.map((s) => s.id));
    const due = new Map(terms.map((t) => [t.id, iso(t.feesDueOn ?? t.startsOn)])), payHow = (await tx.feeSettings.findFirst({ select: { payHow: true } }))?.payHow ?? null;
    return students.map((s) => ({
      student: { fullName: s.fullName, admissionNo: s.admissionNo, className: s.class?.name ?? null }, balance: balanceOf(s.fees), ages: ages.get(s.id)!, payHow,
      terms: feeTerms(terms.map((t) => ({ id: t.id, name: t.name, year: t.year.name, current: t.isCurrent })), s.fees.map((e) => show(e, false))).filter((t) => (termId ? t.id === termId : t.entries.length)).map((t) => ({ ...t, dueOn: due.get(t.id)! })),
    }));
  }
}
