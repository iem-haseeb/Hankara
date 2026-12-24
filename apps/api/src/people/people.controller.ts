import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Put, Req, Res } from '@nestjs/common';
import { DATED_DOCUMENTS, DOCUMENT_TYPES, EXPIRING, isStaff, normalisePhone, personSchema, staffGroupsFor, staffSchema, type DocumentType, type StaffInput } from '@hankra/shared';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { audit, diff } from '../audit/audit.js';
import { SignedIn } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { pictureFrom } from '../common/image.js';
import { zod } from '../common/zod.pipe.js';
import { Db, type Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { StorageService } from '../storage/storage.service.js';
import { day, isoOrNull, myStudents } from '../students/records.js';
import { WhoPipe } from './who.js';

type PersonInput = z.output<typeof personSchema>;
const NO_PROFILE: PersonInput = { altPhone: null, address: null, ghanaPostGps: null, dateOfBirth: null, sex: null, emergencyName: null, emergencyRelationship: null, emergencyPhone: null, about: null, bloodGroup: null, medicalNote: null };
const DATES = ['startedOn', 'ntcExpiresOn', 'licenceExpiresOn', 'policeCheckOn', 'firstAidExpiresOn', 'foodCertExpiresOn'] as const;
const NO_STAFF: StaffInput = { staffNo: null, jobTitle: null, departmentId: null, startedOn: null, qualifications: null, ntcNumber: null, ntcExpiresOn: null, licenceNumber: null, licenceClass: null, licenceExpiresOn: null, policeCheckOn: null, firstAidExpiresOn: null, foodCertExpiresOn: null };

const INCLUDE = {
  user: true, profile: true, staff: { include: { department: true } }, photo: { select: { id: true } },
  classes: { include: { class: true }, orderBy: { class: { level: 'asc' } } }, courses: { include: { class: true, subject: true }, orderBy: [{ class: { level: 'asc' } }, { subject: { name: 'asc' } }] },
} satisfies Prisma.MembershipInclude;
type Member = Prisma.MembershipGetPayload<{ include: typeof INCLUDE }>;

const Who = () => Param('id', WhoPipe);

/** What the person asking may see and change. Every route here starts from this, because roles alone do not decide it. */
function rights(ctx: SchoolCtx, m: { id: string; roles: Member['roles'] }) {
  const can = (p: SchoolCtx['permissions'][number]) => ctx.permissions.includes(p);
  const self = m.id === ctx.membershipId, staff = isStaff(m.roles);
  return {
    self, staff,
    directory: self || can('users.view') || (staff ? can('staff.view') : can('students.view.all')),
    personal: self || (staff ? can('staff.view') : can('students.view.all')),
    record: staff && (self || can('staff.view')),
    children: m.roles.includes('PARENT') && (self || can('students.view.all')),
    editPersonal: self || (staff ? can('staff.manage') : can('students.manage')),
    editRecord: staff && can('staff.manage'),
  };
}

@Controller('people')
export class PeopleController {
  constructor(private readonly db: Db, private readonly storage: StorageService) {}

  @Get(':id') @SignedIn()
  one(@CurrentSchool() ctx: SchoolCtx, @Who() who: string) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const { m, may } = await this.find(tx, ctx, who);
      const record = m.staff && { ...m.staff, ...Object.fromEntries(DATES.map((k) => [k, isoOrNull(m.staff![k])])) } as typeof m.staff & StaffInput;
      const { membershipId: _m, schoolId: _s, department, ...staffRecord } = record ?? { ...NO_STAFF, membershipId: '', schoolId: '', department: null };
      const { membershipId: _p, schoolId: _i, ...personal } = m.profile ? { ...m.profile, dateOfBirth: isoOrNull(m.profile.dateOfBirth) } : { ...NO_PROFILE, membershipId: '', schoolId: '' };
      return {
        id: m.id, fullName: m.user.fullName, photoId: m.photo?.id ?? null, roles: may.directory ? m.roles : m.roles.filter((r) => r !== 'PARENT'), jobTitle: m.staff?.jobTitle ?? null, about: m.profile?.about ?? null, isSelf: may.self,
        classes: m.classes.map((c) => ({ id: c.classId, name: c.class.name })),
        courses: m.courses.map((c) => ({ id: c.id, classId: c.classId, className: c.class.name, subject: c.subject.name })),
        contact: may.directory ? { email: m.user.email, phone: m.user.phone, status: m.status, joinedOn: m.acceptedAt } : null,
        personal: may.personal ? personal : null,
        staff: may.record ? { ...staffRecord, department: department?.name ?? null } : null,
        children: may.children ? await this.children(tx, m) : null,
        canEdit: { personal: may.editPersonal, staff: may.editRecord },
      };
    });
  }

  /** Also points out a phone number that no longer matches the one the school would call. */
  private async children(tx: Tx, m: Member) {
    const links = await tx.guardianLink.findMany({
      where: { membershipId: m.id }, orderBy: { student: { fullName: 'asc' } },
      include: { student: { include: { class: true, photo: { select: { id: true } }, contacts: { where: { contact: { email: m.user.email } }, include: { contact: true } } } } },
    });
    const own = [m.user.phone, m.profile?.altPhone].map((p) => p && normalisePhone(p)).filter(Boolean);
    const cards = links.flatMap(({ student: s }) => s.contacts.map((c) => c.contact)).filter((c) => c.phone && own.length && !own.includes(c.phone));
    return {
      list: links.map(({ student: s, relationship }) => ({ id: s.id, fullName: s.fullName, relationship, className: s.class?.name ?? null, status: s.status, photoId: s.photo?.id ?? null })),
      otherPhone: cards[0]?.phone ?? null,
    };
  }

  @Put(':id/profile') @SignedIn() @HttpCode(204)
  async saveProfile(@CurrentSchool() ctx: SchoolCtx, @Who() who: string, @Body(zod(personSchema)) dto: PersonInput) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const { m, may } = await this.find(tx, ctx, who);
      if (!may.editPersonal) throw new ForbiddenException('You cannot change this profile');
      const data = { ...dto, dateOfBirth: dto.dateOfBirth ? day(dto.dateOfBirth) : null };
      await tx.personProfile.upsert({ where: { membershipId: m.id }, update: data, create: { ...data, membershipId: m.id, schoolId: ctx.school.id } });
      const before = m.profile ? { ...m.profile, dateOfBirth: isoOrNull(m.profile.dateOfBirth) } : NO_PROFILE;
      // Only which parts changed: the log is read by more people than a home address should be.
      const parts = Object.keys(diff<PersonInput>(before, dto));
      if (parts.length) await this.log(tx, ctx, 'person.details_changed', m, { parts });
    });
  }

  @Put(':id/staff') @SignedIn() @HttpCode(204)
  async saveStaff(@CurrentSchool() ctx: SchoolCtx, @Who() who: string, @Body(zod(staffSchema)) sent: StaffInput) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const { m, may } = await this.find(tx, ctx, who);
      if (!may.editRecord) throw new ForbiddenException('You cannot change this staff record');
      const { department: oldDepartment, ...old } = m.staff ? { ...m.staff, ...Object.fromEntries(DATES.map((k) => [k, isoOrNull(m.staff![k])])) } as typeof m.staff & StaffInput : { ...NO_STAFF, department: null };
      // A field that does not belong to the person's roles is not on the form, so what is stored there stays.
      const asked = new Set<string>(['departmentId', ...staffGroupsFor(m.roles).flatMap((g) => g.fields.map((f) => f.key))]);
      const dto = Object.fromEntries(Object.entries(sent).map(([k, v]) => [k, asked.has(k) ? v : old[k as keyof StaffInput]])) as StaffInput;
      const department = dto.departmentId ? await tx.department.findUnique({ where: { id: dto.departmentId } }) : null;
      if (dto.departmentId && !department) throw new BadRequestException({ message: 'Choose a department from the list', fields: { departmentId: 'Not found' } });
      const same = dto.staffNo ? await tx.staffRecord.findFirst({ where: { staffNo: { equals: dto.staffNo, mode: 'insensitive' }, membershipId: { not: m.id } }, include: { membership: { include: { user: true } } } }) : null;
      if (same) throw new ConflictException({ message: 'That staff number is taken', fields: { staffNo: `Used by ${same.membership.user.fullName}` } });
      const data = { ...dto, ...Object.fromEntries(DATES.map((k) => [k, dto[k] ? day(dto[k]) : null])) } as Prisma.StaffRecordUncheckedUpdateInput;
      await tx.staffRecord.upsert({ where: { membershipId: m.id }, update: data, create: { ...data, membershipId: m.id, schoolId: ctx.school.id } as Prisma.StaffRecordUncheckedCreateInput });
      const { departmentId, ...fields } = diff<StaffInput>(old, dto);
      const changes = { ...fields, ...(departmentId ? { department: [oldDepartment?.name ?? null, department?.name ?? null] } : {}) };
      if (Object.keys(changes).length) await this.log(tx, ctx, 'staff.updated', m, changes);
    });
  }

  // ---- Photo ----

  @Get(':id/photo') @SignedIn()
  async photo(@CurrentSchool() ctx: SchoolCtx, @Who() who: string, @Res() res: Response) {
    const p = await this.db.forSchool(ctx.school.id, async (tx) => tx.personPhoto.findUnique({ where: { membershipId: (await this.find(tx, ctx, who)).m.id } }));
    if (!p) throw new NotFoundException('No photo');
    res.set({ 'Content-Type': p.contentType, 'Cache-Control': 'private, no-cache' }).send(p.storageKey ? await this.storage.get(p.storageKey) : Buffer.from(p.bytes!));
  }
  @Put(':id/photo') @SignedIn() @HttpCode(204)
  async setPhoto(@CurrentSchool() ctx: SchoolCtx, @Who() who: string, @Req() req: Request) {
    const schoolId = ctx.school.id;
    const m = await this.db.forSchool(schoolId, (tx) => this.mayChangePhoto(tx, ctx, who));
    const { bytes, contentType } = pictureFrom(req.body);
    const id = randomUUID();
    const storageKey = this.storage.enabled ? `schools/${schoolId}/people/${id}` : null;
    if (storageKey) await this.storage.put(storageKey, bytes, contentType);
    const data = { id, contentType, storageKey, bytes: storageKey ? null : new Uint8Array(bytes) };
    const old = await this.db.forSchool(schoolId, async (tx) => {
      const before = await tx.personPhoto.findUnique({ where: { membershipId: m.id }, select: { storageKey: true } });
      await tx.personPhoto.upsert({ where: { membershipId: m.id }, update: data, create: { ...data, membershipId: m.id, schoolId } });
      await this.log(tx, ctx, 'person.photo_changed', m);
      return before?.storageKey;
    });
    if (old) await this.storage.remove(old);
  }
  @Delete(':id/photo') @SignedIn() @HttpCode(204)
  async removePhoto(@CurrentSchool() ctx: SchoolCtx, @Who() who: string) {
    const old = await this.db.forSchool(ctx.school.id, async (tx) => {
      const m = await this.mayChangePhoto(tx, ctx, who);
      const p = await tx.personPhoto.delete({ where: { membershipId: m.id }, select: { storageKey: true } });
      await this.log(tx, ctx, 'person.photo_removed', m);
      return p.storageKey;
    });
    if (old) await this.storage.remove(old);
  }

  private async mayChangePhoto(tx: Tx, ctx: SchoolCtx, who: string) {
    const { m, may } = await this.find(tx, ctx, who);
    if (!may.editPersonal) throw new ForbiddenException('You cannot change this photo');
    return m;
  }

  /** Colleagues may look each other up. Families may look up only the people who teach their children. Anyone else is "not found". */
  private async find(tx: Tx, ctx: SchoolCtx, who: string) {
    const m = await tx.membership.findUnique({ where: { id: who === 'me' ? ctx.membershipId : who }, include: INCLUDE });
    // A student's page is their student record. They have no second one here.
    if (!m || m.roles.includes('STUDENT')) throw new NotFoundException('Person not found');
    const may = rights(ctx, m);
    if (may.directory || may.personal) return { m, may };
    const known = may.staff && m.status === 'ACTIVE' && (isStaff(ctx.roles) || !!(await tx.schoolClass.findFirst({
      where: { students: { some: myStudents(ctx) }, OR: [{ teachers: { some: { membershipId: m.id } } }, { courses: { some: { teacherId: m.id } } }] }, select: { id: true },
    })));
    if (!known) throw new NotFoundException('Person not found');
    return { m, may };
  }
  private log(tx: Tx, ctx: SchoolCtx, action: string, m: Member, detail: Prisma.InputJsonObject = {}) {
    return audit(tx, { schoolId: ctx.school.id, actor: ctx, action, entity: 'Membership', entityId: m.id, detail: { person: m.user.fullName, ...detail } });
  }
}

/** Licences and certificates that have run out, or will within two months. */
export async function expiringSoon(tx: Tx) {
  const until = new Date(Date.now() + 60 * 86_400_000);
  const keys = Object.keys(EXPIRING) as (keyof typeof EXPIRING)[];
  const rows = await tx.staffRecord.findMany({ where: { membership: { status: 'ACTIVE' }, OR: keys.map((k) => ({ [k]: { lte: until } })) }, include: { membership: { include: { user: true } } } });
  const papers = await tx.document.findMany({ where: { membership: { status: 'ACTIVE' }, type: { in: DATED_DOCUMENTS }, expiresOn: { lte: until } }, select: { type: true, expiresOn: true, membership: { select: { id: true, user: { select: { fullName: true } } } } } });
  const fromPapers = papers.map((d) => ({ id: d.membership!.id, fullName: d.membership!.user.fullName, what: DOCUMENT_TYPES[d.type as DocumentType].label as string, on: isoOrNull(d.expiresOn)! }));
  return rows.flatMap((r) => {
    const relevant = new Set<string>(staffGroupsFor(r.membership.roles).flatMap((g) => g.fields.map((f) => f.key)));
    return keys.filter((k) => relevant.has(k) && r[k] && r[k] <= until).map((k) => ({ id: r.membershipId, fullName: r.membership.user.fullName, what: EXPIRING[k] as string, on: isoOrNull(r[k])! }));
  }).concat(fromPapers).sort((a, b) => a.on.localeCompare(b.on));
}
