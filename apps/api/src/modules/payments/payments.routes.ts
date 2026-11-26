import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { audit } from '../../common/audit.js';
import { BadRequest, Conflict, NotFound, Unprocessable } from '../../common/errors.js';
import { prisma, Prisma, withTransaction, type Tx } from '../../common/prisma.js';
import { removeFile, putFile, signDownload } from '../../common/storage.js';
import { created, ok } from '../../common/response.js';
import { actorOf, authenticate, h, q, requirePermission, validate } from '../../middleware/http.js';
import { pageQuery, paginateArgs, pageResult } from '../../middleware/pagination.js';
import { can, scopeWhere } from '../rbac/policy.js';
import { computeContract, money } from '../sales/contract-math.js';

export const paymentsRouter = Router();
paymentsRouter.use(authenticate);

const idParams = z.object({ id: z.string().min(1) });
const methods = ['CASH', 'BANK_TRANSFER', 'CARD', 'OTHER'] as const;
const amountText = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Amount must be a positive monetary value');
const requestInclude = {
  file: { include: { customer: { select: { id: true, fullName: true } }, contract: true, team: { select: { id: true, name: true } }, payments: { where: { status: 'CONFIRMED' as const }, select: { amount: true } } } },
  requestedBy: { select: { id: true, fullName: true } },
  payments: { where: { status: 'CONFIRMED' as const }, include: { treasuryAccount: true, proofs: true }, orderBy: { paymentDate: 'desc' as const } },
} as const;

const paymentDto = (p: any) => ({
  id: p.id, requestId: p.requestId, fileId: p.fileId, amount: money(p.amount), status: p.status,
  method: p.method, paymentDate: p.paymentDate, reportedAt: p.reportedAt, confirmedAt: p.confirmedAt,
  confirmedById: p.confirmedById, treasuryAccount: p.treasuryAccount ? { id: p.treasuryAccount.id, name: p.treasuryAccount.name, currency: p.treasuryAccount.currency } : null,
  transactionReference: p.transactionReference, notes: p.notes,
  proofs: (p.proofs ?? []).map((proof: any) => ({ id: proof.id, name: proof.originalName, mimeType: proof.mimeType, size: proof.size, receivedAt: proof.receivedAt, url: `/api/media/${signDownload(proof.storageKey, 300, proof.mimeType ?? 'application/octet-stream')}` })),
});
const requestDto = (r: any) => ({
  id: r.id, status: r.status, amountRequested: r.amountRequested == null ? null : money(r.amountRequested),
  purpose: r.purpose, method: r.method, notes: r.notes, requestedById: r.requestedById, requestedBy: r.requestedBy, version: r.version,
  messageSentAt: r.messageSentAt, createdAt: r.createdAt,
  file: { id: r.file.id, referenceNumber: r.file.referenceNumber, serviceType: r.file.serviceType,
    customer: r.file.customer, team: r.file.team, contract: r.file.contract ? (() => {
      const paid = (r.file.payments ?? []).reduce((s: Prisma.Decimal, p: any) => s.plus(p.amount), new Prisma.Decimal(0));
      const remaining = new Prisma.Decimal(r.file.contract.totalAmount).minus(paid);
      return {
      id: r.file.contract.id, serviceAmount: money(r.file.contract.serviceAmount),
      translationAmount: money(r.file.contract.translationAmount), translationRequired: r.file.contract.translationRequired,
      totalAmount: money(r.file.contract.totalAmount), paidAmount: money(paid),
      remainingAmount: money(remaining), currency: r.file.contract.currency,
      commissionBase: money(r.file.contract.serviceAmount),
      };
    })() : null },
  rejectionReason: r.rejectionReason,
  payments: (r.payments ?? []).map(paymentDto),
});

function requestScope(actor: ReturnType<typeof actorOf>) {
  return can(actor, 'payment.read') || can(actor, 'payment.confirm') || can(actor, 'treasury.requests.view') || can(actor, 'treasury.requests.review') || can(actor, 'treasury.receipts.create') ? {} : { file: scopeWhere(actor, 'file') };
}

async function lockContract(tx: Tx, fileId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Contract" WHERE "fileId" = ${fileId} FOR UPDATE`;
}

paymentsRouter.get('/requests', requirePermission('treasury.requests.view', 'payment.read', 'payment.request.send', 'treasury.receipts.create', 'payment.confirm'), validate({
  query: pageQuery.extend({ status: z.enum(['OPEN', 'PROOF_RECEIVED', 'SENT_FOR_CHECK', 'CONFIRMED', 'REJECTED', 'OVERDUE', 'PARTIALLY_PAID', 'PAID', 'CANCELLED']).optional(), search: z.string().optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(), method: z.enum(methods).optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional() }).superRefine((v, ctx) => { if (v.from && v.to && v.from > v.to) ctx.addIssue({ code: 'custom', message: 'From date must be before to date', path: ['from'] }); }),
}), h(async (req, res) => {
  const a = actorOf(req); const f = q(req);
  const searchWhere = f.search ? { file: { OR: [
    { referenceNumber: { contains: f.search, mode: 'insensitive' as const } },
    { customer: { fullName: { contains: f.search, mode: 'insensitive' as const } } },
  ] } } : {};
  const rows = await prisma.paymentRequest.findMany({
    where: { AND: [requestScope(a), { ...(f.status ? { status: f.status } : {}), ...(f.method ? { method: f.method } : {}), ...(f.from || f.to ? { createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}) }, ...(f.currency ? [{ file: { contract: { currency: f.currency } } }] : []), searchWhere] },
    include: requestInclude, orderBy: { createdAt: 'desc' }, ...paginateArgs(f.cursor, f.limit),
  });
  const { items, nextCursor } = pageResult(rows, f.limit);
  ok(res, items.map(requestDto), { nextCursor });
}));

paymentsRouter.get('/requests/:id', requirePermission('treasury.requests.view', 'payment.read', 'payment.request.send', 'treasury.receipts.create', 'payment.confirm'), validate({ params: idParams }), h(async (req, res) => {
  const a = actorOf(req);
  const row = await prisma.paymentRequest.findFirst({ where: { AND: [{ id: String(req.params.id) }, requestScope(a)] }, include: requestInclude });
  if (!row) throw NotFound();
  ok(res, requestDto(row));
}));

paymentsRouter.post('/requests', requirePermission('payment.request.send'), validate({ body: z.object({
  fileId: z.string().min(1), amount: amountText, purpose: z.string().trim().min(2).max(120),
  method: z.enum(methods), notes: z.string().max(1000).optional(),
}) }), h(async (req, res) => {
  const a = actorOf(req); const b = req.body;
  const file = await prisma.customerFile.findFirst({ where: { id: b.fileId, ...scopeWhere(a, 'file') }, include: { contract: true } });
  if (!file || !file.contract) throw NotFound('Contract not found');
  const amount = new Prisma.Decimal(b.amount);
  if (!amount.gt(0)) throw Unprocessable('INVALID_AMOUNT', 'Payment request amount must be greater than zero');
  const row = await withTransaction(async (tx) => {
    await lockContract(tx, file.id);
    const contract = await tx.contract.findUniqueOrThrow({ where: { id: file.contract!.id } });
    const confirmed = await tx.payment.aggregate({ where: { fileId: file.id, status: 'CONFIRMED' }, _sum: { amount: true } });
    const paid = confirmed._sum.amount ?? new Prisma.Decimal(0);
    const remaining = contract.totalAmount.minus(paid);
    if (!remaining.gt(0)) throw Unprocessable('NOTHING_DUE', 'Nothing is due on this contract');
    if (amount.gt(remaining)) throw Unprocessable('PAID_EXCEEDS_TOTAL', 'Payment request cannot exceed the remaining contract balance');
    const createdRequest = await tx.paymentRequest.create({ data: {
      fileId: file.id, amountRequested: amount, purpose: b.purpose, method: b.method, notes: b.notes,
      requestedById: a.id,
    } });
    await audit({ actorId: a.id, action: 'payment.request_created', entityType: 'PaymentRequest', entityId: createdRequest.id,
      after: { fileId: file.id, amount: money(amount), purpose: b.purpose, method: b.method }, req }, tx);
    return createdRequest;
  });
  const detailed = await prisma.paymentRequest.findUniqueOrThrow({ where: { id: row.id }, include: requestInclude });
  created(res, requestDto(detailed));
}));

paymentsRouter.post('/requests/:id/reject', requirePermission('treasury.requests.review', 'payment.confirm'), validate({ params: idParams, body: z.object({ reason: z.string().trim().min(3).max(500) }) }), h(async (req, res) => {
  const a = actorOf(req); const id = String(req.params.id);
  const result = await withTransaction(async (tx) => {
    const requestRow = await tx.paymentRequest.findUnique({ where: { id } });
    if (!requestRow) throw NotFound();
    await lockContract(tx, requestRow.fileId);
    const current = await tx.paymentRequest.findUniqueOrThrow({ where: { id } });
    if (['PAID', 'PARTIALLY_PAID', 'REJECTED', 'CANCELLED'].includes(current.status)) throw Conflict('This payment request is no longer reviewable');
    const received = await tx.payment.aggregate({ where: { requestId: id, status: 'CONFIRMED' }, _sum: { amount: true } });
    if ((received._sum.amount ?? new Prisma.Decimal(0)).gt(0)) throw Conflict('A request with confirmed receipts cannot be rejected');
    const updated = await tx.paymentRequest.update({ where: { id }, data: { status: 'REJECTED', rejectionReason: req.body.reason, version: { increment: 1 } } });
    await audit({ actorId: a.id, action: 'payment.request_rejected', entityType: 'PaymentRequest', entityId: id, before: { status: current.status }, after: { status: updated.status, reason: req.body.reason }, req }, tx);
    return updated;
  });
  ok(res, { id: result.id, status: result.status, rejectionReason: result.rejectionReason });
}));

paymentsRouter.post('/requests/:id/cancel', requirePermission('payment.request.send'), validate({ params: idParams }), h(async (req, res) => {
  const a = actorOf(req); const id = String(req.params.id);
  const row = await prisma.paymentRequest.findFirst({ where: { id, requestedById: a.id, file: scopeWhere(a, 'file') } });
  if (!row) throw NotFound();
  const updated = await withTransaction(async (tx) => {
    await lockContract(tx, row.fileId);
    const current = await tx.paymentRequest.findUniqueOrThrow({ where: { id } });
    if (['PAID', 'REJECTED', 'CANCELLED'].includes(current.status)) throw Conflict('This payment request cannot be cancelled');
    const next = await tx.paymentRequest.update({ where: { id }, data: { status: 'CANCELLED', version: { increment: 1 } } });
    await audit({ actorId: a.id, action: 'payment.request_cancelled', entityType: 'PaymentRequest', entityId: id, before: { status: current.status }, after: { status: next.status }, req }, tx);
    return next;
  });
  ok(res, { id: updated.id, status: updated.status });
}));

const proofTypes = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
const proofUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 }, fileFilter: (_req, file, cb) => {
  if (proofTypes.has(file.mimetype)) cb(null, true); else cb(BadRequest('Proof must be a PDF, image, or Word document'));
} });
paymentsRouter.post('/requests/:id/receipts', requirePermission('treasury.receipts.create', 'payment.confirm'), proofUpload.single('proof'), validate({ params: idParams, body: z.object({
  amount: amountText, expectedVersion: z.coerce.number().int().min(1), paymentDate: z.coerce.date(),
  method: z.enum(methods), treasuryAccountId: z.string().min(1), transactionReference: z.string().trim().max(120).optional(), notes: z.string().max(1000).optional(),
}) }), h(async (req, res) => {
  const a = actorOf(req); const id = String(req.params.id); const b = req.body;
  const amount = new Prisma.Decimal(b.amount);
  if (!amount.gt(0)) throw Unprocessable('INVALID_AMOUNT', 'Received amount must be greater than zero');
  if (b.paymentDate.getTime() > Date.now()) throw Unprocessable('INVALID_DATE', 'Payment date cannot be in the future');
  const reqRow = await prisma.paymentRequest.findUnique({ where: { id } });
  if (!reqRow) throw NotFound();
  let stored: Awaited<ReturnType<typeof putFile>> | undefined;
  try {
    const payment = await withTransaction(async (tx) => {
      await lockContract(tx, reqRow.fileId);
      // Serialize receipt confirmations for a request, including repeated client retries.
      await tx.$queryRaw`SELECT "id" FROM "PaymentRequest" WHERE "id" = ${id} FOR UPDATE`;
      const current = await tx.paymentRequest.findUnique({ where: { id }, include: { file: { include: { contract: true } } } });
      if (!current || !current.file.contract) throw NotFound('Contract not found');
      if (current.version !== b.expectedVersion) throw Conflict('The request changed; reload before confirming another receipt');
      if (['PAID', 'REJECTED', 'CANCELLED'].includes(current.status)) throw Conflict('This payment request is no longer payable');
      await tx.$queryRaw`SELECT "id" FROM "TreasuryAccount" WHERE "id" = ${b.treasuryAccountId} FOR UPDATE`;
      const account = await tx.treasuryAccount.findFirst({ where: { id: b.treasuryAccountId, isActive: true } });
      if (!account) throw BadRequest('Treasury account is unavailable');
      if (account.currency !== current.file.contract.currency) throw Unprocessable('CURRENCY_MISMATCH', 'Treasury account currency must match the contract currency');
      const [contractPaidAgg, requestPaidAgg] = await Promise.all([
        tx.payment.aggregate({ where: { fileId: current.fileId, status: 'CONFIRMED' }, _sum: { amount: true } }),
        tx.payment.aggregate({ where: { requestId: id, status: 'CONFIRMED' }, _sum: { amount: true } }),
      ]);
      const contractPaid = contractPaidAgg._sum.amount ?? new Prisma.Decimal(0);
      const requestPaid = requestPaidAgg._sum.amount ?? new Prisma.Decimal(0);
      const contractRemaining = current.file.contract.totalAmount.minus(contractPaid);
      const requestLimit = current.amountRequested == null ? contractRemaining : current.amountRequested.minus(requestPaid);
      if (!contractRemaining.gt(0) || amount.gt(contractRemaining)) throw Unprocessable('PAID_EXCEEDS_TOTAL', 'Received amount exceeds the remaining contract balance');
      if (!requestLimit.gt(0) || amount.gt(requestLimit)) throw Unprocessable('REQUEST_AMOUNT_EXCEEDED', 'Received amount exceeds the outstanding request amount');
      const changed = await tx.paymentRequest.updateMany({
        where: { id, version: b.expectedVersion, status: { notIn: ['PAID', 'REJECTED', 'CANCELLED'] } },
        data: { version: { increment: 1 } },
      });
      if (changed.count !== 1) throw Conflict('This payment request was already updated');
      if (req.file) stored = await putFile(req.file.buffer, req.file.mimetype, 'payment-proofs');
      const receipt = await tx.payment.create({ data: {
        fileId: current.fileId, requestId: id, amount, method: b.method, paymentDate: b.paymentDate,
        treasuryAccountId: account.id, transactionReference: b.transactionReference || null, notes: b.notes,
        status: 'CONFIRMED', confirmedAt: new Date(), confirmedById: a.id,
        ...(stored ? { proofs: { create: { storageKey: stored.key, mimeType: stored.mimeType, originalName: req.file?.originalname, size: stored.size } } } : {}),
      }, include: { treasuryAccount: true, proofs: true } });
      const newPaid = contractPaid.plus(amount);
      const math = computeContract({ service: current.file.contract.serviceAmount, translation: current.file.contract.translationAmount, paid: newPaid });
      await tx.contract.update({ where: { id: current.file.contract.id }, data: { paidAmount: newPaid, remainingAmount: math.remainingAmount } });
      await tx.customerFile.update({ where: { id: current.fileId }, data: { classification: math.classification } });
      const nextRequestPaid = requestPaid.plus(amount);
      const nextRequestStatus = current.amountRequested == null || nextRequestPaid.gte(current.amountRequested) ? 'PAID' : 'PARTIALLY_PAID';
      await tx.paymentRequest.update({ where: { id }, data: { status: nextRequestStatus } });
      await tx.fileLifecycleEvent.create({ data: { fileId: current.fileId, type: 'payment.confirmed', actorId: a.id, fromValue: money(contractPaid), toValue: money(newPaid), meta: { paymentId: receipt.id, amount: money(amount) } } });
      await audit({ actorId: a.id, action: 'payment.receipt_confirmed', entityType: 'Payment', entityId: receipt.id,
        after: { requestId: id, fileId: current.fileId, amount: money(amount), method: b.method, paymentDate: b.paymentDate, accountId: account.id, transactionReference: b.transactionReference }, req }, tx);
      if (stored) await audit({ actorId: a.id, action: 'payment.proof_uploaded', entityType: 'PaymentProof', entityId: receipt.proofs[0]?.id ?? receipt.id,
        after: { paymentId: receipt.id, mimeType: stored.mimeType, size: stored.size }, req }, tx);
      return receipt;
    });
    created(res, paymentDto(payment));
  } catch (err) {
    if (stored) await removeFile(stored.key).catch(() => {});
    throw err;
  }
}));

paymentsRouter.get('/accounts', requirePermission('treasury.accounts.view', 'payment.read', 'treasury.receipts.create', 'payment.confirm'), h(async (_req, res) => {
  const accounts = await prisma.treasuryAccount.findMany({ include: { createdBy: { select: { id: true, fullName: true } } }, orderBy: [{ currency: 'asc' }, { name: 'asc' }] });
  const sums = await prisma.payment.groupBy({ by: ['treasuryAccountId'], where: { status: 'CONFIRMED', treasuryAccountId: { not: null } }, _sum: { amount: true } });
  const balance = new Map(sums.map((s) => [s.treasuryAccountId, money(s._sum.amount)]));
  ok(res, accounts.map((account) => ({ ...account, balance: balance.get(account.id) ?? '0.00' })));
}));

paymentsRouter.post('/accounts', requirePermission('treasury.accounts.create', 'payment.confirm'), validate({ body: z.object({
  name: z.string().trim().min(2).max(80), code: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9_-]+$/).optional(),
  description: z.string().trim().max(500).optional(), currency: z.string().trim().regex(/^[A-Z]{3}$/).default('EGP'),
}) }), h(async (req, res) => {
  const a = actorOf(req);
  const account = await withTransaction(async (tx) => {
    const createdAccount = await tx.treasuryAccount.create({ data: { ...req.body, createdById: a.id }, include: { createdBy: { select: { id: true, fullName: true } } } });
    await audit({ actorId: a.id, action: 'treasury.account_created', entityType: 'TreasuryAccount', entityId: createdAccount.id,
      after: { name: createdAccount.name, code: createdAccount.code, description: createdAccount.description, currency: createdAccount.currency, openingBalance: '0.00' }, req }, tx);
    return createdAccount;
  });
  created(res, { ...account, balance: '0.00' });
}));

paymentsRouter.patch('/accounts/:id/status', requirePermission('treasury.accounts.manage', 'payment.confirm'), validate({ params: idParams, body: z.object({ isActive: z.boolean() }) }), h(async (req, res) => {
  const a = actorOf(req); const id = String(req.params.id);
  const before = await prisma.treasuryAccount.findUnique({ where: { id } });
  if (!before) throw NotFound('Treasury account not found');
  const account = await withTransaction(async (tx) => {
    const updated = await tx.treasuryAccount.update({ where: { id }, data: { isActive: req.body.isActive } });
    await audit({ actorId: a.id, action: req.body.isActive ? 'treasury.account_activated' : 'treasury.account_deactivated', entityType: 'TreasuryAccount', entityId: id,
      before: { isActive: before.isActive }, after: { isActive: updated.isActive }, req }, tx);
    return updated;
  });
  ok(res, account);
}));

paymentsRouter.get('/summary', requirePermission('treasury.reports.view', 'payment.read', 'payment.confirm'), h(async (_req, res) => {
  const [accounts, groupedReceipts, statuses, recent] = await Promise.all([
    prisma.treasuryAccount.findMany({ orderBy: [{ currency: 'asc' }, { name: 'asc' }] }),
    prisma.payment.groupBy({ by: ['treasuryAccountId'], where: { status: 'CONFIRMED', treasuryAccountId: { not: null } }, _sum: { amount: true } }),
    prisma.paymentRequest.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.payment.findMany({ where: { status: 'CONFIRMED' }, include: { treasuryAccount: true, file: { select: { id: true, referenceNumber: true, customer: { select: { fullName: true } }, contract: { select: { currency: true } } } } }, orderBy: { confirmedAt: 'desc' }, take: 10 }),
  ]);
  const balances = new Map(groupedReceipts.map((x) => [x.treasuryAccountId, money(x._sum.amount)]));
  ok(res, { activeAccountCount: accounts.filter((x) => x.isActive).length, accounts: accounts.map((x) => ({ ...x, balance: balances.get(x.id) ?? '0.00' })),
    totalsByCurrency: Object.entries(accounts.reduce((acc, x) => { acc[x.currency] = (acc[x.currency] ?? new Prisma.Decimal(0)).plus(balances.get(x.id) ?? '0'); return acc; }, {} as Record<string, Prisma.Decimal>)).map(([currency, amount]) => ({ currency, amount: money(amount) })),
    requestCounts: Object.fromEntries(statuses.map((x) => [x.status, x._count._all])),
    recentReceipts: recent.map((p) => ({ ...paymentDto(p), customer: p.file.customer, contractReference: p.file.referenceNumber, currency: p.file.contract?.currency })) });
}));

paymentsRouter.get('/requests/:id/receipts', requirePermission('treasury.requests.view', 'treasury.transactions.view', 'payment.read', 'payment.request.send', 'treasury.receipts.create', 'payment.confirm'), validate({ params: idParams }), h(async (req, res) => {
  const a = actorOf(req); const requestId = String(req.params.id);
  const request = await prisma.paymentRequest.findFirst({ where: { AND: [{ id: requestId }, requestScope(a)] } });
  if (!request) throw NotFound();
  const rows = await prisma.payment.findMany({ where: { requestId, status: 'CONFIRMED' }, include: { treasuryAccount: true, proofs: true }, orderBy: [{ paymentDate: 'asc' }, { id: 'asc' }] });
  ok(res, rows.map(paymentDto));
}));

paymentsRouter.get('/transactions', requirePermission('treasury.transactions.view', 'payment.read', 'payment.request.send', 'treasury.receipts.create', 'payment.confirm'), validate({ query: pageQuery.extend({
  from: z.coerce.date().optional(), to: z.coerce.date().optional(), type: z.enum(['INCOMING']).optional(),
  method: z.enum(methods).optional(), accountId: z.string().optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(), search: z.string().trim().max(120).optional(),
}).superRefine((v, ctx) => { if (v.from && v.to && v.from > v.to) ctx.addIssue({ code: 'custom', message: 'From date must be before to date', path: ['from'] }); }) }), h(async (req, res) => {
  const a = actorOf(req); const f = q(req);
  const rows = await prisma.payment.findMany({
    where: { AND: [{ status: 'CONFIRMED', ...(can(a, 'payment.read') || can(a, 'payment.confirm') || can(a, 'treasury.transactions.view') || can(a, 'treasury.receipts.create') ? {} : { file: scopeWhere(a, 'file') }),
      ...(f.method ? { method: f.method } : {}), ...(f.accountId ? { treasuryAccountId: f.accountId } : {}),
      ...(f.from || f.to ? { paymentDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}) },
      ...(f.currency ? [{ file: { contract: { currency: f.currency } } }] : []),
      ...(f.search ? [{ file: { OR: [{ referenceNumber: { contains: f.search, mode: 'insensitive' as const } }, { customer: { fullName: { contains: f.search, mode: 'insensitive' as const } } }] } }] : [])] },
    include: { treasuryAccount: true, proofs: true, file: { select: { id: true, referenceNumber: true, serviceType: true, contract: { select: { currency: true } } } } },
    orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }], ...paginateArgs(f.cursor, f.limit),
  });
  const { items, nextCursor } = pageResult(rows, f.limit);
  ok(res, items.map((p) => ({ ...paymentDto(p), type: 'INCOMING', file: p.file, currency: p.file.contract?.currency })), { nextCursor });
}));
