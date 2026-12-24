import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Req, Res } from '@nestjs/common';
import { contactSchema, WANTED_DOCUMENTS, leaveSchema, linkGuardianSchema, medicalSchema, moveClassSchema, studentSchema, studentUpdateSchema } from '@hankra/shared';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { audit, diff } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { pictureFrom } from '../common/image.js';
import { zod } from '../common/zod.pipe.js';
import { Db, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { StorageService } from '../storage/storage.service.js';
import { UsersService } from '../users/users.service.js';
import { AT_SCHOOL, closeAccounts, contactKeys, currentYearId, day, eventRow, iso, isoOrNull, lockStudents, myStudents, nextNumbers, sameName, today, visibleStudents } from './records.js';

const Id = () => Param('id', ParseUUIDPipe);
const VIEW = ['students.view.all', 'students.view.assigned', 'students.view.children', 'students.view.self'] as const;
const NO_MEDICAL = { bloodGroup: null, genotype: null, allergies: null, conditions: null, medication: null, dietaryNeeds: null, immunisations: null, doctorName: null, doctorPhone: null, notes: null };

@Controller('students')
export class StudentsController {
  constructor(private readonly db: Db, private readonly storage: StorageService, private readonly users: UsersService) {}

  @Get() @Can(...VIEW)
  list(@CurrentSchool() ctx: SchoolCtx) {
    const full = ctx.permissions.includes('students.view.all'), papers = ctx.permissions.includes('students.documents.view');
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const have = papers ? await tx.document.findMany({ where: { type: { in: WANTED_DOCUMENTS }, studentId: { not: null } }, distinct: ['studentId', 'type'], select: { studentId: true } }) : [];
      const count = new Map<string | null, number>();
      for (const d of have) count.set(d.studentId, (count.get(d.studentId) ?? 0) + 1);
      const rows = await tx.student.findMany({
        where: visibleStudents(ctx), orderBy: { fullName: 'asc' },
        include: { class: { select: { id: true, name: true } }, photo: { select: { id: true } }, contacts: { orderBy: { position: 'asc' }, take: 1, include: { contact: true } } },
      });
      return rows.map((s) => ({
        id: s.id, admissionNo: s.admissionNo, fullName: s.fullName, preferredName: s.preferredName, class: s.class, status: s.status, photoId: s.photo?.id ?? null, missingDocuments: papers ? WANTED_DOCUMENTS.length - (count.get(s.id) ?? 0) : null,
        contact: full && s.contacts[0] ? { fullName: s.contacts[0].contact.fullName, relationship: s.contacts[0].relationship, phone: s.contacts[0].contact.phone } : null,
      }));
    });
  }

  /** Teachers and parents get the basics. Addresses and contacts stay with the office: parents may live apart, and not everyone may know where. */
  @Get(':id') @Can(...VIEW)
  one(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    const full = ctx.permissions.includes('students.view.all');
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const s = await tx.student.findFirst({
        where: { AND: [{ id }, visibleStudents(ctx)] },
        include: { class: { include: { teachers: { where: AT_SCHOOL, include: { membership: { include: { user: true } } } } } }, photo: { select: { id: true } } },
      });
      if (!s) throw new NotFoundException('Student not found');
      const basics = {
        id: s.id, admissionNo: s.admissionNo, fullName: s.fullName, preferredName: s.preferredName, sex: s.sex, dateOfBirth: isoOrNull(s.dateOfBirth),
        class: s.class && { id: s.class.id, name: s.class.name }, teachers: s.class?.teachers.map((t) => t.membership.user.fullName) ?? [],
        status: s.status, admittedOn: isoOrNull(s.admittedOn), leftOn: isoOrNull(s.leftOn), photoId: s.photo?.id ?? null,
      };
      return full ? { ...basics, office: await this.office(tx, s) } : { ...basics, office: null };
    });
  }

  private async office(tx: Tx, s: Prisma.StudentModel) {
    const guardians = await tx.guardianLink.findMany({ where: { studentId: s.id }, include: { membership: { include: { user: true } } } });
    const contacts = await tx.studentContact.findMany({ where: { studentId: s.id }, orderBy: { position: 'asc' }, include: { contact: { include: { students: { include: { student: true } } } } } });
    const siblings = await tx.student.findMany({
      where: { id: { not: s.id }, OR: [
        { contacts: { some: { contactId: { in: contacts.map((c) => c.contactId) }, relationship: { in: ['Mother', 'Father', 'Guardian', 'Parent'], mode: 'insensitive' } } } },
        { guardians: { some: { membershipId: { in: guardians.map((g) => g.membershipId) } } } },
      ] }, orderBy: { fullName: 'asc' }, include: { class: true },
    });
    const events = await tx.studentEvent.findMany({ where: { studentId: s.id }, orderBy: [{ on: 'desc' }, { id: 'desc' }], include: { year: true, fromClass: true, toClass: true } });
    return {
      address: s.address, ghanaPostGps: s.ghanaPostGps, previousSchool: s.previousSchool,
      guardians: guardians.map((g) => ({ membershipId: g.membershipId, fullName: g.membership.user.fullName, email: g.membership.user.email, relationship: g.relationship, status: g.membership.status })),
      contacts: contacts.map(({ contact: c, ...l }) => ({
        id: c.id, fullName: c.fullName, phone: c.phone, altPhone: c.altPhone, email: c.email, relationship: l.relationship, livesWith: l.livesWith, isEmergency: l.isEmergency, mayCollect: l.mayCollect,
        sharedWith: c.students.filter((x) => x.studentId !== s.id).map((x) => x.student.fullName),
      })),
      siblings: siblings.map((x) => ({ id: x.id, fullName: x.fullName, className: x.class?.name ?? null, status: x.status })),
      history: events.map((e) => ({ id: e.id, type: e.type, on: iso(e.on), year: e.year?.name ?? null, from: e.fromClass?.name ?? null, to: e.toClass?.name ?? null, note: e.note, by: e.actorName })),
    };
  }

  @Post() @Can('students.manage')
  create(@CurrentSchool() ctx: SchoolCtx, @Body(zod(studentSchema)) { confirmDuplicate, contacts, yearId, ...dto }: z.output<typeof studentSchema>) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      await lockStudents(tx, ctx.school.id);
      if (!confirmDuplicate) {
        const same = await tx.student.findFirst({ where: { fullName: { equals: dto.fullName, mode: 'insensitive' }, ...(dto.dateOfBirth ? { OR: [{ dateOfBirth: day(dto.dateOfBirth) }, { dateOfBirth: null }] } : {}) } });
        if (same) throw new ConflictException({ code: 'POSSIBLE_DUPLICATE', message: `${same.fullName} is already here, with admission number ${same.admissionNo}. Is this a different child?` });
      }
      await this.checkClass(tx, dto.classId);
      const admittedOn = dto.admittedOn ?? today();
      const nowYear = await tx.academicYear.findFirst({ where: { isCurrent: true } });
      const year = yearId ? await tx.academicYear.findUnique({ where: { id: yearId } }) : nowYear;
      if (yearId && !year) throw new BadRequestException({ message: 'Choose a school year', fields: { yearId: 'Choose a school year' } });
      // Someone registered for a later year is not in this year's class lists. New school year puts them in their class.
      const later = !!year && !!nowYear && year.startsOn > nowYear.startsOn;
      const admissionNo = dto.admissionNo ?? (await nextNumbers(tx, ctx.school.id, [admittedOn.slice(0, 4)]))[0]!;
      await this.checkNumber(tx, admissionNo);
      const row = await tx.student.create({ data: { ...dto, classId: later ? null : dto.classId, admissionNo, admittedOn: day(admittedOn), dateOfBirth: dto.dateOfBirth ? day(dto.dateOfBirth) : null, schoolId: ctx.school.id } });
      await tx.studentEvent.create({ data: eventRow(ctx, { studentId: row.id, type: 'ADMITTED', on: admittedOn, yearId: year?.id ?? null, toClassId: dto.classId }) });
      for (const [i, c] of contacts.entries()) await this.attach(tx, ctx, row, c, i);
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'student.created', entity: 'Student', entityId: row.id, detail: { admissionNo, name: dto.fullName } });
      return { id: row.id, admissionNo };
    });
  }
  @Put(':id') @Can('students.manage') @HttpCode(204)
  async update(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(studentUpdateSchema)) dto: z.output<typeof studentUpdateSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const before = await tx.student.findUniqueOrThrow({ where: { id } });
      if (dto.admissionNo !== before.admissionNo) await this.checkNumber(tx, dto.admissionNo);
      await tx.student.update({ where: { id }, data: { ...dto, admittedOn: dto.admittedOn ? day(dto.admittedOn) : null, dateOfBirth: dto.dateOfBirth ? day(dto.dateOfBirth) : null } });
      if (dto.fullName !== before.fullName) await tx.user.updateMany({ where: { memberships: { some: { student: { id } } } }, data: { fullName: dto.fullName } });
      const changes = diff<z.output<typeof studentUpdateSchema>>({ ...before, admittedOn: isoOrNull(before.admittedOn), dateOfBirth: isoOrNull(before.dateOfBirth) }, dto);
      if (Object.keys(changes).length) await this.log(tx, ctx, 'student.updated', id, { student: before.fullName, ...changes });
    });
  }

  // ---- Moving, leaving and coming back ----

  @Post(':id/class') @Can('students.manage') @HttpCode(204)
  async moveClass(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(moveClassSchema)) dto: z.output<typeof moveClassSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      await lockStudents(tx, ctx.school.id);
      const s = await tx.student.findUniqueOrThrow({ where: { id }, include: { class: true } });
      const to = await this.checkClass(tx, dto.classId);
      const returning = s.status !== 'ACTIVE';
      if (!returning && s.classId === dto.classId) throw new BadRequestException('The student is already in that class');
      this.checkDate(dto.on, returning ? s.leftOn : null);
      await tx.student.update({ where: { id }, data: { classId: dto.classId, status: 'ACTIVE', leftOn: null } });
      await tx.studentEvent.create({ data: eventRow(ctx, { studentId: id, type: returning ? 'RETURNED' : 'CLASS_CHANGED', on: dto.on, yearId: await currentYearId(tx), fromClassId: s.classId, toClassId: dto.classId, note: dto.note }) });
      await this.log(tx, ctx, returning ? 'student.returned' : 'student.class_changed', id, { student: s.fullName, ...(returning ? {} : { from: s.class?.name ?? 'No class' }), to: to?.name ?? 'No class' });
    });
  }
  @Post(':id/leave') @Can('students.manage') @HttpCode(204)
  async leave(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(leaveSchema)) dto: z.output<typeof leaveSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      await lockStudents(tx, ctx.school.id);
      const s = await tx.student.findUniqueOrThrow({ where: { id } });
      if (s.status !== 'ACTIVE') throw new BadRequestException('This student has already left');
      this.checkDate(dto.on, s.admittedOn);
      await tx.student.update({ where: { id }, data: { status: dto.status, leftOn: day(dto.on), classId: null } });
      await closeAccounts(tx, ctx.school.id, [id]);
      await tx.studentEvent.create({ data: eventRow(ctx, { studentId: id, type: dto.status, on: dto.on, yearId: await currentYearId(tx), fromClassId: s.classId, note: dto.note }) });
      await this.log(tx, ctx, 'student.left', id, { student: s.fullName, how: dto.status.toLowerCase(), on: dto.on });
    });
  }

  // ---- People to call ----

  @Post(':id/contacts') @Can('students.manage') @HttpCode(204)
  async addContact(@CurrentSchool() ctx: SchoolCtx, @Id() studentId: string, @Body(zod(contactSchema)) dto: z.output<typeof contactSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      await lockStudents(tx, ctx.school.id);
      const student = await tx.student.findUniqueOrThrow({ where: { id: studentId }, include: { contacts: true } });
      const contact = await this.attach(tx, ctx, student, dto, Math.max(-1, ...student.contacts.map((c) => c.position)) + 1);
      await this.log(tx, ctx, 'student.contact_added', studentId, { student: student.fullName, contact: contact.fullName, relationship: dto.relationship });
    });
  }
  /** Adds someone to call. A person already known through a brother or sister is the same contact, and keeps their details: only blanks are filled in. */
  private async attach(tx: Tx, ctx: SchoolCtx, student: { id: string }, { fullName, phone, altPhone, email, ...link }: z.output<typeof contactSchema>, position: number) {
    const wanted = contactKeys({ fullName, phone, email });
    const known = (await tx.contact.findMany({ where: { OR: [...(phone ? [{ phone }] : []), ...(email ? [{ email }] : [])] } })).find((c) => contactKeys(c).some((k) => wanted.includes(k)));
    if (known && (await tx.studentContact.count({ where: { studentId: student.id, contactId: known.id } }))) throw new ConflictException(`${known.fullName} is already a contact`);
    const contact = known ?? await tx.contact.create({ data: { schoolId: ctx.school.id, fullName, phone, altPhone, email } });
    if (known) await tx.contact.update({ where: { id: known.id }, data: { phone: known.phone ?? phone, altPhone: known.altPhone ?? altPhone, email: known.email ?? email } });
    await tx.studentContact.create({ data: { ...link, studentId: student.id, contactId: contact.id, schoolId: ctx.school.id, position } });
    return contact;
  }
  @Put(':id/contacts/:contactId') @Can('students.manage') @HttpCode(204)
  async updateContact(@CurrentSchool() ctx: SchoolCtx, @Id() studentId: string, @Param('contactId', ParseUUIDPipe) contactId: string, @Body(zod(contactSchema)) dto: z.output<typeof contactSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const before = await this.contactLink(tx, studentId, contactId);
      const { fullName, phone, altPhone, email, ...link } = dto;
      await tx.contact.update({ where: { id: contactId }, data: { fullName, phone, altPhone, email } });
      await tx.studentContact.update({ where: { studentId_contactId: { studentId, contactId } }, data: link });
      const changes = diff<z.output<typeof contactSchema>>({ ...before.contact, ...before }, dto);
      if (Object.keys(changes).length) await this.log(tx, ctx, 'student.contact_updated', studentId, { student: before.student.fullName, contact: before.contact.fullName, ...changes });
    });
  }
  @Delete(':id/contacts/:contactId') @Can('students.manage') @HttpCode(204)
  async removeContact(@CurrentSchool() ctx: SchoolCtx, @Id() studentId: string, @Param('contactId', ParseUUIDPipe) contactId: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const link = await this.contactLink(tx, studentId, contactId);
      await tx.studentContact.delete({ where: { studentId_contactId: { studentId, contactId } } });
      if (!(await tx.studentContact.count({ where: { contactId } }))) await tx.contact.delete({ where: { id: contactId } });
      await this.log(tx, ctx, 'student.contact_removed', studentId, { student: link.student.fullName, contact: link.contact.fullName });
    });
  }
  /** Gives a contact an account in the app, for every current child they are a contact of. */
  @Post(':id/contacts/:contactId/invite') @Can('students.manage') @HttpCode(200)
  async invite(@CurrentSchool() ctx: SchoolCtx, @Id() studentId: string, @Param('contactId', ParseUUIDPipe) contactId: string) {
    const found = await this.db.forSchool(ctx.school.id, async (tx) => {
      const { contact } = await this.contactLink(tx, studentId, contactId);
      if (!contact.email) throw new BadRequestException('Add an email address for this contact first');
      const member = await tx.membership.findFirst({ where: { user: { email: contact.email } } });
      if (member && !member.roles.includes('PARENT')) throw new BadRequestException('This email belongs to a staff account. Add the Parent role under People, then link the account here.');
      if (member?.status === 'DEACTIVATED') throw new BadRequestException('This person’s account is deactivated. Reactivate it under People first.');
      return { contact, email: contact.email, memberId: member?.id };
    });
    const sent = found.memberId ? null : await this.users.invite(ctx, { email: found.email, fullName: found.contact.fullName, phone: found.contact.phone, roles: ['PARENT'] });
    const membershipId = found.memberId ?? sent!.id;
    const children = await this.db.forSchool(ctx.school.id, async (tx) => {
      const links = await tx.studentContact.findMany({ where: { contactId, student: { status: 'ACTIVE' } }, include: { student: true } });
      await tx.guardianLink.createMany({ skipDuplicates: true, data: links.map((l) => ({ schoolId: ctx.school.id, studentId: l.studentId, membershipId, relationship: l.relationship })) });
      for (const l of links) await this.log(tx, ctx, 'student.parent_linked', l.studentId, { student: l.student.fullName, parent: found.contact.fullName, relationship: l.relationship });
      return links.map((l) => l.student.fullName);
    });
    return { invited: !!sent, emailSent: sent?.emailSent ?? null, children };
  }

  // ---- Accounts in the app ----

  @Post(':id/guardians') @Can('students.manage') @HttpCode(204)
  async link(@CurrentSchool() ctx: SchoolCtx, @Id() studentId: string, @Body(zod(linkGuardianSchema)) dto: z.output<typeof linkGuardianSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const student = await tx.student.findUniqueOrThrow({ where: { id: studentId } });
      const parent = await tx.membership.findUnique({ where: { id: dto.membershipId }, include: { user: true } });
      if (!parent?.roles.includes('PARENT')) throw new BadRequestException('Choose someone with the Parent role');
      await tx.guardianLink.create({ data: { ...dto, studentId, schoolId: ctx.school.id } });
      await this.log(tx, ctx, 'student.parent_linked', studentId, { student: student.fullName, parent: parent.user.fullName, relationship: dto.relationship });
    });
  }
  @Delete(':id/guardians/:membershipId') @Can('students.manage') @HttpCode(204)
  async unlink(@CurrentSchool() ctx: SchoolCtx, @Id() studentId: string, @Param('membershipId', ParseUUIDPipe) membershipId: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const link = await tx.guardianLink.delete({
        where: { studentId_membershipId: { studentId, membershipId } },
        include: { student: true, membership: { include: { user: true } } },
      });
      await this.log(tx, ctx, 'student.parent_unlinked', studentId, { student: link.student.fullName, parent: link.membership.user.fullName });
    });
  }

  // ---- Medical: its own permission, and every look is recorded ----

  /** Parents may read what is recorded about their own child, without the school's private notes. */
  @Get(':id/medical') @Can('students.medical.view', 'students.view.children')
  medical(@CurrentSchool() ctx: SchoolCtx, @Id() id: string) {
    const staff = ctx.permissions.includes('students.medical.view');
    return this.db.forSchool(ctx.school.id, async (tx) => {
      // Not visibleStudents alone: a teacher who is also a parent must not reach their class's records this way.
      const s = await tx.student.findFirst({ where: { AND: [{ id }, staff ? visibleStudents(ctx) : myStudents(ctx)] }, include: { medical: true } });
      if (!s) throw new NotFoundException('Student not found');
      const seen = !staff || (await tx.auditLog.count({ where: { action: 'student.medical_viewed', entityId: id, actorId: ctx.userId, createdAt: { gt: new Date(Date.now() - 30 * 60_000) } } }));
      if (!seen) await this.log(tx, ctx, 'student.medical_viewed', id, { student: s.fullName });
      const { studentId: _s, schoolId: _i, updatedAt, ...rest } = s.medical ?? { ...NO_MEDICAL, studentId: '', schoolId: '', updatedAt: null };
      return { ...rest, notes: staff ? rest.notes : null, updatedAt };
    });
  }
  @Put(':id/medical') @Can('students.medical.manage') @HttpCode(204)
  async saveMedical(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Body(zod(medicalSchema)) dto: z.output<typeof medicalSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const s = await tx.student.findUniqueOrThrow({ where: { id }, include: { medical: true } });
      await tx.studentMedical.upsert({ where: { studentId: id }, update: dto, create: { ...dto, studentId: id, schoolId: ctx.school.id } });
      // The log says which parts changed, never what they say: it is read by more people than the record is.
      const changed = Object.keys(diff<z.output<typeof medicalSchema>>(s.medical ?? NO_MEDICAL, dto));
      if (changed.length) await this.log(tx, ctx, 'student.medical_changed', id, { student: s.fullName, parts: changed });
    });
  }

  // ---- Photo ----

  /** Drivers see the faces of the children on their own route, and nothing else of the record. */
  @Get(':id/photo') @Can(...VIEW, 'transport.drive')
  async photo(@CurrentSchool() ctx: SchoolCtx, @Id() id: string, @Res() res: Response) {
    const p = await this.db.forSchool(ctx.school.id, (tx) => tx.studentPhoto.findFirst({ where: { student: { AND: [{ id }, ctx.permissions.includes('transport.drive') ? { OR: [visibleStudents(ctx), { busRider: { route: { OR: [{ driverId: ctx.membershipId }, { escortId: ctx.membershipId }] } } }] } : visibleStudents(ctx)] } } }));
    if (!p) throw new NotFoundException('No photo');
    // Kept by the browser, but checked with us every time, so it is gone once access is.
    res.set({ 'Content-Type': p.contentType, 'Cache-Control': 'private, no-cache' }).send(p.storageKey ? await this.storage.get(p.storageKey) : Buffer.from(p.bytes!));
  }
  @Put(':id/photo') @Can('students.manage') @HttpCode(204)
  async setPhoto(@CurrentSchool() ctx: SchoolCtx, @Id() studentId: string, @Req() req: Request) {
    const { bytes, contentType } = pictureFrom(req.body);
    const schoolId = ctx.school.id;
    const student = await this.db.forSchool(schoolId, (tx) => tx.student.findUniqueOrThrow({ where: { id: studentId } }));
    const id = randomUUID();
    const storageKey = this.storage.enabled ? `schools/${schoolId}/students/${id}` : null;
    if (storageKey) await this.storage.put(storageKey, bytes, contentType);
    const data = { id, contentType, storageKey, bytes: storageKey ? null : new Uint8Array(bytes) };
    const old = await this.db.forSchool(schoolId, async (tx) => {
      const before = await tx.studentPhoto.findUnique({ where: { studentId }, select: { storageKey: true } });
      await tx.studentPhoto.upsert({ where: { studentId }, update: data, create: { ...data, studentId, schoolId } });
      await this.log(tx, ctx, 'student.photo_changed', studentId, { student: student.fullName });
      return before?.storageKey;
    });
    if (old) await this.storage.remove(old);
  }
  @Delete(':id/photo') @Can('students.manage') @HttpCode(204)
  async removePhoto(@CurrentSchool() ctx: SchoolCtx, @Id() studentId: string) {
    const old = await this.db.forSchool(ctx.school.id, async (tx) => {
      const p = await tx.studentPhoto.delete({ where: { studentId }, select: { storageKey: true, student: { select: { fullName: true } } } });
      await this.log(tx, ctx, 'student.photo_removed', studentId, { student: p.student.fullName });
      return p.storageKey;
    });
    if (old) await this.storage.remove(old);
  }

  private log(tx: Tx, ctx: SchoolCtx, action: string, entityId: string, detail: Prisma.InputJsonObject) {
    return audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity: 'Student', entityId, detail });
  }
  private async contactLink(tx: Tx, studentId: string, contactId: string) {
    return tx.studentContact.findUniqueOrThrow({ where: { studentId_contactId: { studentId, contactId } }, include: { contact: true, student: true } });
  }
  private async checkClass(tx: Tx, classId: string | null) {
    if (!classId) return null;
    const c = await tx.schoolClass.findUnique({ where: { id: classId } });
    if (!c?.isActive) throw new BadRequestException({ message: 'Choose a class that is in use', fields: { classId: 'Choose a class that is in use' } });
    return c;
  }
  private async checkNumber(tx: Tx, admissionNo: string) {
    const other = await tx.student.findFirst({ where: { admissionNo: { equals: admissionNo, mode: 'insensitive' } } });
    if (other && sameName(other.admissionNo) === sameName(admissionNo)) throw new ConflictException({ message: `${other.fullName} already has this admission number`, fields: { admissionNo: `Used by ${other.fullName}` } });
  }
  private checkDate(on: string, notBefore: Date | null) {
    const message = on > today() ? 'The date cannot be in the future' : notBefore && on < iso(notBefore) ? `The date cannot be before ${iso(notBefore)}` : null;
    if (message) throw new BadRequestException({ message, fields: { on: message } });
  }
}
