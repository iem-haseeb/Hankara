import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { canManageRoles, DEFAULT_POLICY, securityPolicySchema, type SecurityPolicyInput } from '@hankra/shared';
import { audit, diff } from '../audit/audit.js';
import { Can } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db } from '../db/db.service.js';

const fields = (p: SecurityPolicyInput): SecurityPolicyInput => ({
  privilegedIdleMinutes: p.privilegedIdleMinutes, privilegedSessionHours: p.privilegedSessionHours,
  standardSessionDays: p.standardSessionDays, trustedDeviceDays: p.trustedDeviceDays, allowEmailCodes: p.allowEmailCodes,
});

@Controller('school')
export class SecurityController {
  constructor(private readonly db: Db) {}

  @Get('security') @Can('security.manage')
  policy(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => fields((await tx.securityPolicy.findUnique({ where: { schoolId: ctx.school.id } })) ?? DEFAULT_POLICY));
  }
  @Put('security') @Can('security.manage') @HttpCode(204)
  async update(@CurrentSchool() ctx: SchoolCtx, @Body(zod(securityPolicySchema)) dto: SecurityPolicyInput) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const schoolId = ctx.school.id;
      const before = fields((await tx.securityPolicy.findUnique({ where: { schoolId } })) ?? DEFAULT_POLICY);
      await tx.securityPolicy.upsert({ where: { schoolId }, update: dto, create: { ...dto, schoolId } });
      await audit(tx, { schoolId, actor: ctx, action: 'security.updated', entity: 'School', entityId: schoolId, detail: diff(before, dto) });
    });
  }

  /** Everyone signed in to this school now. The session table has no row-level security, so schoolId is filtered here. */
  @Get('sessions') @Can('users.manage')
  sessions(@CurrentSchool() ctx: SchoolCtx) {
    return this.db.forSchool(ctx.school.id, async (tx) => {
      const rows = await tx.session.findMany({ where: { schoolId: ctx.school.id, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: 'desc' }, take: 200, include: { user: { select: { fullName: true } } } });
      const members = await tx.membership.findMany({ where: { userId: { in: rows.map((r) => r.userId) } } });
      return rows.flatMap((s) => {
        const m = members.find((x) => x.userId === s.userId);
        return m ? [{
          id: s.id, fullName: s.user.fullName, roles: m.roles, ip: s.ip, userAgent: s.userAgent, lastSeenAt: s.lastSeenAt, createdAt: s.createdAt,
          current: s.id === ctx.sessionId, canEnd: s.id !== ctx.sessionId && (s.userId === ctx.userId || canManageRoles(ctx.roles, m.roles)),
        }] : [];
      });
    });
  }
  @Delete('sessions/:id') @Can('users.manage') @HttpCode(204)
  async end(@CurrentSchool() ctx: SchoolCtx, @Param('id', ParseUUIDPipe) id: string) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const s = await tx.session.findFirst({ where: { id, schoolId: ctx.school.id }, include: { user: { select: { fullName: true } } } });
      const m = s && (await tx.membership.findFirst({ where: { userId: s.userId } }));
      if (!s || !m) throw new NotFoundException('That session has already ended');
      if (s.userId !== ctx.userId && !canManageRoles(ctx.roles, m.roles)) throw new ForbiddenException('You cannot manage this person');
      await tx.session.deleteMany({ where: { id } });
      await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'user.signed_out', entity: 'Membership', entityId: m.id, detail: { name: s.user.fullName } });
    });
  }
}
