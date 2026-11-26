import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { audit } from '../../common/audit.js';
import { BadRequest, Conflict, Forbidden, NotFound, Unprocessable } from '../../common/errors.js';
import { prisma, Prisma, withTransaction, type Tx } from '../../common/prisma.js';
import { created, noContent, ok } from '../../common/response.js';
import { getSetting } from '../../common/settings.js';
import { actorOf, authenticate, h, q, requirePermission, validate } from '../../middleware/http.js';
import { pageQuery, paginateArgs, pageResult } from '../../middleware/pagination.js';
import { can, canViewFullPhone, fileScopeWhere, scopeWhere, type Actor } from '../rbac/policy.js';
import { putFile, signDownload } from '../../common/storage.js';
import { decryptPhone, maskPhone } from '../../common/phone.js';
import { presentPhone } from '../inbox/serializers.js';
import { sendOutbound } from '../channels/conversation.service.js';
import { canTransition, computeContract, money, SALES_EDITABLE } from './contract-math.js';
import { ensureCustomer } from './customers.service.js';

export const salesRouter = Router();
salesRouter.use(authenticate);
const idp = z.object({ id: z.string().min(1) });
const amount = z.coerce.number().finite().nonnegative().max(1e9);

// ======================= LEADS =======================
const leadInclude = { conversation: { include: { channelAccount: true } }, owner: { select: { id: true, fullName: true } }, campaign: { select: { id: true, name: true } } } as const;
const leadDto = (a: Actor, l: any) => ({
  id: l.id, status: l.status, qualification: l.qualification, teamId: l.teamId, owner: l.owner, campaign: l.campaign, createdAt: l.createdAt,
  channel: l.conversation?.channelAccount?.channel, source: l.conversation?.channelAccount?.displayName, conversationId: l.conversationId,
  contactName: l.conversation?.contactName, phone: presentPhone(a, l.conversation?.contactPhoneEnc, l.teamId),
});
salesRouter.get('/leads', requirePermission('lead.read.own', 'lead.read.team', 'lead.read.all'), validate({ query: pageQuery.extend({ status: z.enum(['NEW', 'CONTACTED', 'QUALIFIED', 'CONVERTED', 'LOST']).optional(), qualification: z.enum(['UNSET', 'POTENTIAL', 'NOT_POTENTIAL']).optional(), ownerId: z.string().optional(), campaignId: z.string().optional() }) }), h(async (req, res) => {
  const a = actorOf(req); const f = q(req);
  const rows = await prisma.lead.findMany({ where: { ...scopeWhere(a, 'lead'), ...(f.status ? { status: f.status } : {}), ...(f.qualification ? { qualification: f.qualification } : {}), ...(f.ownerId ? { ownerId: f.ownerId } : {}), ...(f.campaignId ? { campaignId: f.campaignId } : {}) }, include: leadInclude, orderBy: { createdAt: 'desc' }, ...paginateArgs(f.cursor, f.limit) });
  const { items, nextCursor } = pageResult(rows, f.limit);
  ok(res, items.map((l) => leadDto(a, l)), { nextCursor });
}));
salesRouter.patch('/leads/:id', requirePermission('lead.update'), validate({ params: idp, body: z.object({ status: z.enum(['NEW', 'CONTACTED', 'QUALIFIED', 'LOST']).optional(), qualification: z.enum(['UNSET', 'POTENTIAL', 'NOT_POTENTIAL']).optional() }) }), h(async (req, res) => {
  const a = actorOf(req);
  const lead = await prisma.lead.findFirst({ where: { id: String(req.params.id), ...scopeWhere(a, 'lead') } });
  if (!lead) throw NotFound();
  const updated = await prisma.$transaction(async (tx) => {
    const l = await tx.lead.update({ where: { id: lead.id }, data: req.body, include: leadInclude });
    if (req.body.qualification) await tx.conversation.update({ where: { id: lead.conversationId }, data: { qualification: req.body.qualification } });
    return l;
  });
  ok(res, leadDto(a, updated));
}));
salesRouter.post('/leads/bulk-qualify', requirePermission('lead.update'), validate({ body: z.object({ ids: z.array(z.string()).min(1).max(200), qualification: z.enum(['UNSET', 'POTENTIAL', 'NOT_POTENTIAL']) }) }), h(async (req, res) => {
  const a = actorOf(req);
  const leads = await prisma.lead.findMany({ where: { id: { in: req.body.ids }, ...scopeWhere(a, 'lead') }, select: { id: true, conversationId: true } });
  await prisma.$transaction([
    prisma.lead.updateMany({ where: { id: { in: leads.map((l) => l.id) } }, data: { qualification: req.body.qualification } }),
    prisma.conversation.updateMany({ where: { id: { in: leads.map((l) => l.conversationId) } }, data: { qualification: req.body.qualification } }),
  ]);
  ok(res, { updated: leads.length });
}));
salesRouter.post('/leads/:id/convert', requirePermission('lead.update'), validate({ params: idp, body: z.object({ fullName: z.string().min(2).optional(), email: z.string().email().optional(), nationality: z.string().optional() }).default({}) }), h(async (req, res) => {
  const a = actorOf(req);
  const lead = await prisma.lead.findFirst({ where: { id: String(req.params.id), ...scopeWhere(a, 'lead') }, include: { conversation: true } });
  if (!lead) throw NotFound();
  const customer = await withTransaction(async (tx) => {
    const c = await ensureCustomer(tx, lead.conversation, lead.ownerId ?? a.id, req.body);
    await tx.lead.update({ where: { id: lead.id }, data: { status: 'CONVERTED' } });
    return c;
  });
  ok(res, { customerId: customer.id });
}));

// ======================= CUSTOMERS =======================
const customerDto = (a: Actor, c: any) => ({ id: c.id, fullName: c.fullName, phone: presentPhone(a, c.phoneEnc, c.teamId), email: c.email, nationality: c.nationality, notes: c.notes, teamId: c.teamId, owner: c.owner ?? null, createdAt: c.createdAt });
salesRouter.get('/customers', requirePermission('customer.read.own', 'customer.read.team', 'customer.read.all'), validate({ query: pageQuery.extend({ search: z.string().optional() }) }), h(async (req, res) => {
  const a = actorOf(req); const f = q(req);
  const rows = await prisma.customer.findMany({ where: { ...scopeWhere(a, 'customer'), ...(f.search ? { fullName: { contains: f.search, mode: 'insensitive' } } : {}) }, include: { owner: { select: { id: true, fullName: true } } }, orderBy: { createdAt: 'desc' }, ...paginateArgs(f.cursor, f.limit) });
  const { items, nextCursor } = pageResult(rows, f.limit);
  ok(res, items.map((c) => customerDto(a, c)), { nextCursor });
}));
salesRouter.get('/customers/:id([a-z0-9]{20,40})', validate({ params: idp }), h(async (req, res) => {
  const a = actorOf(req);
  const c = await prisma.customer.findFirst({ where: { id: String(req.params.id), ...scopeWhere(a, 'customer') }, include: { owner: { select: { id: true, fullName: true } }, files: { select: { id: true, referenceNumber: true, status: true, classification: true, serviceType: true } }, conversations: { select: { id: true, channelAccount: { select: { channel: true, displayName: true } } } } } });
  if (!c) throw NotFound();
  ok(res, { ...customerDto(a, c), files: c.files, conversations: c.conversations });
}));
salesRouter.patch('/customers/:id([a-z0-9]{20,40})', requirePermission('customer.update'), validate({ params: idp, body: z.object({ fullName: z.string().min(2).optional(), email: z.string().email().nullable().optional(), nationality: z.string().nullable().optional(), notes: z.string().nullable().optional() }) }), h(async (req, res) => {
  const a = actorOf(req);
  const c = await prisma.customer.findFirst({ where: { id: String(req.params.id), ...scopeWhere(a, 'customer') } });
  if (!c) throw NotFound();
  ok(res, customerDto(a, await prisma.customer.update({ where: { id: c.id }, data: req.body })));
}));
/** Leader links two records of the same person (e.g. WhatsApp + Messenger). Same team only. */
salesRouter.post('/customers/:id([a-z0-9]{20,40})/merge', requirePermission('customer.update', 'conversation.assign'), validate({ params: idp, body: z.object({ intoCustomerId: z.string() }) }), h(async (req, res) => {
  const a = actorOf(req);
  if (!(can(a, 'conversation.assign'))) throw Forbidden();
  const [src, dst] = await Promise.all([
    prisma.customer.findFirst({ where: { id: String(req.params.id), ...scopeWhere(a, 'customer') } }),
    prisma.customer.findFirst({ where: { id: req.body.intoCustomerId, ...scopeWhere(a, 'customer') } }),
  ]);
  if (!src || !dst || src.id === dst.id) throw NotFound();
  if (src.teamId !== dst.teamId) throw BadRequest('Customers must belong to the same team');
  await withTransaction(async (tx) => {
    await tx.conversation.updateMany({ where: { customerId: src.id }, data: { customerId: dst.id } });
    await tx.customerFile.updateMany({ where: { customerId: src.id }, data: { customerId: dst.id } });
    await tx.customer.delete({ where: { id: src.id } });
    await audit({ actorId: a.id, action: 'customer.merge', entityType: 'Customer', entityId: dst.id, before: { mergedFrom: src.id }, req }, tx);
  });
  noContent(res);
}));

// ======================= FILES & CONTRACTS =======================
const fileInclude = {
  customer: true, contract: { include: { lineItems: { orderBy: { createdAt: 'asc' as const } } } },
  salesOwner: { select: { id: true, fullName: true } }, team: { select: { id: true, name: true } }, campaign: { select: { id: true, name: true } },
  payments: { where: { status: 'CONFIRMED' as const }, select: { amount: true } },
} as const;
function contractDto(c: any, receipts: Array<{ amount: Prisma.Decimal }> = []) {
  if (!c) return null;
  const paid = receipts.reduce((sum, p) => sum.plus(p.amount), new Prisma.Decimal(0));
  const math = computeContract({ service: c.serviceAmount, translation: c.translationAmount, paid });
  return {
    id: c.id, serviceAmount: money(c.serviceAmount), translationRequired: c.translationRequired, translationAmount: money(c.translationAmount),
    totalAmount: money(c.totalAmount), paidAmount: money(paid), remainingAmount: money(math.remainingAmount), currency: c.currency, version: c.version,
    commissionBase: money(c.serviceAmount), // translation fees are excluded from commission
    lineItems: (c.lineItems ?? []).map((l: any) => ({ id: l.id, type: l.type, label: l.label, amount: money(l.amount), addedByRole: l.addedByRole })),
  };
}
function fileDto(a: Actor, f: any) {
  const c = contractDto(f.contract, f.payments ?? []);
  return {
    id: f.id, referenceNumber: f.referenceNumber, serviceType: f.serviceType, status: f.status, classification: c ? computeContract({ service: c.serviceAmount, translation: c.translationAmount, paid: c.paidAmount }).classification : f.classification,
    teamId: f.teamId, team: f.team, salesOwner: f.salesOwner, campaign: f.campaign, conversationId: f.conversationId, openedAt: f.openedAt,
    customer: f.customer ? { id: f.customer.id, fullName: f.customer.fullName, phone: presentPhone(a, f.customer.phoneEnc, f.teamId) } : null,
    contract: c,
  };
}
async function getFile(a: Actor, id: string, opts: { sales?: boolean } = {}) {
  const f = await prisma.customerFile.findFirst({ where: { id, ...(opts.sales ? scopeWhere(a, 'file') : fileScopeWhere(a)) }, include: fileInclude });
  if (!f) throw NotFound();
  return f;
}
async function event(tx: Tx, fileId: string, type: string, actorId: string | null, extra: { from?: string; to?: string; meta?: unknown; auto?: boolean } = {}) {
  await tx.fileLifecycleEvent.create({ data: { fileId, type, actorId, fromValue: extra.from, toValue: extra.to, meta: (extra.meta ?? undefined) as any, isAutomatic: !!extra.auto } });
}
async function nextReference(tx: Tx) {
  const year = new Date().getFullYear();
  const rows = await tx.$queryRaw<{ value: number }[]>`INSERT INTO "Sequence" ("key","value") VALUES (${'file-' + year}, 1) ON CONFLICT ("key") DO UPDATE SET "value" = "Sequence"."value" + 1 RETURNING "value"`;
  return `CF-${year}-${String(rows[0].value).padStart(6, '0')}`;
}

salesRouter.get('/files', requirePermission('file.read.own', 'file.read.team', 'file.read.all', 'file.read.ops'), validate({ query: pageQuery.extend({ classification: z.enum(['FULLY_PAID', 'PARTIALLY_PAID', 'PAY_AFTER_APPROVAL']).optional(), status: z.string().optional(), ownerId: z.string().optional(), campaignId: z.string().optional(), search: z.string().optional() }) }), h(async (req, res) => {
  const a = actorOf(req); const f = q(req);
  const rows = await prisma.customerFile.findMany({
    where: { AND: [fileScopeWhere(a), { ...(f.classification ? { classification: f.classification } : {}), ...(f.status ? { status: f.status } : {}), ...(f.ownerId ? { salesOwnerId: f.ownerId } : {}), ...(f.campaignId ? { campaignId: f.campaignId } : {}), ...(f.search ? { OR: [{ referenceNumber: { contains: f.search, mode: 'insensitive' } }, { customer: { fullName: { contains: f.search, mode: 'insensitive' } } }] } : {}) }] },
    include: fileInclude, orderBy: { createdAt: 'desc' }, ...paginateArgs(f.cursor, f.limit),
  });
  const { items, nextCursor } = pageResult(rows, f.limit);
  ok(res, items.map((r) => fileDto(a, r)), { nextCursor });
}));
salesRouter.get('/files/:id', validate({ params: idp }), requirePermission('file.read.own', 'file.read.team', 'file.read.all', 'file.read.ops'), h(async (req, res) => {
  const a = actorOf(req); const f = await getFile(a, String(req.params.id));
  const [events, assignments, tasks, paymentRequests] = await Promise.all([
    prisma.fileLifecycleEvent.findMany({ where: { fileId: f.id }, orderBy: { at: 'asc' } }),
    prisma.fileAssignmentHistory.findMany({ where: { fileId: f.id }, orderBy: { at: 'asc' } }),
    prisma.followUpTask.findMany({ where: { fileId: f.id }, orderBy: { createdAt: 'desc' } }),
    prisma.paymentRequest.findMany({ where: { fileId: f.id }, orderBy: { createdAt: 'desc' } }),
  ]);
  ok(res, { ...fileDto(a, f), events, assignments, tasks, paymentRequests });
}));

const createFileBody = z.object({
  conversationId: z.string(), serviceType: z.string().min(2).max(120), serviceAmount: amount,
  translationRequired: z.boolean().default(false), translationAmount: amount.optional(),
  fullName: z.string().min(2).optional(), email: z.string().email().optional(), nationality: z.string().optional(),
});
salesRouter.post('/files', requirePermission('file.create'), validate({ body: createFileBody }), h(async (req, res) => {
  const a = actorOf(req); const b = req.body;
  const conv = await prisma.conversation.findFirst({ where: { id: b.conversationId, ...scopeWhere(a, 'conversation') } });
  if (!conv) throw NotFound('Conversation not found');
  if (b.translationRequired && !(b.translationAmount && b.translationAmount > 0)) throw Unprocessable('TRANSLATION_AMOUNT_REQUIRED', 'Enter the translation fee when Translation Required is checked');
  const translation = b.translationRequired ? b.translationAmount! : 0;
  const m = computeContract({ service: b.serviceAmount, translation, paid: 0 });
  const currency = await getSetting<string>('default_currency');
  const file = await withTransaction(async (tx) => {
    if (await tx.customerFile.findFirst({ where: { conversationId: conv.id, status: { not: 'CLOSED' } } })) throw Conflict('This conversation already has an open customer file');
    const ownerId = conv.assigneeId ?? a.id;
    const customer = await ensureCustomer(tx, conv, ownerId, { fullName: b.fullName, email: b.email, nationality: b.nationality });
    const ref = await nextReference(tx);
    const acc = await tx.channelAccount.findUnique({ where: { id: conv.channelAccountId } });
    const lead = conv.leadId ? await tx.lead.findUnique({ where: { id: conv.leadId } }) : null;
    const f = await tx.customerFile.create({
      data: { referenceNumber: ref, customerId: customer.id, conversationId: conv.id, serviceType: b.serviceType, status: 'DRAFT', classification: m.classification, salesOwnerId: ownerId, teamId: conv.teamId, campaignId: lead?.campaignId, sourceChannelAccountId: acc?.id },
    });
    const c = await tx.contract.create({ data: { fileId: f.id, serviceAmount: m.serviceAmount, translationRequired: b.translationRequired, translationAmount: m.translationAmount, totalAmount: m.totalAmount, paidAmount: m.paidAmount, remainingAmount: m.remainingAmount, currency } });
    await tx.contractLineItem.create({ data: { contractId: c.id, type: 'SERVICE', label: b.serviceType, amount: m.serviceAmount, addedById: a.id, addedByRole: 'SALES' } });
    if (b.translationRequired) await tx.contractLineItem.create({ data: { contractId: c.id, type: 'TRANSLATION', label: 'Translation', amount: m.translationAmount, addedById: a.id, addedByRole: 'SALES' } });
    await tx.fileAssignmentHistory.create({ data: { fileId: f.id, role: 'SALES', toUserId: ownerId, byUserId: a.id, reason: 'file created' } });
    await event(tx, f.id, 'file.created', a.id, { to: 'DRAFT', meta: { channel: acc?.channel, source: acc?.displayName, campaignId: lead?.campaignId, salesOwnerId: ownerId } });
    if (lead) await tx.lead.update({ where: { id: lead.id }, data: { status: 'CONVERTED' } });
    await audit({ actorId: a.id, action: 'file.create', entityType: 'CustomerFile', entityId: f.id, after: { ref, classification: m.classification, total: m.totalAmount.toFixed(2) }, req }, tx);
    return f;
  });
  created(res, fileDto(a, await getFile(a, file.id, { sales: true })));
}));

salesRouter.patch('/files/:id/contract', validate({ params: idp, body: z.object({ serviceAmount: amount.optional(), translationRequired: z.boolean().optional(), translationAmount: amount.optional(), reason: z.string().min(3).max(500).optional() }) }), h(async (req, res) => {
  const a = actorOf(req); const b = req.body;
  const f = await getFile(a, String(req.params.id));
  if (!f.contract) throw NotFound();
  // Operations (and anyone without contract rights) can never edit the sales-entered prices.
  if (!can(a, 'contract.edit') && !can(a, 'contract.price.edit')) throw Forbidden('You cannot edit the contract price');
  const preSubmission = SALES_EDITABLE.has(f.status);
  if (preSubmission) {
    // sales owner (or leader through team scope) may edit freely before the file goes to operations
    await getFile(a, f.id, { sales: true });
  } else {
    if (!can(a, 'contract.price.edit')) throw Forbidden('After submission to operations only an authorised user can change the price');
    if (!b.reason) throw Unprocessable('REASON_REQUIRED', 'A reason is required to change the price after submission');
  }
  await withTransaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Contract" WHERE "id" = ${f.contract!.id} FOR UPDATE`;
    const old = await tx.contract.findUniqueOrThrow({ where: { id: f.contract!.id }, include: { lineItems: true } });
    const salesTrans = old.lineItems.find((l) => l.type === 'TRANSLATION' && l.addedByRole === 'SALES');
    const opsTrans = old.lineItems.filter((l) => l.type === 'TRANSLATION' && l.addedByRole !== 'SALES').reduce((s, l) => s.plus(l.amount), new Prisma.Decimal(0));
    const reqTrans = b.translationRequired ?? !!salesTrans;
    const newSalesTrans = reqTrans ? new Prisma.Decimal(b.translationAmount ?? salesTrans?.amount ?? 0) : new Prisma.Decimal(0);
    if (reqTrans && newSalesTrans.lte(0)) throw Unprocessable('TRANSLATION_AMOUNT_REQUIRED', 'Enter the translation fee when Translation Required is checked');
    const paidAgg = await tx.payment.aggregate({ where: { fileId: f.id, status: 'CONFIRMED' }, _sum: { amount: true } });
    const paid = paidAgg._sum.amount ?? new Prisma.Decimal(0);
    const m = computeContract({ service: b.serviceAmount ?? old.serviceAmount, translation: newSalesTrans.plus(opsTrans), paid });
    await tx.contract.update({ where: { id: old.id }, data: { serviceAmount: m.serviceAmount, translationRequired: m.translationAmount.gt(0), translationAmount: m.translationAmount, totalAmount: m.totalAmount, paidAmount: paid, remainingAmount: m.remainingAmount, version: { increment: 1 } } });
    await tx.contractLineItem.updateMany({ where: { contractId: old.id, type: 'SERVICE' }, data: { amount: m.serviceAmount } });
    if (salesTrans && !reqTrans) await tx.contractLineItem.delete({ where: { id: salesTrans.id } });
    else if (salesTrans) await tx.contractLineItem.update({ where: { id: salesTrans.id }, data: { amount: newSalesTrans } });
    else if (reqTrans) await tx.contractLineItem.create({ data: { contractId: old.id, type: 'TRANSLATION', label: 'Translation', amount: newSalesTrans, addedById: a.id, addedByRole: 'SALES' } });
    await tx.customerFile.update({ where: { id: f.id }, data: { classification: m.classification } });
    if (!m.totalAmount.equals(old.totalAmount)) await tx.contractPriceChange.create({ data: { contractId: old.id, changedById: a.id, oldTotal: old.totalAmount, newTotal: m.totalAmount, reason: b.reason } });
    await event(tx, f.id, 'contract.updated', a.id, { from: money(old.totalAmount), to: money(m.totalAmount), meta: { reason: b.reason } });
    await audit({ actorId: a.id, action: 'contract.update', entityType: 'Contract', entityId: old.id, before: contractDto(old, f.payments), after: { ...b, total: m.totalAmount.toFixed(2) }, req }, tx);
  });
  ok(res, fileDto(a, await getFile(a, f.id)));
}));

/** Operations may ADD a translation line item — never modify the service price. */
salesRouter.post('/files/:id/contract/line-items', requirePermission('contract.line.add_translation'), validate({ params: idp, body: z.object({ type: z.literal('TRANSLATION'), label: z.string().min(2).max(120).default('Translation of documents'), amount: amount.refine((v) => v > 0, 'Amount must be greater than zero') }) }), h(async (req, res) => {
  const a = actorOf(req);
  const f = await getFile(a, String(req.params.id));
  if (!f.contract) throw NotFound();
  if (SALES_EDITABLE.has(f.status) || ['DELIVERED', 'CLOSED'].includes(f.status)) throw Unprocessable('INVALID_STATUS', 'Translation can only be added while the file is with operations');
  await withTransaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Contract" WHERE "id" = ${f.contract!.id} FOR UPDATE`;
    const old = await tx.contract.findUniqueOrThrow({ where: { id: f.contract!.id } });
    const paidAgg = await tx.payment.aggregate({ where: { fileId: f.id, status: 'CONFIRMED' }, _sum: { amount: true } });
    const paid = paidAgg._sum.amount ?? new Prisma.Decimal(0);
    const m = computeContract({ service: old.serviceAmount, translation: new Prisma.Decimal(old.translationAmount).plus(req.body.amount), paid });
    await tx.contractLineItem.create({ data: { contractId: old.id, type: 'TRANSLATION', label: req.body.label, amount: req.body.amount, addedById: a.id, addedByRole: 'OPERATIONS' } });
    await tx.contract.update({ where: { id: old.id }, data: { translationRequired: true, translationAmount: m.translationAmount, totalAmount: m.totalAmount, paidAmount: paid, remainingAmount: m.remainingAmount, version: { increment: 1 } } });
    await tx.customerFile.update({ where: { id: f.id }, data: { classification: m.classification } });
    await tx.contractPriceChange.create({ data: { contractId: old.id, changedById: a.id, oldTotal: old.totalAmount, newTotal: m.totalAmount, reason: 'Translation fee added by operations' } });
    await event(tx, f.id, 'contract.translation_added', a.id, { to: money(req.body.amount) });
    await audit({ actorId: a.id, action: 'contract.translation_added', entityType: 'Contract', entityId: old.id, after: req.body, req }, tx);
  });
  created(res, fileDto(a, await getFile(a, f.id)));
}));

// ---- sales-side status changes only (operations/treasury transitions arrive with their own modules) ----
const SALES_TRANSITIONS: Record<string, string[]> = { DRAFT: ['AWAITING_PAYMENT', 'CLOSED'], AWAITING_PAYMENT: ['DRAFT', 'CLOSED'] };
salesRouter.post('/files/:id/status', requirePermission('file.create'), validate({ params: idp, body: z.object({ status: z.enum(['DRAFT', 'AWAITING_PAYMENT', 'CLOSED']) }) }), h(async (req, res) => {
  const a = actorOf(req);
  const f = await getFile(a, String(req.params.id), { sales: true });
  if (!canTransition(f.status, req.body.status) || !SALES_TRANSITIONS[f.status]?.includes(req.body.status)) throw Unprocessable('INVALID_TRANSITION', `Cannot move a file from ${f.status} to ${req.body.status}`);
  await withTransaction(async (tx) => {
    await tx.customerFile.update({ where: { id: f.id }, data: { status: req.body.status, closedAt: req.body.status === 'CLOSED' ? new Date() : null } });
    await event(tx, f.id, 'file.status', a.id, { from: f.status, to: req.body.status });
  });
  ok(res, { status: req.body.status });
}));

// ---- fixed payment-details message ----
salesRouter.post('/files/:id/payment-request', requirePermission('payment.request.send'), validate({ params: idp }), h(async (req, res) => {
  const a = actorOf(req);
  const f = await getFile(a, String(req.params.id), { sales: true });
  if (!f.conversationId || !f.contract) throw Unprocessable('NO_CONVERSATION', 'File has no conversation');
  const receipts = await prisma.payment.aggregate({ where: { fileId: f.id, status: 'CONFIRMED' }, _sum: { amount: true } });
  const due = f.contract.totalAmount.minus(receipts._sum.amount ?? new Prisma.Decimal(0));
  if (!due.gt(0)) throw Unprocessable('NOTHING_DUE', 'Nothing is due on this file');
  const text = await getSetting<string>('payment_message');
  const message = await sendOutbound(f.conversationId, { kind: 'text', text }, a.id);
  const pr = await withTransaction(async (tx) => {
    const r = await tx.paymentRequest.create({ data: { fileId: f.id, amountRequested: due, purpose: 'Contract payment', method: 'BANK_TRANSFER', requestedById: a.id, messageSentAt: message.deliveryStatus === 'FAILED' ? null : new Date(), messageSentById: a.id } });
    if (f.status === 'DRAFT') await tx.customerFile.update({ where: { id: f.id }, data: { status: 'AWAITING_PAYMENT' } });
    await event(tx, f.id, 'payment.request_sent', a.id, { meta: { paymentRequestId: r.id, delivered: message.deliveryStatus !== 'FAILED' } });
    return r;
  });
  created(res, { paymentRequestId: pr.id, messageId: message.id, deliveryStatus: message.deliveryStatus });
}));

// ======================= TASKS =======================
salesRouter.post('/tasks', requirePermission('task.manage'), validate({ body: z.object({ title: z.string().min(2).max(300), dueAt: z.coerce.date().optional(), fileId: z.string().optional(), conversationId: z.string().optional(), assigneeId: z.string().optional() }) }), h(async (req, res) => {
  const a = actorOf(req); const b = req.body;
  if (b.fileId) await getFile(a, b.fileId, { sales: true });
  if (b.conversationId) { if (!(await prisma.conversation.findFirst({ where: { id: b.conversationId, ...scopeWhere(a, 'conversation') } }))) throw NotFound(); }
  let assigneeId = a.id;
  if (b.assigneeId && b.assigneeId !== a.id) {
    const u = await prisma.user.findUnique({ where: { id: b.assigneeId } });
    if (!u || u.status !== 'ACTIVE') throw BadRequest('Assignee not available');
    if (!(can(a, 'file.reassign.all') || (can(a, 'file.reassign.team') && u.teamId === a.teamId))) throw Forbidden('You can only assign tasks inside your team');
    assigneeId = u.id;
  }
  created(res, await prisma.followUpTask.create({ data: { title: b.title, dueAt: b.dueAt, fileId: b.fileId, conversationId: b.conversationId, assigneeId, createdById: a.id } }));
}));
salesRouter.get('/tasks', requirePermission('task.manage'), validate({ query: pageQuery.extend({ overdue: z.coerce.boolean().optional(), status: z.enum(['OPEN', 'DONE', 'CANCELLED']).optional(), scope: z.enum(['mine', 'team']).default('mine') }) }), h(async (req, res) => {
  const a = actorOf(req); const f = q(req);
  const who = f.scope === 'team' && (can(a, 'file.reassign.team') || can(a, 'file.reassign.all')) ? (can(a, 'file.reassign.all') ? {} : { assignee: { teamId: a.teamId } }) : { assigneeId: a.id };
  const rows = await prisma.followUpTask.findMany({ where: { ...who, status: f.status ?? 'OPEN', ...(f.overdue ? { dueAt: { lt: new Date() } } : {}) }, orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }], ...paginateArgs(f.cursor, f.limit) });
  const { items, nextCursor } = pageResult(rows, f.limit);
  ok(res, items, { nextCursor });
}));
salesRouter.post('/tasks/:id/complete', requirePermission('task.manage'), h(async (req, res) => {
  const a = actorOf(req);
  const t = await prisma.followUpTask.findFirst({ where: { id: String(req.params.id), OR: [{ assigneeId: a.id }, ...(can(a, 'file.reassign.team') ? [{ assignee: { teamId: a.teamId } }] : []), ...(can(a, 'file.reassign.all') ? [{}] : [])] } });
  if (!t) throw NotFound();
  await prisma.followUpTask.update({ where: { id: t.id }, data: { status: 'DONE', completedAt: new Date() } });
  noContent(res);
}));

// ======================= CUSTOMER EXPORT (audited, phone masked unless the actor may see it) =======================
const csvCell = (v: unknown) => { let t = String(v ?? ''); if (/^[=+\-@]/.test(t)) t = "'" + t; /* defuse CSV/Excel formula injection */ return `"${t.replace(/"/g, '""')}"`; };
salesRouter.get('/customers/export.csv', requirePermission('customer.export'), h(async (req, res) => {
  const a = actorOf(req);
  const rows = await prisma.customer.findMany({ where: scopeWhere(a, 'customer'), include: { owner: { select: { fullName: true } }, team: { select: { name: true } }, _count: { select: { files: true } } }, orderBy: { createdAt: 'desc' }, take: 20000 });
  const head = ['Name', 'Phone', 'Email', 'Nationality', 'Team', 'Owner', 'Files', 'Created'];
  const lines = rows.map((c) => [c.fullName, c.phoneEnc ? (canViewFullPhone(a, c.teamId) ? decryptPhone(c.phoneEnc) : maskPhone(decryptPhone(c.phoneEnc))) : '', c.email, c.nationality, c.team.name, c.owner?.fullName, c._count.files, c.createdAt.toISOString()].map(csvCell).join(','));
  await audit({ actorId: a.id, action: 'customer.export', entityType: 'Customer', after: { rows: rows.length }, req });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="customers.csv"');
  res.send('\uFEFF' + [head.map(csvCell).join(','), ...lines].join('\r\n'));
}));

// ======================= FILE DOCUMENTS (passport, papers …) =======================
const docUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
async function getFileForDocs(a: Actor, id: string, write: boolean) {
  if (write && !(can(a, 'file.create') || can(a, 'operations.manage'))) throw Forbidden('Missing permission to upload documents');
  return getFile(a, id);
}
// Check permission and file scope before Multer allocates the upload buffer.
const authorizeDocumentUpload = h(async (req, _res, next) => {
  await getFileForDocs(actorOf(req), String(req.params.id), true);
  next();
});
salesRouter.get('/files/:id/documents', validate({ params: idp }), requirePermission('file.read.own', 'file.read.team', 'file.read.all', 'file.read.ops'), h(async (req, res) => {
  const a = actorOf(req); const f = await getFileForDocs(a, String(req.params.id), false);
  const rows = await prisma.documentRequirement.findMany({ where: { fileId: f.id }, orderBy: { updatedAt: 'desc' } });
  ok(res, rows.map((d) => ({ id: d.id, name: d.name, status: d.status, note: d.note, updatedAt: d.updatedAt, url: d.storageKey ? `/api/media/${signDownload(d.storageKey, 300, (d.note?.match(/^mime:([^|]+)\|/)?.[1]) ?? 'application/octet-stream')}` : null })));
}));
salesRouter.post('/files/:id/documents', validate({ params: idp }), authorizeDocumentUpload, docUpload.single('file'), h(async (req, res) => {
  const a = actorOf(req); const f = await getFileForDocs(a, String(req.params.id), true);
  if (!req.file) throw BadRequest('file is required');
  const name = String(req.body?.name ?? req.file.originalname).slice(0, 150);
  const stored = await putFile(req.file.buffer, req.file.mimetype, 'docs');
  const doc = await withTransaction(async (tx) => {
    const d = await tx.documentRequirement.create({ data: { fileId: f.id, name, status: 'RECEIVED', storageKey: stored.key, note: `mime:${stored.mimeType}|${String(req.body?.note ?? '').slice(0, 300)}` } });
    await event(tx, f.id, 'document.uploaded', a.id, { to: name });
    await audit({ actorId: a.id, action: 'file.document_uploaded', entityType: 'CustomerFile', entityId: f.id, after: { name, size: stored.size }, req }, tx);
    return d;
  });
  created(res, { id: doc.id, name: doc.name, status: doc.status });
}));
