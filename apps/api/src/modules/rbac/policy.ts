import { prisma, Prisma } from '../../common/prisma.js';
import { Forbidden, NotFound } from '../../common/errors.js';
import { SCOPE_ORDER, type Scope } from './permissions.js';

export interface Actor {
  id: string; email: string; fullName: string;
  roleId: string; roleName: string;
  departmentId: string; departmentType: string;
  teamId: string | null; isTeamLeader: boolean;
  permissions: Set<string>;
}

/** Effective permissions = role permissions, then per-user overrides (ALLOW adds, DENY removes; expired ignored). */
export async function loadActor(userId: string): Promise<Actor | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      role: { include: { permissions: { include: { permission: true } } } },
      department: true,
      overrides: { include: { permission: true } },
    },
  });
  if (!u || u.status !== 'ACTIVE') return null;
  const perms = new Set(u.role.permissions.map((rp) => rp.permission.key));
  const now = new Date();
  for (const o of u.overrides) {
    if (o.expiresAt && o.expiresAt < now) continue;
    if (o.effect === 'ALLOW') perms.add(o.permission.key); else perms.delete(o.permission.key);
  }
  return {
    id: u.id, email: u.email, fullName: u.fullName, roleId: u.roleId, roleName: u.role.name,
    departmentId: u.departmentId, departmentType: u.department.type, teamId: u.teamId,
    isTeamLeader: u.isTeamLeader, permissions: perms,
  };
}

export const can = (a: Actor, key: string) => a.permissions.has(key);
export function assertCan(a: Actor, key: string) { if (!can(a, key)) throw Forbidden(`Missing permission: ${key}`); }

/** Widest scope the actor holds for a resource action, e.g. scopeOf(a,'conversation.read'). */
export function scopeOf(a: Actor, base: string): Scope {
  let best: Scope = 'none';
  for (const s of SCOPE_ORDER) if (a.permissions.has(`${base}.${s}`)) best = s;
  return best;
}

type Resource = 'conversation' | 'customer' | 'lead' | 'file';
/**
 * Central data-scope filter. EVERY list/get query for these resources MUST be built with this
 * so team isolation cannot be bypassed by guessing ids.
 */
export function scopeWhere(a: Actor, resource: Resource): Record<string, any> {
  const scope = scopeOf(a, `${resource}.read`);
  const NONE = { OR: [] as any[] }; // matches nothing; never collides with an id filter
  if (scope === 'none') return NONE;
  if (scope === 'all') return {};
  if (scope === 'department') return { team: { departmentId: a.departmentId } };
  if (scope === 'team') return a.teamId ? { teamId: a.teamId } : NONE;
  // own
  switch (resource) {
    case 'conversation': return { assigneeId: a.id };
    case 'lead': return { ownerId: a.id };
    case 'customer': return { ownerId: a.id };
    case 'file': return { salesOwnerId: a.id };
  }
}
/** Operations staff additionally see files transferred to them. */
export function fileScopeWhere(a: Actor): Record<string, any> {
  const base = scopeWhere(a, 'file');
  if (can(a, 'file.read.ops')) {
    const ops = a.isTeamLeader || can(a, 'operations.lead') ? { status: { notIn: ['DRAFT', 'AWAITING_PAYMENT'] } } : { operationsAssigneeId: a.id };
    return { OR: [base, ops] };
  }
  return base;
}

export function canViewFullPhone(a: Actor, teamId: string | null | undefined): boolean {
  if (can(a, 'customer.phone.reveal.all')) return true;
  return can(a, 'customer.phone.reveal.team') && !!teamId && a.teamId === teamId;
}

/** Throw 404 (not 403) when an object is out of scope so existence is not leaked. */
export function mustFind<T>(row: T | null | undefined): T {
  if (!row) throw NotFound();
  return row;
}
export { Prisma, prisma };
