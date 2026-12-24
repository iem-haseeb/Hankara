import { Injectable } from '@nestjs/common';
import { DEFAULT_BRAND } from '@hankra/shared';
import { config, isProduction } from '../config.js';
import { Db } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';

/** What anyone may see on a school's sign-in page. Nothing private belongs in here. */
export type Brand = {
  slug: string | null; schoolName: string | null; appName: string; tagline: string | null; loginMessage: string | null;
  primaryColor: string; accentColor: string; logoUrl: string | null; iconUrl: string | null;
  supportEmail: string | null; supportPhone: string | null; showPoweredBy: boolean;
};
export type MailBrand = Brand & { baseUrl: string };

export const HANKRA: Brand = {
  slug: null, schoolName: null, appName: 'Hankra', tagline: 'Safe inside, growing together', loginMessage: null, ...DEFAULT_BRAND,
  logoUrl: null, iconUrl: null, supportEmail: null, supportPhone: null, showPoweredBy: false,
};
const assetUrl = (id?: string) => (id ? `/api/branding/assets/${id}` : null);
const originFor = (domain: string) => `https://${domain}`;

@Injectable()
export class BrandingService {
  private domains: { at: number; origins: Set<string> } | null = null;
  constructor(private readonly db: Db) {}

  private async find(where: Prisma.SchoolWhereInput) {
    const s = await this.db.run({ platform: true }, (tx) => tx.school.findFirst({
      where, select: { name: true, slug: true, branding: true, brandAssets: { select: { id: true, kind: true } } },
    }));
    if (!s) return null;
    const b = s.branding;
    const asset = (kind: 'LOGO' | 'ICON') => assetUrl(s.brandAssets.find((a) => a.kind === kind)?.id);
    const brand: Brand = {
      slug: s.slug, schoolName: s.name, appName: b?.appName ?? HANKRA.appName, tagline: b ? b.tagline : HANKRA.tagline, loginMessage: b?.loginMessage ?? null,
      primaryColor: b?.primaryColor ?? HANKRA.primaryColor, accentColor: b?.accentColor ?? HANKRA.accentColor,
      logoUrl: asset('LOGO'), iconUrl: asset('ICON'), supportEmail: b?.supportEmail ?? null, supportPhone: b?.supportPhone ?? null,
      showPoweredBy: b?.showPoweredBy ?? true,
    };
    return { brand, domain: b?.customDomain ?? null };
  }

  /** By custom domain first, then by the school's short name. Unknown schools get the plain Hankra look. */
  async lookup(q: { school?: string; host?: string }): Promise<Brand> {
    const host = q.host?.toLowerCase();
    const found = (host && host.includes('.') ? await this.find({ branding: { customDomain: host } }) : null)
      ?? (q.school ? await this.find({ slug: q.school }) : null);
    return found?.brand ?? HANKRA;
  }
  async forSchool(schoolId: string | null | undefined): Promise<MailBrand> {
    const found = schoolId ? await this.find({ id: schoolId }) : null;
    return { ...(found?.brand ?? HANKRA), baseUrl: found?.domain ? originFor(found.domain) : config.WEB_ORIGIN };
  }

  /** The sites allowed to send writes: ours, and each school's own domain. */
  async isAllowedOrigin(origin: string): Promise<boolean> {
    if (origin === config.WEB_ORIGIN) return true;
    if (isProduction && !origin.startsWith('https://')) return false;
    if (!this.domains || Date.now() - this.domains.at > 60_000) {
      const rows = await this.db.run({ platform: true }, (tx) => tx.schoolBranding.findMany({ where: { customDomain: { not: null } }, select: { customDomain: true } }));
      this.domains = { at: Date.now(), origins: new Set(rows.map((r) => originFor(r.customDomain!))) };
    }
    return this.domains.origins.has(origin);
  }
  domainsChanged() {
    this.domains = null;
  }
}
