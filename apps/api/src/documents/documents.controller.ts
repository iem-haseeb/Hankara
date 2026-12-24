import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import { DOCUMENT_TYPES, documentSchema, documentTypesOf, isStaff, MEDICAL_DOCUMENTS, WANTED_DOCUMENTS, type DocumentInput, type DocumentType } from '@hankra/shared';
import type { Request, Response } from 'express';
import { audit } from '../audit/audit.js';
import { Can, SignedIn } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { sendFile } from '../common/files.js';
import { zod } from '../common/zod.pipe.js';
import { Db, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { keepFile } from '../learning/access.js';
import { familiesOf, notify } from '../notices/notices.js';
import { WhoPipe } from '../people/who.js';
import { StorageService } from '../storage/storage.service.js';
import { day, isoOrNull } from '../students/records.js';

const Id = () => Param('id', ParseUUIDPipe);
const LIMIT = 40;
const COLUMNS = { id: true, type: true, title: true, issuedOn: true, expiresOn: true, shared: true, name: true, contentType: true, size: true, uploadedById: true, uploadedBy: true, createdAt: true } as const;
type Listed = Prisma.DocumentGetPayload<{ select: typeof COLUMNS }>;

/**
 * Which documents someone may open. Every query here starts from this.
 * A parent sees what the school shared and what they sent in themselves, but not what the other parent sent: families may live apart.
 */
function readable(ctx: SchoolCtx): Prisma.DocumentWhereInput {
  const can = (p: SchoolCtx['permissions'][number]) => ctx.permissions.includes(p);
  const OR: Prisma.DocumentWhereInput[] = [{ membershipId: ctx.membershipId }];
  if (can('staff.view')) OR.push({ membershipId: { not: null } });
  if (can('students.documents.view')) OR.push({ studentId: { not: null }, ...(can('students.medical.view') ? {} : { type: { notIn: MEDICAL_DOCUMENTS } }) });
  if (can('students.view.children')) OR.push({ student: { guardians: { some: { membershipId: ctx.membershipId } } }, OR: [{ shared: true }, { uploadedById: ctx.userId }] });
  return { OR };
}
const label = (d: { type: string; title: string | null }) => d.title ?? DOCUMENT_TYPES[d.type as DocumentType].label;

/** Papers the school keeps on file. Parents and staff can send theirs in, and only the office can remove one. */
@Controller('documents')
export class DocumentsController {
  constructor(private readonly db: Db, private readonly storage: StorageService) {}

  @Get('students/:id') @Can('students.documents.view', 'students.view.children')
  ofStudent(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const { s, office } = await this.student(tx, ctx, id);
      const docs = await tx.document.findMany({ where: { AND: [{ studentId: id }, readable(ctx)] }, orderBy: { id: 'desc' }, select: COLUMNS });
      const have = new Set((await tx.document.findMany({ where: { studentId: id, type: { in: WANTED_DOCUMENTS } }, select: { type: true } })).map((d) => d.type));
      return { items: docs.map(this.show), missing: WANTED_DOCUMENTS.filter((t) => !have.has(t)), canAdd: office || s.guardians.length > 0, canManage: office };
    });
  }
  @Post('students/:id') @Can('students.documents.manage', 'students.view.children')
  async addToStudent(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Req() req: Request, @Query() query: unknown, @Query(zod(documentSchema)) dto: DocumentInput) {
    const { s, office } = await this.db.forSchool(ctx.school.id, (tx) => this.student(tx, ctx, id));
    if (!office && !s.guardians.length) throw new ForbiddenException('You cannot add documents');
    return this.save(ctx, req, query, office ? dto : { ...dto, shared: false }, 'student', { studentId: id }, s.fullName);
  }

  @Get('people/:id') @SignedIn()
  ofPerson(@CurrentSchool() ctx: SchoolCtx, @Param('id', WhoPipe) who: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const { m, canManage, self } = await this.person(tx, ctx, who);
      const docs = await tx.document.findMany({ where: { AND: [{ membershipId: m.id }, readable(ctx)] }, orderBy: { id: 'desc' }, select: COLUMNS });
      return { items: docs.map(this.show), missing: [], canAdd: canManage || self, canManage };
    });
  }
  @Post('people/:id') @SignedIn()
  async addToPerson(@CurrentSchool() ctx: SchoolCtx, @Param('id', WhoPipe) who: string, @Req() req: Request, @Query() query: unknown, @Query(zod(documentSchema)) dto: DocumentInput) {
    const { m, canManage, self } = await this.db.forSchool(ctx.school.id, (tx) => this.person(tx, ctx, who));
    if (!canManage && !self) throw new ForbiddenException('You cannot add documents');
    return this.save(ctx, req, query, { ...dto, shared: false }, 'staff', { membershipId: m.id }, m.user.fullName);
  }

  private async save(ctx: SchoolCtx, req: Request, query: unknown, dto: DocumentInput, of: 'student' | 'staff', owner: { studentId: string } | { membershipId: string }, person: string) {
    if (!documentTypesOf(of).includes(dto.type)) throw new BadRequestException({ message: 'Choose what kind of document this is', fields: { type: 'Choose one from the list' } });
    const schoolId = ctx.school.id;
    await this.db.forSchool(schoolId, async (tx) => { if ((await tx.document.count({ where: owner })) >= LIMIT) throw new BadRequestException(`Up to ${LIMIT} documents fit here. Remove one first.`); });
    const file = await keepFile(this.storage, schoolId, req.body, (query as { name?: unknown }).name, 'documents');
    return this.db.forSchool(schoolId, async (tx) => {
      const d = await tx.document.create({ data: { ...file, ...owner, ...this.fields(dto), uploadedById: ctx.userId, uploadedBy: ctx.fullName }, select: COLUMNS });
      await this.log(tx, ctx, 'document.added', d, person);
      if ('studentId' in owner && dto.shared) await this.tellParents(tx, ctx, owner.studentId, d, person);
      return this.show(d);
    });
  }

  @Put(':id') @Can('students.documents.manage', 'staff.manage') @HttpCode(204)
  async update(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(documentSchema)) dto: DocumentInput) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const { d, person } = await this.managed(tx, ctx, id);
      if (!documentTypesOf(d.studentId ? 'student' : 'staff').includes(dto.type)) throw new BadRequestException({ message: 'Choose what kind of document this is', fields: { type: 'Choose one from the list' } });
      const shared = !!d.studentId && dto.shared;
      const now = await tx.document.update({ where: { id }, data: { ...this.fields(dto), shared }, select: COLUMNS });
      await this.log(tx, ctx, 'document.changed', now, person, d.studentId ? { sharedWithParents: shared } : {});
      if (d.studentId && shared && !d.shared) await this.tellParents(tx, ctx, d.studentId, now, person);
    });
  }
  @Delete(':id') @Can('students.documents.manage', 'staff.manage') @HttpCode(204)
  async remove(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    const key = await this.db.forSchool(ctx.school.id, async (tx) => {
      const { d, person } = await this.managed(tx, ctx, id);
      await tx.document.delete({ where: { id }, select: { id: true } });
      await this.log(tx, ctx, 'document.removed', d, person);
      return d.storageKey;
    });
    if (key) await this.storage.remove(key);
  }

  /** Opening someone else's paper is recorded, once per half hour. */
  @Get(':id/file') @SignedIn()
  async file(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Res() res: Response) {
    const d = await this.db.forSchool(ctx.school.id, async (tx) => {
      const found = await tx.document.findFirst({ where: { AND: [{ id }, readable(ctx)] }, include: { student: { select: { fullName: true, guardians: { where: { membershipId: ctx.membershipId } } } }, membership: { select: { user: { select: { fullName: true } } } } } });
      if (!found) throw new NotFoundException('Document not found');
      const own = found.uploadedById === ctx.userId || found.membershipId === ctx.membershipId || !!found.student?.guardians.length;
      const seen = own || (await tx.auditLog.count({ where: { action: 'document.opened', entityId: id, actorId: ctx.userId, createdAt: { gt: new Date(Date.now() - 30 * 60_000) } } }));
      if (!seen) await this.log(tx, ctx, 'document.opened', found, found.student?.fullName ?? found.membership!.user.fullName);
      return found;
    });
    sendFile(res, d, d.storageKey ? await this.storage.get(d.storageKey) : Buffer.from(d.bytes!));
  }

  private async student(tx: Tx, ctx: SchoolCtx, id: string) {
    const s = await tx.student.findUnique({ where: { id }, include: { guardians: { where: { membershipId: ctx.membershipId } } } });
    if (!s || !(ctx.permissions.includes('students.documents.view') || (s.guardians.length && ctx.permissions.includes('students.view.children')))) throw new NotFoundException('Student not found');
    return { s, office: ctx.permissions.includes('students.documents.manage') };
  }
  /** Only people who work here have papers of their own. */
  private async person(tx: Tx, ctx: SchoolCtx, who: string) {
    const m = await tx.membership.findUnique({ where: { id: who === 'me' ? ctx.membershipId : who }, include: { user: true } });
    const self = m?.id === ctx.membershipId;
    if (!m || !isStaff(m.roles) || !(self || ctx.permissions.includes('staff.view'))) throw new NotFoundException('Person not found');
    return { m, self, canManage: ctx.permissions.includes('staff.manage') };
  }
  private async managed(tx: Tx, ctx: SchoolCtx, id: string) {
    const d = await tx.document.findFirst({ where: { AND: [{ id }, readable(ctx)] }, select: { ...COLUMNS, studentId: true, storageKey: true, student: { select: { fullName: true } }, membership: { select: { user: { select: { fullName: true } } } } } });
    if (!d || !ctx.permissions.includes(d.studentId ? 'students.documents.manage' : 'staff.manage')) throw new NotFoundException('Document not found');
    return { d, person: d.student?.fullName ?? d.membership!.user.fullName };
  }
  private fields = (v: DocumentInput) => ({ type: v.type, title: v.title, shared: v.shared, issuedOn: v.issuedOn ? day(v.issuedOn) : null, expiresOn: v.expiresOn ? day(v.expiresOn) : null });
  private show = ({ uploadedById: _, ...d }: Listed) => ({ ...d, type: d.type as DocumentType, issuedOn: isoOrNull(d.issuedOn), expiresOn: isoOrNull(d.expiresOn) });
  private async tellParents(tx: Tx, ctx: SchoolCtx, studentId: string, d: { type: string; title: string | null }, person: string) {
    await notify(tx, ctx.school.id, (await familiesOf(tx, { id: studentId })).flatMap((f) => f.parents), { title: `The school shared a document about ${person}: ${label(d)}`, link: `/students/${studentId}` });
  }
  /** The kind of paper is logged, never its title: that may say something private. */
  private log(tx: Tx, ctx: SchoolCtx, action: string, d: { id: string; type: string }, person: string, more: Prisma.InputJsonObject = {}) {
    return audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity: 'Document', entityId: d.id, detail: { person, document: DOCUMENT_TYPES[d.type as DocumentType].label, ...more } });
  }
}
