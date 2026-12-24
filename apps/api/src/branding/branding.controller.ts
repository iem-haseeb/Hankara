import { BadRequestException, Body, Controller, Delete, Get, Header, HttpCode, NotFoundException, Param, ParseEnumPipe, ParseUUIDPipe, Put, Query, Req, Res } from '@nestjs/common';
import { brandingSchema, brandLookupSchema } from '@hankra/shared';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { audit, diff } from '../audit/audit.js';
import { Can, Public } from '../common/access.js';
import { CurrentSchool, type SchoolCtx } from '../common/context.js';
import { imageType } from '../common/image.js';
import { zod } from '../common/zod.pipe.js';
import { Db } from '../db/db.service.js';
import { AssetKind } from '../generated/prisma/client.js';
import { StorageService } from '../storage/storage.service.js';
import { BrandingService, HANKRA } from './branding.service.js';

@Controller()
export class BrandingController {
  constructor(private readonly db: Db, private readonly branding: BrandingService, private readonly storage: StorageService) {}

  @Get('branding') @Public()
  lookup(@Query(zod(brandLookupSchema)) q: z.output<typeof brandLookupSchema>) {
    return this.branding.lookup(q);
  }

  /** Lets phones and computers install the app under the school's own name and icon. */
  @Get('branding/manifest') @Public() @Header('Content-Type', 'application/manifest+json')
  async manifest(@Query(zod(brandLookupSchema)) q: z.output<typeof brandLookupSchema>) {
    const b = await this.branding.lookup(q);
    return JSON.stringify({
      name: b.schoolName && b.appName === HANKRA.appName ? `${b.appName} at ${b.schoolName}` : b.appName, short_name: b.appName.slice(0, 12),
      start_url: '/', scope: '/', display: 'standalone', background_color: '#ffffff', theme_color: b.primaryColor,
      icons: [{ src: b.iconUrl ?? '/icon.svg', sizes: b.iconUrl ? '512x512' : 'any' }],
    });
  }

  @Get('branding/assets/:id') @Public()
  async asset(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const a = await this.db.run({ platform: true }, (tx) => tx.brandAsset.findUnique({ where: { id } }));
    if (!a) throw new NotFoundException('Not found');
    // An id never changes content, so it can be cached for good. Email programs load it from other origins.
    res.set({ 'Content-Type': a.contentType, 'Cache-Control': 'public, max-age=31536000, immutable', 'Cross-Origin-Resource-Policy': 'cross-origin' }).send(a.storageKey ? await this.storage.get(a.storageKey) : Buffer.from(a.bytes!));
  }

  @Get('school/branding') @Can('branding.manage')
  current(@CurrentSchool() ctx: SchoolCtx) {
    return this.branding.forSchool(ctx.school.id);
  }
  @Put('school/branding') @Can('branding.manage') @HttpCode(204)
  async update(@CurrentSchool() ctx: SchoolCtx, @Body(zod(brandingSchema)) dto: z.output<typeof brandingSchema>) {
    await this.db.forSchool(ctx.school.id, async (tx) => {
      const schoolId = ctx.school.id;
      const before = (await tx.schoolBranding.findUnique({ where: { schoolId } })) ?? HANKRA;
      await tx.schoolBranding.upsert({ where: { schoolId }, update: dto, create: { ...dto, schoolId } });
      await audit(tx, { schoolId, actor: ctx, action: 'branding.updated', entity: 'School', entityId: schoolId, detail: diff<z.output<typeof brandingSchema>>(before, dto) });
    });
  }
  @Put('school/branding/assets/:kind') @Can('branding.manage') @HttpCode(204)
  async upload(@CurrentSchool() ctx: SchoolCtx, @Param('kind', new ParseEnumPipe(AssetKind)) kind: AssetKind, @Req() req: Request) {
    const bytes: unknown = req.body;
    const contentType = Buffer.isBuffer(bytes) ? imageType(bytes) : null;
    if (!contentType) throw new BadRequestException('Choose a PNG, JPEG or WebP image under 500 KB');
    const schoolId = ctx.school.id;
    const id = randomUUID();
    const storageKey = this.storage.enabled ? `schools/${schoolId}/branding/${id}` : null;
    if (storageKey) await this.storage.put(storageKey, bytes as Buffer, contentType);
    const old = await this.db.forSchool(schoolId, async (tx) => {
      const before = await tx.brandAsset.findUnique({ where: { schoolId_kind: { schoolId, kind } }, select: { storageKey: true } });
      await tx.brandAsset.deleteMany({ where: { schoolId, kind } });
      await tx.brandAsset.create({ data: { id, schoolId, kind, contentType, storageKey, bytes: storageKey ? null : new Uint8Array(bytes as Buffer) } });
      await audit(tx, { schoolId, actor: ctx, action: 'branding.image_changed', entity: 'School', entityId: schoolId, detail: { image: kind.toLowerCase() } });
      return before?.storageKey;
    });
    if (old) await this.storage.remove(old);
  }
  @Delete('school/branding/assets/:kind') @Can('branding.manage') @HttpCode(204)
  async remove(@CurrentSchool() ctx: SchoolCtx, @Param('kind', new ParseEnumPipe(AssetKind)) kind: AssetKind) {
    const old = await this.db.forSchool(ctx.school.id, async (tx) => {
      const before = await tx.brandAsset.findUnique({ where: { schoolId_kind: { schoolId: ctx.school.id, kind } }, select: { storageKey: true } });
      const { count } = await tx.brandAsset.deleteMany({ where: { schoolId: ctx.school.id, kind } });
      if (count) await audit(tx, { schoolId: ctx.school.id, actor: ctx, action: 'branding.image_removed', entity: 'School', entityId: ctx.school.id, detail: { image: kind.toLowerCase() } });
      return before?.storageKey;
    });
    if (old) await this.storage.remove(old);
  }
}
