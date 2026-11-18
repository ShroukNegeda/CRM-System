import type { Request } from 'express';
import { prisma, type DB } from './prisma.js';

export interface AuditInput {
  actorId?: string | null; action: string; entityType?: string; entityId?: string;
  before?: unknown; after?: unknown; req?: Request | null;
}
/** Write an audit entry. Pass `db` (a tx) to make it atomic with the change. */
export async function audit(input: AuditInput, db: DB = prisma) {
  await db.auditLog.create({
    data: {
      actorId: input.actorId ?? null, action: input.action, entityType: input.entityType, entityId: input.entityId,
      before: (input.before ?? undefined) as any, after: (input.after ?? undefined) as any,
      ip: input.req?.ip, userAgent: input.req?.get('user-agent')?.slice(0, 250),
    },
  });
}
