import type { Db, Tx } from '../db/db.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export type AuditEntry = {
  schoolId?: string | null;
  actor?: { userId: string; fullName: string; ip?: string | null } | null;
  action: string;
  entity?: string;
  entityId?: string;
  detail?: Prisma.InputJsonValue;
};

/** Writes in the caller's transaction, so a change and its log entry succeed or fail together. */
export async function audit(tx: Tx, e: AuditEntry) {
  // createMany, because it does not read the row back: entries without a school are not readable by the API.
  await tx.auditLog.createMany({
    data: [{
      schoolId: e.schoolId ?? null, actorId: e.actor?.userId, actorName: e.actor?.fullName, ip: e.actor?.ip,
      action: e.action, entity: e.entity, entityId: e.entityId, detail: e.detail,
    }],
  });
}

export const auditAlone = (db: Db, e: AuditEntry) => db.run({ schoolId: e.schoolId ?? undefined }, (tx) => audit(tx, e));

/** Only the fields that changed, as { field: [before, after] }. */
export function diff<T extends object>(before: { [K in keyof T]: unknown }, after: Partial<T>): Prisma.InputJsonObject {
  const out: Record<string, Prisma.InputJsonValue> = {};
  for (const k of Object.keys(after) as (keyof T & string)[]) {
    const a = JSON.stringify(before[k] ?? null);
    const b = JSON.stringify(after[k] ?? null);
    if (a !== b) out[k] = [JSON.parse(a), JSON.parse(b)];
  }
  return out;
}

