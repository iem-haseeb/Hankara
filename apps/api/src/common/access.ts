import { SetMetadata } from '@nestjs/common';
import type { Permission } from '@hankra/shared';

export type AccessRule =
  | { kind: 'public' }
  | { kind: 'signed-in'; allowPendingMfa: boolean }
  | { kind: 'permission'; anyOf: Permission[] }
  | { kind: 'platform' };

export const ACCESS = 'access';
const access = (rule: AccessRule) => SetMetadata(ACCESS, rule);

/** Every route must carry one of these. The guard refuses routes that carry none. */
export const Public = () => access({ kind: 'public' });
export const SignedIn = (o: { allowPendingMfa?: boolean } = {}) =>
  access({ kind: 'signed-in', allowPendingMfa: o.allowPendingMfa ?? false });
export const Can = (...anyOf: Permission[]) => access({ kind: 'permission', anyOf });
export const PlatformOnly = () => access({ kind: 'platform' });
