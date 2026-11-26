import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../common/audit.js';
import { BadRequest, Conflict, NotFound } from '../../common/errors.js';
import { prisma } from '../../common/prisma.js';
import { created, noContent, ok } from '../../common/response.js';
import { actorOf, authenticate, h, requirePermission, validate } from '../../middleware/http.js';
import { ALL_KEYS, PERMISSIONS } from './permissions.js';
import { loadActor } from './policy.js';
import { disconnectRoleSockets, disconnectUserSockets } from '../../realtime/socket.js';

export const rbacRouter = Router();
rbacRouter.use(authenticate);

rbacRouter.get('/permissions', requirePermission('role.manage', 'permission.override'), h(async (_req, res) =>
  ok(res, ALL_KEYS.map((key) => ({ key, description: PERMISSIONS[key] })))));

const roleDto = (r: any) => ({ id: r.id, name: r.name, description: r.description, isSystem: r.isSystem, permissions: r.permissions.map((p: any) => p.permission.key).sort(), userCount: r._count?.users });
const roleInclude = { permissions: { include: { permission: true } }, _count: { select: { users: true } } } as const;

rbacRouter.get('/roles', requirePermission('role.manage', 'user.create.all', 'user.create.team'), h(async (_req, res) => {
  ok(res, (await prisma.role.findMany({ include: roleInclude, orderBy: { name: 'asc' } })).map(roleDto));
}));

export const rolePermissionKeys = z.array(z.string())
  .max(ALL_KEYS.length)
  .refine((a) => new Set(a).size === a.length, 'Duplicate permission key')
  .refine((a) => a.every((k) => ALL_KEYS.includes(k)), 'Unknown permission key');
async function setRolePermissions(tx: any, roleId: string, permKeys: string[]) {
  const perms = await tx.permission.findMany({ where: { key: { in: permKeys } } });
  await tx.rolePermission.deleteMany({ where: { roleId } });
  await tx.rolePermission.createMany({ data: perms.map((p: any) => ({ roleId, permissionId: p.id })) });
}
rbacRouter.post('/roles', requirePermission('role.manage'), validate({ body: z.object({ name: z.string().min(2), description: z.string().optional(), permissions: rolePermissionKeys.default([]), cloneFromRoleId: z.string().optional() }) }), h(async (req, res) => {
  const { name, description, cloneFromRoleId } = req.body; let permKeys: string[] = req.body.permissions;
  if (cloneFromRoleId) {
    const src = await prisma.role.findUnique({ where: { id: cloneFromRoleId }, include: roleInclude });
    if (!src) throw NotFound('Source role not found');
    permKeys = [...new Set([...permKeys, ...src.permissions.map((p) => p.permission.key)])];
  }
  if (await prisma.role.findUnique({ where: { name } })) throw Conflict('Role name already exists');
  const role = await prisma.$transaction(async (tx) => {
    const r = await tx.role.create({ data: { name, description } });
    await setRolePermissions(tx, r.id, permKeys);
    return tx.role.findUniqueOrThrow({ where: { id: r.id }, include: roleInclude });
  });
  await audit({ actorId: actorOf(req).id, action: 'role.create', entityType: 'Role', entityId: role.id, after: { name, permissions: permKeys }, req });
  created(res, roleDto(role));
}));
rbacRouter.put('/roles/:id', requirePermission('role.manage'), validate({ body: z.object({ name: z.string().min(2).optional(), description: z.string().optional(), permissions: rolePermissionKeys.optional() }) }), h(async (req, res) => {
  const roleId = String(req.params.id);
  const before = await prisma.role.findUnique({ where: { id: roleId }, include: roleInclude });
  if (!before) throw NotFound();
  if (before.name === 'Super Admin' && req.body.permissions && req.body.permissions.length !== ALL_KEYS.length) throw BadRequest('Super Admin must keep all permissions');
  const role = await prisma.$transaction(async (tx) => {
    if (req.body.name || req.body.description !== undefined) await tx.role.update({ where: { id: roleId }, data: { name: before.isSystem ? undefined : req.body.name, description: req.body.description } });
    if (req.body.permissions) await setRolePermissions(tx, roleId, req.body.permissions);
    return tx.role.findUniqueOrThrow({ where: { id: roleId }, include: roleInclude });
  });
  if (req.body.permissions !== undefined) await disconnectRoleSockets(roleId);
  await audit({ actorId: actorOf(req).id, action: 'role.update', entityType: 'Role', entityId: roleId, before: roleDto(before), after: roleDto(role), req });
  ok(res, roleDto(role));
}));
rbacRouter.delete('/roles/:id', requirePermission('role.manage'), h(async (req, res) => {
  const role = await prisma.role.findUnique({ where: { id: String(req.params.id) }, include: { _count: { select: { users: true } } } });
  if (!role) throw NotFound();
  if (role.isSystem) throw BadRequest('System roles cannot be deleted');
  if (role._count.users) throw Conflict('Role is assigned to users');
  await prisma.role.delete({ where: { id: role.id } });
  await audit({ actorId: actorOf(req).id, action: 'role.delete', entityType: 'Role', entityId: role.id, req });
  noContent(res);
}));

// ---- per-user exceptional permissions ----
rbacRouter.get('/users/:id/permissions', requirePermission('permission.override', 'role.manage'), h(async (req, res) => {
  const userId = String(req.params.id);
  const eff = await loadActor(userId);
  const overrides = await prisma.userPermissionOverride.findMany({ where: { userId }, include: { permission: true } });
  ok(res, { effective: eff ? [...eff.permissions].sort() : [], overrides: overrides.map((o) => ({ id: o.id, key: o.permission.key, effect: o.effect, expiresAt: o.expiresAt })) });
}));
rbacRouter.put('/users/:id/permissions/:key', requirePermission('permission.override'), validate({ body: z.object({ effect: z.enum(['ALLOW', 'DENY']), expiresAt: z.coerce.date().optional() }) }), h(async (req, res) => {
  const userId = String(req.params.id), key = String(req.params.key);
  const perm = await prisma.permission.findUnique({ where: { key } });
  if (!perm || !(await prisma.user.findUnique({ where: { id: userId } }))) throw NotFound();
  const row = await prisma.userPermissionOverride.upsert({
    where: { userId_permissionId: { userId, permissionId: perm.id } },
    update: { effect: req.body.effect, expiresAt: req.body.expiresAt ?? null, grantedById: actorOf(req).id },
    create: { userId, permissionId: perm.id, effect: req.body.effect, expiresAt: req.body.expiresAt, grantedById: actorOf(req).id },
  });
  disconnectUserSockets(userId);
  await audit({ actorId: actorOf(req).id, action: 'permission.override_set', entityType: 'User', entityId: userId, after: { key, ...req.body }, req });
  ok(res, row);
}));
rbacRouter.delete('/users/:id/permissions/:key', requirePermission('permission.override'), h(async (req, res) => {
  const perm = await prisma.permission.findUnique({ where: { key: String(req.params.key) } });
  if (!perm) throw NotFound();
  await prisma.userPermissionOverride.deleteMany({ where: { userId: String(req.params.id), permissionId: perm.id } });
  disconnectUserSockets(String(req.params.id));
  await audit({ actorId: actorOf(req).id, action: 'permission.override_removed', entityType: 'User', entityId: String(req.params.id), after: { key: perm.key }, req });
  noContent(res);
}));
