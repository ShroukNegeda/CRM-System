import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../common/audit.js';
import { bus } from '../../common/events.js';
import { BadRequest, Forbidden, NotFound, Unprocessable } from '../../common/errors.js';
import { prisma, withTransaction, type Tx } from '../../common/prisma.js';
import { ok } from '../../common/response.js';
import { actorOf, authenticate, h, requirePermission, validate } from '../../middleware/http.js';
import { can, loadActor, type Actor } from '../rbac/policy.js';
import { notify } from '../notifications/notifications.js';
import { pendingWork } from '../org/org.routes.js';

/**
 * CUSTOMER REASSIGNMENT — when a sales agent leaves or is disabled.
 *  Super Admin  : any customer → any team/employee
 *  Team Leader  : only his own team's customers → members of his own team
 *  Sales Agent  : not allowed
 * MOVES   : conversations, customers & their files, leads, open tasks, current owner/status
 * KEEPS   : message history, past actors, assignment history rows, payments & contracts, audit trail
 */
export const reassignmentRouter = Router();
reassignmentRouter.use(authenticate, requirePermission('file.reassign.team', 'file.reassign.all'));

const body = z.object({
  fromUserId: z.string(),
  mode: z.enum(['ALL', 'BULK']),
  strategy: z.enum(['MANUAL', 'EQUAL']).default('EQUAL'),
  targetUserIds: z.array(z.string()).min(1).max(50),
  /** BULK + MANUAL: bundleKey → target user */
  assignments: z.record(z.string(), z.string()).optional(),
}).superRefine((v, ctx) => {
  if (v.mode === 'ALL' && v.targetUserIds.length !== 1) ctx.addIssue({ code: 'custom', message: 'Reassign All needs exactly one target employee' });
  if (v.mode === 'BULK' && v.strategy === 'MANUAL' && !v.assignments) ctx.addIssue({ code: 'custom', message: 'Manual bulk reassignment needs "assignments"' });
});
type Body = z.infer<typeof body>;

interface Bundle { key: string; label: string; conversationIds: string[]; customerIds: string[]; fileIds: string[]; leadIds: string[]; taskIds: string[] }

async function authorise(a: Actor, input: Body) {
  const from = await prisma.user.findUnique({ where: { id: input.fromUserId } });
  if (!from) throw NotFound('Employee not found');
  const targets = await prisma.user.findMany({ where: { id: { in: input.targetUserIds } } });
  if (targets.length !== new Set(input.targetUserIds).size) throw BadRequest('Unknown target employee');
  const all = can(a, 'file.reassign.all');
  if (!all) {
    // Team leader: source and every target must be inside his own team.
    if (!a.teamId || from.teamId !== a.teamId) throw NotFound('Employee not found');
    if (targets.some((t) => t.teamId !== a.teamId)) throw Forbidden('Team leaders can only reassign to members of their own team');
  }
  for (const t of targets) {
    if (t.id === from.id) throw BadRequest('Target cannot be the same employee');
    if (t.status !== 'ACTIVE') throw BadRequest(`${t.fullName} is not an active employee`);
    const ta = await loadActor(t.id);
    if (!ta || ta.departmentType !== 'SALES' || !ta.permissions.has('conversation.read.own')) throw BadRequest(`${t.fullName} cannot handle sales conversations`);
  }
  return { from, targets };
}

async function buildBundles(db: Tx | typeof prisma, fromUserId: string): Promise<Bundle[]> {
  const [convs, customers, files, leads, tasks] = await Promise.all([
    db.conversation.findMany({ where: { assigneeId: fromUserId }, select: { id: true, customerId: true, contactName: true, leadId: true } }),
    db.customer.findMany({ where: { ownerId: fromUserId }, select: { id: true, fullName: true } }),
    db.customerFile.findMany({ where: { salesOwnerId: fromUserId, status: { not: 'CLOSED' } }, select: { id: true, customerId: true, conversationId: true } }),
    db.lead.findMany({ where: { ownerId: fromUserId, status: { notIn: ['CONVERTED', 'LOST'] } }, select: { id: true, conversationId: true } }),
    db.followUpTask.findMany({ where: { assigneeId: fromUserId, status: 'OPEN' }, select: { id: true, fileId: true, conversationId: true } }),
  ]);
  const bundles = new Map<string, Bundle>();
  const get = (key: string, label: string) => { if (!bundles.has(key)) bundles.set(key, { key, label, conversationIds: [], customerIds: [], fileIds: [], leadIds: [], taskIds: [] }); return bundles.get(key)!; };
  const names = new Map(customers.map((c) => [c.id, c.fullName]));
  const convKey = new Map<string, string>(); const fileKey = new Map<string, string>();
  for (const c of convs) {
    const key = c.customerId ? `c:${c.customerId}` : `v:${c.id}`;
    convKey.set(c.id, key); get(key, (c.customerId && names.get(c.customerId)) || c.contactName || 'Customer').conversationIds.push(c.id);
  }
  for (const c of customers) get(`c:${c.id}`, c.fullName).customerIds.push(c.id);
  for (const f of files) {
    const key = `c:${f.customerId}`; fileKey.set(f.id, key); get(key, names.get(f.customerId) ?? 'Customer').fileIds.push(f.id);
  }
  for (const l of leads) { const key = convKey.get(l.conversationId); if (key) bundles.get(key)!.leadIds.push(l.id); else get(`l:${l.id}`, 'Lead').leadIds.push(l.id); }
  const loose: string[] = [];
  for (const t of tasks) {
    const key = (t.fileId && fileKey.get(t.fileId)) || (t.conversationId && convKey.get(t.conversationId));
    if (key) bundles.get(key)!.taskIds.push(t.id); else loose.push(t.id);
  }
  const list = [...bundles.values()];
  return Object.assign(list, { loose }) as Bundle[];
}
const looseOf = (b: Bundle[]) => ((b as any).loose ?? []) as string[];

async function load(db: Tx | typeof prisma, targets: { id: string }[]) {
  const m = new Map<string, number>();
  for (const t of targets) m.set(t.id, (await db.conversation.count({ where: { assigneeId: t.id, status: { not: 'CLOSED' } } })) + (await db.customerFile.count({ where: { salesOwnerId: t.id, status: { not: 'CLOSED' } } })));
  return m;
}
async function plan(db: Tx | typeof prisma, input: Body, targets: { id: string }[]) {
  const bundles = await buildBundles(db, input.fromUserId);
  const map = new Map<string, string>(); // bundleKey → target
  const missing: string[] = [];
  if (input.mode === 'ALL') bundles.forEach((b) => map.set(b.key, input.targetUserIds[0]));
  else if (input.strategy === 'EQUAL') {
    const counts = await load(db, targets);
    for (const b of bundles) { // give each bundle to the currently least-loaded target → equal split
      const pick = [...counts.entries()].sort((x, y) => x[1] - y[1])[0][0];
      map.set(b.key, pick); counts.set(pick, counts.get(pick)! + Math.max(1, b.conversationIds.length + b.fileIds.length));
    }
  } else {
    for (const b of bundles) {
      const to = input.assignments?.[b.key];
      if (!to) missing.push(b.key); else if (!input.targetUserIds.includes(to)) throw BadRequest(`Assignment for ${b.key} points to a user outside the selected targets`); else map.set(b.key, to);
    }
  }
  return { bundles, map, missing };
}

reassignmentRouter.get('/pending/:userId', h(async (req, res) => {
  const a = actorOf(req);
  const u = await prisma.user.findUnique({ where: { id: String(req.params.userId) } });
  if (!u || (!can(a, 'file.reassign.all') && u.teamId !== a.teamId)) throw NotFound();
  const bundles = await buildBundles(prisma, u.id);
  ok(res, { counts: await pendingWork(u.id), bundles: bundles.map((b) => ({ key: b.key, label: b.label, conversations: b.conversationIds.length, files: b.fileIds.length, customers: b.customerIds.length, leads: b.leadIds.length, tasks: b.taskIds.length })) });
}));

reassignmentRouter.post('/preview', validate({ body }), h(async (req, res) => {
  const a = actorOf(req); const input: Body = req.body;
  const { targets } = await authorise(a, input);
  const { bundles, map, missing } = await plan(prisma, input, targets);
  const per = targets.map((t) => {
    const mine = bundles.filter((b) => map.get(b.key) === t.id);
    return { userId: t.id, fullName: t.fullName, bundles: mine.length, conversations: mine.reduce((s, b) => s + b.conversationIds.length, 0), files: mine.reduce((s, b) => s + b.fileIds.length, 0), customers: mine.reduce((s, b) => s + b.customerIds.length, 0), tasks: mine.reduce((s, b) => s + b.taskIds.length, 0) };
  });
  ok(res, { totalBundles: bundles.length, distribution: per, unmappedBundles: missing, looseTasks: looseOf(bundles).length });
}));

reassignmentRouter.post('/execute', validate({ body }), h(async (req, res) => {
  const a = actorOf(req); const input: Body = req.body;
  const { from, targets } = await authorise(a, input);
  const tmap = new Map(targets.map((t) => [t.id, t]));
  const result = await withTransaction(async (tx) => {
    const { bundles, map, missing } = await plan(tx, input, targets);
    if (missing.length) throw Unprocessable('UNASSIGNED_BUNDLES', 'Every customer must be given to an employee in manual mode', { missing });
    if (!bundles.length) return { moved: false as const };
    const batch = await tx.reassignmentBatch.create({ data: { mode: input.mode, strategy: input.mode === 'ALL' ? 'MANUAL' : input.strategy, fromUserId: from.id, performedById: a.id, targetUserIds: input.targetUserIds } });
    const totals = { conversations: 0, files: 0, customers: 0, tasks: 0, leads: 0 };
    const perTarget = new Map<string, number>();
    const moved: Array<{ id: string; teamId: string; to: string }> = [];
    for (const b of bundles) {
      const toId = map.get(b.key)!; const to = tmap.get(toId)!;
      const crossTeam = to.teamId !== from.teamId;
      if (crossTeam && !can(a, 'file.reassign.all')) throw Forbidden('Cross-team moves need Super Admin');
      for (const cid of b.conversationIds) {
        const conv = await tx.conversation.findUniqueOrThrow({ where: { id: cid } });
        await tx.conversation.update({ where: { id: cid }, data: { assigneeId: toId, ...(crossTeam && to.teamId ? { teamId: to.teamId } : {}) } });
        await tx.conversationAssignmentHistory.create({ data: { conversationId: cid, fromUserId: conv.assigneeId, toUserId: toId, byUserId: a.id, reason: 'reassignment', batchId: batch.id } });
        moved.push({ id: cid, teamId: to.teamId ?? conv.teamId, to: toId }); totals.conversations++;
      }
      for (const cid of b.customerIds) { await tx.customer.update({ where: { id: cid }, data: { ownerId: toId, ...(crossTeam && to.teamId ? { teamId: to.teamId } : {}) } }); totals.customers++; }
      for (const fid of b.fileIds) {
        await tx.customerFile.update({ where: { id: fid }, data: { salesOwnerId: toId, ...(crossTeam && to.teamId ? { teamId: to.teamId } : {}) } });
        await tx.fileAssignmentHistory.create({ data: { fileId: fid, role: 'SALES', fromUserId: from.id, toUserId: toId, byUserId: a.id, reason: 'reassignment', batchId: batch.id } });
        await tx.fileLifecycleEvent.create({ data: { fileId: fid, type: 'file.reassigned', actorId: a.id, fromValue: from.id, toValue: toId, meta: { batchId: batch.id } } });
        totals.files++;
      }
      for (const lid of b.leadIds) { await tx.lead.update({ where: { id: lid }, data: { ownerId: toId, ...(crossTeam && to.teamId ? { teamId: to.teamId } : {}) } }); totals.leads++; }
      for (const tid of b.taskIds) { await tx.followUpTask.update({ where: { id: tid }, data: { assigneeId: toId } }); totals.tasks++; }
      perTarget.set(toId, (perTarget.get(toId) ?? 0) + 1);
    }
    const loose = looseOf(bundles);
    for (const tid of loose) { await tx.followUpTask.update({ where: { id: tid }, data: { assigneeId: input.targetUserIds[0] } }); totals.tasks++; }
    await tx.reassignmentBatch.update({ where: { id: batch.id }, data: { conversationsMoved: totals.conversations, filesMoved: totals.files, customersMoved: totals.customers, tasksMoved: totals.tasks } });
    await audit({ actorId: a.id, action: 'customer.reassign', entityType: 'ReassignmentBatch', entityId: batch.id, before: { fromUserId: from.id, fromName: from.fullName }, after: { mode: input.mode, strategy: input.strategy, targets: targets.map((t) => ({ id: t.id, name: t.fullName })), ...totals }, req }, tx);
    return { moved: true as const, batchId: batch.id, totals, perTarget: [...perTarget.entries()], events: moved };
  });
  if (!result.moved) return ok(res, { moved: false, message: 'Nothing to reassign' });
  // after commit: realtime + notifications
  for (const m of result.events) bus.emit('conversation.assigned', { conversationId: m.id, teamId: m.teamId, toUserId: m.to, fromUserId: from.id });
  for (const [toId, n] of result.perTarget) await notify(toId, { type: 'customers.reassigned', title: `${n} customer(s) were assigned to you`, body: `Transferred from ${from.fullName}`, entityType: 'ReassignmentBatch', entityId: result.batchId });
  ok(res, { moved: true, batchId: result.batchId, totals: result.totals });
}));
