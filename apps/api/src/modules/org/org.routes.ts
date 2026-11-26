import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../common/audit.js';
import { randomToken, sha256 } from '../../common/crypto.js';
import { config } from '../../common/config.js';
import { bus } from '../../common/events.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../common/errors.js';
import { prisma } from '../../common/prisma.js';
import { created, noContent, ok } from '../../common/response.js';
import { sendMail } from '../../common/mailer.js';
import { actorOf, authenticate, h, q, requirePermission, validate } from '../../middleware/http.js';
import { pageQuery, paginateArgs, pageResult } from '../../middleware/pagination.js';
import { can, scopeOf, type Actor } from '../rbac/policy.js';
import { killUserSessions } from '../auth/auth.routes.js';
import { setPresence } from '../presence/presence.service.js';
import { disconnectUserSockets } from '../../realtime/socket.js';

export const orgRouter = Router();
orgRouter.use(authenticate);
const id = z.object({ id: z.string().min(1) });

const userSelect = {
  id: true, email: true, fullName: true, phone: true, status: true, presence: true, lastSeenAt: true, isTeamLeader: true,
  departmentId: true, teamId: true, roleId: true, createdAt: true,
  role: { select: { id: true, name: true } }, department: { select: { id: true, name: true, type: true } }, team: { select: { id: true, name: true } },
} as const;

// ============ Departments ============
orgRouter.get('/departments', h(async (_req, res) => ok(res, await prisma.department.findMany({ orderBy: { name: 'asc' } }))));
orgRouter.post('/departments', requirePermission('department.manage'), validate({ body: z.object({ type: z.enum(['MANAGEMENT', 'SALES', 'TREASURY_ACCOUNTING', 'OPERATIONS', 'TRANSLATION', 'ADS']), name: z.string().min(2) }) }), h(async (req, res) => {
  const d = await prisma.department.create({ data: req.body });
  await audit({ actorId: actorOf(req).id, action: 'department.create', entityType: 'Department', entityId: d.id, after: d, req });
  created(res, d);
}));
orgRouter.patch('/departments/:id', requirePermission('department.manage'), validate({ params: id, body: z.object({ name: z.string().min(2).optional(), isActive: z.boolean().optional() }) }), h(async (req, res) => {
  const before = await prisma.department.findUnique({ where: { id: String(req.params.id) } });
  if (!before) throw NotFound();
  const d = await prisma.department.update({ where: { id: before.id }, data: req.body });
  await audit({ actorId: actorOf(req).id, action: 'department.update', entityType: 'Department', entityId: d.id, before, after: d, req });
  ok(res, d);
}));

// ============ Teams ============
function teamScopeWhere(a: Actor) {
  if (can(a, 'team.read.all')) return {};
  if (can(a, 'team.read.team') && a.teamId) return { id: a.teamId };
  return { id: '__none__' };
}
const teamInclude = { department: { select: { id: true, name: true, type: true } }, leader: { select: { id: true, fullName: true } }, _count: { select: { members: true, channelAccounts: true } } } as const;

orgRouter.get('/teams', h(async (req, res) => {
  const a = actorOf(req);
  const extra = req.query.departmentId ? { departmentId: String(req.query.departmentId) } : {};
  ok(res, await prisma.team.findMany({ where: { ...teamScopeWhere(a), ...extra }, include: teamInclude, orderBy: { name: 'asc' } }));
}));
orgRouter.get('/teams/:id', validate({ params: id }), h(async (req, res) => {
  const a = actorOf(req);
  const t = await prisma.team.findFirst({ where: { AND: [{ id: String(req.params.id) }, teamScopeWhere(a)] }, include: { ...teamInclude, members: { select: userSelect, orderBy: { fullName: 'asc' } } } });
  if (!t) throw NotFound();
  ok(res, t);
}));
orgRouter.post('/teams', requirePermission('team.create.all', 'team.create.department'), validate({ body: z.object({ name: z.string().min(2), departmentId: z.string().optional(), strategy: z.enum(['MANUAL', 'ROUND_ROBIN', 'LEAST_LOADED']).optional(), maxOpenChats: z.number().int().min(1).max(500).optional() }) }), h(async (req, res) => {
  const a = actorOf(req);
  const departmentId = req.body.departmentId ?? a.departmentId;
  // A team leader may create teams ONLY inside his own department.
  if (!can(a, 'team.create.all') && departmentId !== a.departmentId) throw Forbidden('You can only create teams inside your own department');
  const t = await prisma.team.create({ data: { name: req.body.name, departmentId, strategy: req.body.strategy, maxOpenChats: req.body.maxOpenChats }, include: teamInclude });
  await audit({ actorId: a.id, action: 'team.create', entityType: 'Team', entityId: t.id, after: t, req });
  created(res, t);
}));
orgRouter.patch('/teams/:id', validate({ params: id, body: z.object({ name: z.string().min(2).optional(), isActive: z.boolean().optional(), strategy: z.enum(['MANUAL', 'ROUND_ROBIN', 'LEAST_LOADED']).optional(), maxOpenChats: z.number().int().min(1).max(500).optional() }) }), h(async (req, res) => {
  const a = actorOf(req); const teamId = String(req.params.id);
  if (!(can(a, 'team.update.all') || (can(a, 'team.update.team') && a.teamId === teamId))) throw teamId === a.teamId ? Forbidden() : NotFound();
  const before = await prisma.team.findUnique({ where: { id: teamId } });
  if (!before) throw NotFound();
  const t = await prisma.team.update({ where: { id: teamId }, data: req.body, include: teamInclude });
  await audit({ actorId: a.id, action: 'team.update', entityType: 'Team', entityId: teamId, before, after: t, req });
  ok(res, t);
}));
orgRouter.delete('/teams/:id', requirePermission('team.delete.all'), validate({ params: id }), h(async (req, res) => {
  const teamId = String(req.params.id);
  const [m, c, ch] = await Promise.all([prisma.user.count({ where: { teamId } }), prisma.conversation.count({ where: { teamId } }), prisma.channelAccount.count({ where: { teamId } })]);
  if (m || c || ch) throw Conflict('Team has members, channels or history. Deactivate it instead.', { members: m, conversations: c, channels: ch });
  await prisma.team.delete({ where: { id: teamId } });
  await audit({ actorId: actorOf(req).id, action: 'team.delete', entityType: 'Team', entityId: teamId, req });
  noContent(res);
}));
orgRouter.post('/teams/:id/leader', requirePermission('team.leader.assign'), validate({ params: id, body: z.object({ userId: z.string().nullable() }) }), h(async (req, res) => {
  const teamId = String(req.params.id);
  const team = await prisma.team.findUnique({ where: { id: teamId } });
  if (!team) throw NotFound();
  const result = await prisma.$transaction(async (tx) => {
    if (team.leaderId) await tx.user.update({ where: { id: team.leaderId }, data: { isTeamLeader: false } });
    if (req.body.userId) {
      const u = await tx.user.findUnique({ where: { id: req.body.userId } });
      if (!u || u.status === 'DISABLED') throw BadRequest('User not available');
      if (u.departmentId !== team.departmentId) throw BadRequest('Leader must belong to the team department');
      if (u.teamId !== teamId) {
        await tx.teamMembershipHistory.create({ data: { userId: u.id, fromTeamId: u.teamId, toTeamId: teamId, movedById: actorOf(req).id } });
        await tx.user.update({ where: { id: u.id }, data: { teamId } });
      }
      await tx.user.update({ where: { id: u.id }, data: { isTeamLeader: true } });
    }
    return tx.team.update({ where: { id: teamId }, data: { leaderId: req.body.userId }, include: teamInclude });
  });
  if (team.leaderId) disconnectUserSockets(team.leaderId);
  if (req.body.userId) disconnectUserSockets(req.body.userId);
  await audit({ actorId: actorOf(req).id, action: 'team.leader_set', entityType: 'Team', entityId: teamId, before: { leaderId: team.leaderId }, after: { leaderId: req.body.userId }, req });
  ok(res, result);
}));

// ============ Users ============
function userScopeWhere(a: Actor) {
  if (can(a, 'user.read.all')) return {};
  if (can(a, 'user.read.team') && a.teamId) return { teamId: a.teamId };
  return { id: '__none__' };
}
function assertCanManageUser(a: Actor, target: { teamId: string | null; id: string }, kind: 'update' | 'disable' | 'move') {
  if (can(a, `user.${kind}.all`)) return;
  if (can(a, `user.${kind}.team`) && a.teamId && target.teamId === a.teamId) return;
  throw target.teamId === a.teamId ? Forbidden() : NotFound(); // out-of-scope users look non-existent
}
/** An actor may only hand out roles whose permissions they already hold, and never administrative roles unless they can create users globally. */
async function assertCanAssignRole(a: Actor, roleId: string) {
  const role = await prisma.role.findUnique({ where: { id: roleId }, include: { permissions: { include: { permission: true } } } });
  if (!role) throw BadRequest('Unknown role');
  if (can(a, 'user.create.all')) return role;
  const keys = role.permissions.map((p) => p.permission.key);
  if (keys.some((k) => !a.permissions.has(k))) throw Forbidden('You cannot assign a role with permissions you do not hold');
  if (keys.some((k) => k.startsWith('user.create') || k === 'role.manage' || k === 'permission.override')) throw Forbidden('You cannot assign an administrative role');
  return role;
}

orgRouter.get('/users', validate({ query: pageQuery.extend({ departmentId: z.string().optional(), teamId: z.string().optional(), roleId: z.string().optional(), status: z.enum(['INVITED', 'ACTIVE', 'DISABLED']).optional(), search: z.string().optional() }) }), h(async (req, res) => {
  const a = actorOf(req); const f = q(req);
  const rows = await prisma.user.findMany({
    where: {
      ...userScopeWhere(a), ...(f.departmentId ? { departmentId: f.departmentId } : {}), ...(f.teamId ? { teamId: f.teamId } : {}),
      ...(f.roleId ? { roleId: f.roleId } : {}), ...(f.status ? { status: f.status } : {}),
      ...(f.search ? { OR: [{ fullName: { contains: f.search, mode: 'insensitive' } }, { email: { contains: f.search, mode: 'insensitive' } }] } : {}),
    },
    select: userSelect, orderBy: { fullName: 'asc' }, ...paginateArgs(f.cursor, f.limit),
  });
  const { items, nextCursor } = pageResult(rows, f.limit);
  ok(res, items, { nextCursor });
}));
orgRouter.get('/users/:id', validate({ params: id }), h(async (req, res) => {
  const u = await prisma.user.findFirst({ where: { AND: [{ id: String(req.params.id) }, userScopeWhere(actorOf(req))] }, select: userSelect });
  if (!u) throw NotFound();
  ok(res, u);
}));

async function inviteUser(a: Actor, input: { email: string; fullName: string; roleId: string; departmentId: string; teamId?: string | null; phone?: string }, req: any) {
  const email = input.email.toLowerCase();
  if (await prisma.user.findUnique({ where: { email } })) throw Conflict('A user with this email already exists');
  const token = randomToken(32);
  const user = await prisma.$transaction(async (tx) => {
    const u = await tx.user.create({ data: { email, fullName: input.fullName, phone: input.phone, roleId: input.roleId, departmentId: input.departmentId, teamId: input.teamId ?? null, status: 'INVITED' }, select: userSelect });
    await tx.userInvitation.create({ data: { email, fullName: input.fullName, roleId: input.roleId, departmentId: input.departmentId, teamId: input.teamId ?? null, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 72 * 3600 * 1000), invitedById: a.id } });
    if (input.teamId) await tx.teamMembershipHistory.create({ data: { userId: u.id, fromTeamId: null, toTeamId: input.teamId, movedById: a.id } });
    return u;
  });
  const link = `${config.WEB_URL}/accept-invite?token=${token}`;
  await sendMail({ to: email, subject: `${config.APP_NAME} — دعوة للانضمام / Invitation`, text: `مرحبًا ${input.fullName}،\nتمت دعوتك للانضمام إلى ${config.APP_NAME}. فعّل حسابك (الرابط صالح 72 ساعة):\n${link}\n\n———\nHello ${input.fullName},\nYou have been invited to ${config.APP_NAME}. Activate your account (valid 72h):\n${link}` });
  await audit({ actorId: a.id, action: 'user.invite', entityType: 'User', entityId: user.id, after: { email, roleId: input.roleId, teamId: input.teamId }, req });
  return { user, ...(config.isProd ? {} : { inviteLink: link }) };
}
orgRouter.post('/users', requirePermission('user.create.all', 'user.create.team'), validate({ body: z.object({ email: z.string().email(), fullName: z.string().min(2), phone: z.string().optional(), roleId: z.string(), departmentId: z.string().optional(), teamId: z.string().nullable().optional() }) }), h(async (req, res) => {
  const a = actorOf(req); const b = req.body;
  await assertCanAssignRole(a, b.roleId);
  let departmentId = b.departmentId ?? a.departmentId; let teamId = b.teamId ?? null;
  if (!can(a, 'user.create.all')) {
    // Team leader: accounts only for his own team.
    if (!a.teamId) throw Forbidden();
    teamId = a.teamId; departmentId = a.departmentId;
    if (b.teamId && b.teamId !== a.teamId) throw Forbidden('You can only create accounts for your own team');
  } else if (teamId) {
    const t = await prisma.team.findUnique({ where: { id: teamId } });
    if (!t || t.departmentId !== departmentId) throw BadRequest('Team does not belong to the department');
  }
  created(res, await inviteUser(a, { ...b, departmentId, teamId }, req));
}));
orgRouter.get('/invitations', requirePermission('user.read.all', 'user.read.team'), h(async (req, res) => {
  const a = actorOf(req);
  ok(res, await prisma.userInvitation.findMany({ where: { acceptedAt: null, revokedAt: null, ...(can(a, 'user.read.all') ? {} : { teamId: a.teamId }) }, orderBy: { createdAt: 'desc' }, select: { id: true, email: true, fullName: true, roleId: true, teamId: true, expiresAt: true, createdAt: true } }));
}));
orgRouter.post('/invitations/:id/resend', requirePermission('user.create.all', 'user.create.team'), validate({ params: id }), h(async (req, res) => {
  const a = actorOf(req);
  const inv = await prisma.userInvitation.findFirst({ where: { id: String(req.params.id), acceptedAt: null, revokedAt: null, ...(can(a, 'user.create.all') ? {} : { teamId: a.teamId }) } });
  if (!inv) throw NotFound();
  const token = randomToken(32);
  await prisma.userInvitation.update({ where: { id: inv.id }, data: { tokenHash: sha256(token), expiresAt: new Date(Date.now() + 72 * 3600 * 1000) } });
  const link = `${config.WEB_URL}/accept-invite?token=${token}`;
  await sendMail({ to: inv.email, subject: `${config.APP_NAME} — دعوة / Invitation`, text: `رابط تفعيل حسابك (صالح 72 ساعة):\n${link}\n\n———\nActivate your account (valid 72h):\n${link}` });
  ok(res, config.isProd ? {} : { inviteLink: link });
}));
orgRouter.delete('/invitations/:id', requirePermission('user.create.all', 'user.create.team'), validate({ params: id }), h(async (req, res) => {
  const a = actorOf(req);
  const inv = await prisma.userInvitation.findFirst({ where: { id: String(req.params.id), acceptedAt: null, ...(can(a, 'user.create.all') ? {} : { teamId: a.teamId }) } });
  if (!inv) throw NotFound();
  await prisma.userInvitation.update({ where: { id: inv.id }, data: { revokedAt: new Date() } });
  noContent(res);
}));

orgRouter.patch('/users/:id', validate({ params: id, body: z.object({ fullName: z.string().min(2).optional(), phone: z.string().nullable().optional(), roleId: z.string().optional(), departmentId: z.string().optional() }) }), h(async (req, res) => {
  const a = actorOf(req);
  const target = await prisma.user.findUnique({ where: { id: String(req.params.id) } });
  if (!target) throw NotFound();
  assertCanManageUser(a, target, 'update');
  if ((req.body.roleId || req.body.departmentId) && !can(a, 'user.update.all')) throw Forbidden('Only administrators can change role or department');
  if (req.body.roleId) await assertCanAssignRole(a, req.body.roleId);
  const u = await prisma.user.update({ where: { id: target.id }, data: req.body, select: userSelect });
  if (req.body.roleId !== undefined || req.body.departmentId !== undefined) disconnectUserSockets(target.id);
  await audit({ actorId: a.id, action: 'user.update', entityType: 'User', entityId: target.id, before: { roleId: target.roleId, departmentId: target.departmentId }, after: req.body, req });
  ok(res, u);
}));

/** What would still belong to a departing sales agent (used by the disable flow & reassignment wizard). */
export async function pendingWork(userId: string) {
  const [conversations, customers, files, leads, tasks] = await Promise.all([
    prisma.conversation.count({ where: { assigneeId: userId, status: { not: 'CLOSED' } } }),
    prisma.customer.count({ where: { ownerId: userId } }),
    prisma.customerFile.count({ where: { salesOwnerId: userId, status: { notIn: ['CLOSED'] } } }),
    prisma.lead.count({ where: { ownerId: userId, status: { notIn: ['CONVERTED', 'LOST'] } } }),
    prisma.followUpTask.count({ where: { assigneeId: userId, status: 'OPEN' } }),
  ]);
  return { conversations, customers, files, leads, tasks, total: conversations + customers + files + leads + tasks };
}

orgRouter.post('/users/:id/disable', validate({ params: id }), h(async (req, res) => {
  const a = actorOf(req);
  const target = await prisma.user.findUnique({ where: { id: String(req.params.id) }, include: { role: true } });
  if (!target) throw NotFound();
  assertCanManageUser(a, target, 'disable');
  if (target.id === a.id) throw BadRequest('You cannot disable your own account');
  if (target.role.name === 'Super Admin') {
    const others = await prisma.user.count({ where: { id: { not: target.id }, status: 'ACTIVE', role: { name: 'Super Admin' } } });
    if (others === 0) throw BadRequest('Cannot disable the last Super Admin');
  }
  if (!can(a, 'user.disable.all') && target.isTeamLeader) throw Forbidden('Team leaders cannot disable another leader');
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: target.id }, data: { status: 'DISABLED', disabledAt: new Date(), disabledById: a.id } });
    await tx.team.updateMany({ where: { leaderId: target.id }, data: { leaderId: null } });
    await tx.user.update({ where: { id: target.id }, data: { isTeamLeader: false } });
    await audit({ actorId: a.id, action: 'user.disable', entityType: 'User', entityId: target.id, req }, tx);
  });
  await killUserSessions(target.id);
  await setPresence(target.id, 'OFFLINE');
  bus.emit('user.disabled', { userId: target.id, byUserId: a.id });
  ok(res, { userId: target.id, pendingReassignment: await pendingWork(target.id) });
}));
orgRouter.post('/users/:id/enable', validate({ params: id }), h(async (req, res) => {
  const a = actorOf(req);
  const target = await prisma.user.findUnique({ where: { id: String(req.params.id) } });
  if (!target) throw NotFound();
  assertCanManageUser(a, target, 'disable');
  await prisma.user.update({ where: { id: target.id }, data: { status: target.passwordHash ? 'ACTIVE' : 'INVITED', disabledAt: null, disabledById: null } });
  await audit({ actorId: a.id, action: 'user.enable', entityType: 'User', entityId: target.id, req });
  noContent(res);
}));

// Move / add / remove team membership
orgRouter.post('/users/:id/move', validate({ params: id, body: z.object({ teamId: z.string().nullable() }) }), h(async (req, res) => {
  const a = actorOf(req);
  const target = await prisma.user.findUnique({ where: { id: String(req.params.id) } });
  if (!target) throw NotFound();
  const dest: string | null = req.body.teamId;
  if (!can(a, 'user.move.all')) {
    // Team leader: may pull an unassigned user of his department into HIS team, or release a member of his team. Never move between other teams.
    if (!can(a, 'user.move.team') || !a.teamId) throw Forbidden();
    const adding = dest === a.teamId && (target.teamId === null) && target.departmentId === a.departmentId;
    const removing = dest === null && target.teamId === a.teamId;
    if (!adding && !removing) throw target.teamId === a.teamId || target.teamId === null ? Forbidden('Leaders can only add to or remove from their own team') : NotFound();
  }
  if (dest) {
    const t = await prisma.team.findUnique({ where: { id: dest } });
    if (!t || !t.isActive) throw BadRequest('Team not available');
    if (t.departmentId !== target.departmentId) throw BadRequest('User and team must belong to the same department');
  }
  const u = await prisma.$transaction(async (tx) => {
    if (target.teamId) await tx.team.updateMany({ where: { id: target.teamId, leaderId: target.id }, data: { leaderId: null } });
    await tx.teamMembershipHistory.create({ data: { userId: target.id, fromTeamId: target.teamId, toTeamId: dest, movedById: a.id } });
    return tx.user.update({ where: { id: target.id }, data: { teamId: dest, isTeamLeader: false }, select: userSelect });
  });
  disconnectUserSockets(target.id);
  await audit({ actorId: a.id, action: 'user.move', entityType: 'User', entityId: target.id, before: { teamId: target.teamId }, after: { teamId: dest }, req });
  ok(res, u);
}));
orgRouter.post('/teams/:id/members', validate({ params: id, body: z.object({ userId: z.string() }) }), (req, _res, next) => { (req.params as any).__tid = req.params.id; next(); }, h(async (req, res) => {
  // convenience alias: add member to team == move user into team (same rules)
  const a = actorOf(req);
  const target = await prisma.user.findUnique({ where: { id: req.body.userId } });
  const team = await prisma.team.findUnique({ where: { id: String(req.params.id) } });
  if (!target || !team) throw NotFound();
  const allowedAll = can(a, 'user.move.all');
  const leaderOk = can(a, 'user.move.team') && a.teamId === team.id && target.teamId === null && target.departmentId === a.departmentId;
  if (!allowedAll && !leaderOk) throw a.teamId === team.id ? Forbidden('Leaders can only add unassigned users to their own team') : NotFound();
  if (team.departmentId !== target.departmentId) throw BadRequest('User and team must belong to the same department');
  const u = await prisma.$transaction(async (tx) => {
    await tx.teamMembershipHistory.create({ data: { userId: target.id, fromTeamId: target.teamId, toTeamId: team.id, movedById: a.id } });
    return tx.user.update({ where: { id: target.id }, data: { teamId: team.id }, select: userSelect });
  });
  disconnectUserSockets(target.id);
  await audit({ actorId: a.id, action: 'team.member_add', entityType: 'Team', entityId: team.id, after: { userId: target.id }, req });
  ok(res, u);
}));
