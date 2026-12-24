import { Injectable } from '@nestjs/common';
import { BrandingService } from '../branding/branding.service.js';
import { Db } from '../db/db.service.js';
import { StorageService } from '../storage/storage.service.js';
import type { Letterhead } from './pdf.js';

@Injectable()
export class PapersService {
  constructor(private readonly db: Db, private readonly storage: StorageService, private readonly branding: BrandingService) {}

  /** The school's name, address, colour and logo for the top of a page. Call it outside other database work. */
  async letterhead(schoolId: string): Promise<Letterhead> {
    const brand = await this.branding.forSchool(schoolId);
    const { school, assets } = await this.db.forSchool(schoolId, async (tx) => ({ school: await tx.school.findUniqueOrThrow({ where: { id: schoolId } }), assets: await tx.brandAsset.findMany({ where: { contentType: { in: ['image/png', 'image/jpeg'] } } }) }));
    const a = assets.find((x) => x.kind === 'LOGO') ?? assets.find((x) => x.kind === 'ICON');
    const logo = !a ? null : a.bytes ? Buffer.from(a.bytes) : a.storageKey ? await this.storage.get(a.storageKey).catch(() => null) : null;
    return { name: school.name, motto: school.motto, address: school.address, phone: school.phone, email: school.email, color: brand.primaryColor, logo };
  }
}
