import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { canManageRoles, type inviteUserSchema, type Role } from '@hankra/shared';
import type { z } from 'zod';
import { audit, type AuditEntry } from '../audit/audit.js';
import { clearMfa } from '../auth/auth.service.js';
import type { SchoolCtx } from '../common/context.js';
import { newToken, sha256 } from '../common/crypto.js';
import { BrandingService } from '../branding/branding.service.js';
import { Db, type Tx } from '../db/db.service.js';
import { MailService } from '../mail/mail.service.js';

const INVITE_MS = 7 * 24 * 3_600_000;

@Injectable()
export class UsersService {
  constructor(private readonly db: Db, private readonly mail: MailService, private readonly branding: BrandingService) {}

  list(ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rows = await tx.membership.findMany({
        where: { NOT: { roles: { has: 'STUDENT' } } }, // Managed on the student's own page.
        orderBy: { user: { fullName: 'asc' } },
        include: { user: true, classes: { select: { classId: true } }, photo: { select: { id: true } }, staff: { select: { jobTitle: true } } },
      });
      return rows.map((m) => ({
        id: m.id, fullName: m.user.fullName, email: m.user.email, phone: m.user.phone, roles: m.roles, status: m.status,
        mfaEnabled: !!m.user.mfaEnabledAt, classIds: m.classes.map((c) => c.classId), photoId: m.photo?.id ?? null, jobTitle: m.staff?.jobTitle ?? null,
        canManage: m.id !== ctx.membershipId && canManageRoles(ctx.roles, m.roles),
      }));
    });
  }

  async invite(ctx: SchoolCtx, dto: z.output<typeof inviteUserSchema>) {
    this.assertMayGrant(ctx, dto.roles);
    return this.createInvite(ctx.school.id, dto, ctx);
  }

  /** Also used when a platform administrator creates a school and its first Proprietor. */
  async createInvite(schoolId: string, dto: z.output<typeof inviteUserSchema>, actor: AuditEntry['actor']) {
    const { token, user, membershipId } = await this.db.forSchool(schoolId, async (tx) => {
      const user = await tx.user.upsert({
        where: { email: dto.email }, update: {}, create: { email: dto.email, fullName: dto.fullName, phone: dto.phone },
      });
      if (await tx.membership.findUnique({ where: { schoolId_userId: { schoolId, userId: user.id } } }))
        throw new ConflictException({ message: 'This person already has an account at this school', fields: { email: 'Already in use here' } });
      const m = await tx.membership.create({ data: { schoolId, userId: user.id, roles: dto.roles } });
      await audit(tx, { schoolId, actor, action: 'user.invited', entity: 'Membership', entityId: m.id, detail: { email: dto.email, roles: dto.roles } });
      return { user, membershipId: m.id, token: await this.issueToken(tx, schoolId, user.id, m.id) };
    });
    return { id: membershipId, emailSent: await this.mail.invite(user.email, user.fullName, await this.branding.forSchool(schoolId), token) };
  }

  async resendInvite(ctx: SchoolCtx, id: string) {
    const { user, token } = await this.db.forSchool(ctx.school.id, async (tx) => {
      const m = await this.manageable(tx, ctx, id);
      if (m.status !== 'INVITED') throw new BadRequestException('This person has already joined');
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'user.invite_resent', entity: 'Membership', entityId: id });
      return { user: m.user, token: await this.issueToken(tx, ctx.school.id, m.userId, id) };
    });
    return { emailSent: await this.mail.invite(user.email, user.fullName, await this.branding.forSchool(ctx.school.id), token) };
  }

  setRoles(ctx: SchoolCtx, id: string, roles: Role[]) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const m = await this.manageable(tx, ctx, id);
      this.assertMayGrant(ctx, roles);
      await tx.membership.update({ where: { id }, data: { roles } });
      // Otherwise old class access would silently return if the Teacher role were given back later.
      if (!roles.includes('TEACHER')) {
        await tx.classTeacher.deleteMany({ where: { membershipId: id } });
        await tx.course.updateMany({ where: { teacherId: id }, data: { teacherId: null } });
      }
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'user.roles_changed', entity: 'Membership', entityId: id, detail: { name: m.user.fullName, roles: [m.roles, roles] } });
    });
  }

  setStatus(ctx: SchoolCtx, id: string, wanted: 'ACTIVE' | 'DEACTIVATED') {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const m = await this.manageable(tx, ctx, id);
      // Someone who never accepted goes back to "invited", never straight to active.
      const status = wanted === 'ACTIVE' && !m.acceptedAt ? 'INVITED' : wanted;
      await tx.membership.update({ where: { id }, data: { status } });
      if (status === 'DEACTIVATED') {
        await tx.session.deleteMany({ where: { userId: m.userId, schoolId: ctx.school.id } });
        await tx.authToken.deleteMany({ where: { membershipId: id } });
      }
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: wanted === 'ACTIVE' ? 'user.reactivated' : 'user.deactivated', entity: 'Membership', entityId: id, detail: { name: m.user.fullName } });
    });
  }

  setClasses(ctx: SchoolCtx, id: string, classIds: string[]) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const m = await this.manageable(tx, ctx, id);
      if (!m.roles.includes('TEACHER')) throw new BadRequestException('Only teachers can be assigned to classes');
      const classes = await tx.schoolClass.findMany({ where: { id: { in: classIds } } });
      if (classes.length !== classIds.length) throw new BadRequestException('One of those classes was not found');
      await tx.classTeacher.deleteMany({ where: { membershipId: id } });
      await tx.classTeacher.createMany({ data: classIds.map((classId) => ({ schoolId: ctx.school.id, classId, membershipId: id })) });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'user.classes_changed', entity: 'Membership', entityId: id, detail: { name: m.user.fullName, classes: classes.map((c) => c.name) } });
    });
  }

  /** For someone who has lost both their phone and their recovery codes. */
  async resetMfa(ctx: SchoolCtx, id: string) {
    const target = await this.db.forSchool(ctx.school.id, (tx) => this.manageable(tx, ctx, id));
    // The login is shared between schools, so one school must not weaken it for another.
    const memberships = await this.db.forUser(target.userId, (tx) => tx.membership.count({ where: { userId: target.userId } }));
    if (memberships > 1 || target.user.isPlatformAdmin) throw new ForbiddenException('This person also uses Hankra elsewhere. Contact Hankra support.');
    await this.db.forSchool(ctx.school.id, async (tx) => {
      await clearMfa(tx, target.userId);
      await tx.session.deleteMany({ where: { userId: target.userId } });
      await tx.pushDevice.deleteMany({ where: { userId: target.userId } });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'user.mfa_reset', entity: 'Membership', entityId: id, detail: { name: target.user.fullName } });
    });
    void this.mail.securityNotice(target.user.email, target.user.fullName, 'Two-step sign-in was reset by your school.', await this.branding.forSchool(ctx.school.id));
  }

  private assertMayGrant(ctx: SchoolCtx, roles: Role[]) {
    if (!canManageRoles(ctx.roles, roles)) throw new ForbiddenException('You cannot give out one of those roles');
  }

  /** Nobody edits their own access. That also means a school can never lose its last Proprietor this way. */
  private async manageable(tx: Tx, ctx: SchoolCtx, id: string) {
    const m = await tx.membership.findUnique({ where: { id }, include: { user: true } });
    if (!m) throw new NotFoundException('User not found');
    if (m.id === ctx.membershipId) throw new ForbiddenException('You cannot change your own access');
    if (!canManageRoles(ctx.roles, m.roles)) throw new ForbiddenException('You cannot manage this person');
    return m;
  }

  private async issueToken(tx: Tx, schoolId: string, userId: string, membershipId: string) {
    const token = newToken();
    await tx.authToken.deleteMany({ where: { membershipId, purpose: 'INVITE' } });
    await tx.authToken.create({
      data: { tokenHash: sha256(token), purpose: 'INVITE', userId, schoolId, membershipId, expiresAt: new Date(Date.now() + INVITE_MS) },
    });
    return token;
  }
}
