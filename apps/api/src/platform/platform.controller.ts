import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { createSchoolSchema, platformSchoolSchema } from '@hankra/shared';
import type { z } from 'zod';
import { audit, diff } from '../audit/audit.js';
import { BrandingService } from '../branding/branding.service.js';
import { PlatformOnly } from '../common/access.js';
import { CurrentCtx, type Ctx } from '../common/context.js';
import { zod } from '../common/zod.pipe.js';
import { Db } from '../db/db.service.js';
import { UsersService } from '../users/users.service.js';

/** Platform administrators open schools and set their web address. They get no access to what is inside them. */
@Controller('platform/schools') @PlatformOnly()
export class PlatformController {
  constructor(private readonly db: Db, private readonly users: UsersService, private readonly branding: BrandingService) {}

  @Get()
  async list() {
    const rows = await this.db.run({ platform: true }, (tx) => tx.school.findMany({ orderBy: { name: 'asc' }, include: { branding: true } }));
    return rows.map((s) => ({
      id: s.id, name: s.name, slug: s.slug, createdAt: s.createdAt, customDomain: s.branding?.customDomain ?? null,
      showPoweredBy: s.branding?.showPoweredBy ?? true, primaryColor: s.branding?.primaryColor ?? null,
    }));
  }

  @Post()
  async create(@CurrentCtx() ctx: Ctx, @Body(zod(createSchoolSchema)) dto: z.output<typeof createSchoolSchema>) {
    const school = await this.db.run({ platform: true }, async (tx) => {
      const row = await tx.school.create({ data: { name: dto.name, slug: dto.slug } });
      await audit(tx, { actor: ctx, action: 'platform.school_created', entity: 'School', entityId: row.id, detail: { name: dto.name } });
      return row;
    });
    const invite = await this.users.createInvite(school.id, { email: dto.proprietorEmail, fullName: dto.proprietorName, phone: null, roles: ['PROPRIETOR'] }, ctx);
    return { id: school.id, emailSent: invite.emailSent };
  }

  @Put(':id') @HttpCode(204)
  async update(@CurrentCtx() ctx: Ctx, @Param('id', ParseUUIDPipe) schoolId: string, @Body(zod(platformSchoolSchema)) dto: z.output<typeof platformSchoolSchema>) {
    // Both scopes: the school's own, so that its Proprietor can see this in their activity log.
    await this.db.run({ platform: true, schoolId }, async (tx) => {
      await tx.school.findUniqueOrThrow({ where: { id: schoolId } });
      const before = (await tx.schoolBranding.findUnique({ where: { schoolId } })) ?? { customDomain: null, showPoweredBy: true };
      await tx.schoolBranding.upsert({ where: { schoolId }, update: dto, create: { ...dto, schoolId } });
      await audit(tx, { schoolId, actor: ctx, action: 'platform.school_updated', entity: 'School', entityId: schoolId, detail: diff<z.output<typeof platformSchoolSchema>>(before, dto) });
    });
    this.branding.domainsChanged();
  }
}
