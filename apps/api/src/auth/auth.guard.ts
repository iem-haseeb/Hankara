import { ForbiddenException, Injectable, UnauthorizedException, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ACCESS, type AccessRule } from '../common/access.js';
import type { AppRequest } from '../common/context.js';
import { BrandingService } from '../branding/branding.service.js';
import { SessionsService } from './sessions.service.js';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly sessions: SessionsService, private readonly branding: BrandingService) {}

  async canActivate(host: ExecutionContext): Promise<boolean> {
    const req = host.switchToHttp().getRequest<AppRequest>();

    // Browsers attach Origin to every cross-site write, so this blocks forged requests alongside SameSite cookies.
    const origin = req.get('origin');
    if (!SAFE.has(req.method) && origin && !(await this.branding.isAllowedOrigin(origin))) throw new ForbiddenException('Request blocked');

    const rule = this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS, [host.getHandler(), host.getClass()]);
    if (!rule) throw new ForbiddenException('No access rule is defined for this route');
    if (rule.kind === 'public') return true;

    const ctx = await this.sessions.resolve(req);
    if (!ctx) throw new UnauthorizedException('Please sign in');
    req.ctx = ctx;

    if (rule.kind === 'signed-in' && rule.allowPendingMfa) return true;
    if (ctx.mfa !== 'ok') throw new ForbiddenException({ message: 'Complete two-step sign-in first', code: 'MFA_REQUIRED' });
    if (rule.kind === 'signed-in') return true;
    if (rule.kind === 'platform') {
      if (!ctx.isPlatformAdmin) throw new ForbiddenException('You do not have access to this');
      return true;
    }
    if (!ctx.school) throw new ForbiddenException('Choose a school first');
    if (!rule.anyOf.some((p) => ctx.permissions.includes(p))) throw new ForbiddenException('You do not have access to this');
    return true;
  }
}
