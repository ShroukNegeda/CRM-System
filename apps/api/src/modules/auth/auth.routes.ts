import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../../common/config.js';
import { audit } from '../../common/audit.js';
import { randomToken, sha256 } from '../../common/crypto.js';
import { BadRequest, Unauthorized } from '../../common/errors.js';
import { prisma } from '../../common/prisma.js';
import { ok, noContent } from '../../common/response.js';
import { sendMail } from '../../common/mailer.js';
import { actorOf, authenticate, h, validate } from '../../middleware/http.js';
import { loadActor, scopeOf } from '../rbac/policy.js';
import { disconnectUserSockets } from '../../realtime/socket.js';

export const authRouter = Router();

const REFRESH_COOKIE = 'rt';
const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

const password = z.string().min(8).max(128).regex(/[A-Za-z]/, 'must contain a letter').regex(/\d/, 'must contain a digit');
export const hashPassword = (p: string) => bcrypt.hash(p, config.BCRYPT_ROUNDS);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
  skip: () => !config.RATE_LIMIT_ENABLED || config.isTest,
  message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many attempts, try later' } },
});

function signAccess(userId: string) {
  return jwt.sign({}, config.JWT_ACCESS_SECRET, { subject: userId, audience: 'access', expiresIn: '15m' });
}
function setRefreshCookie(res: Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true, secure: config.isProd, sameSite: config.isProd ? 'strict' : 'lax', path: '/api/auth', maxAge: REFRESH_TTL_MS,
  });
}
async function newRefresh(userId: string, familyId: string, req: Request) {
  const token = randomToken(48);
  const row = await prisma.refreshToken.create({
    data: { userId, tokenHash: sha256(token), familyId, userAgent: req.get('user-agent')?.slice(0, 250), ip: req.ip, expiresAt: new Date(Date.now() + REFRESH_TTL_MS) },
  });
  return { token, row };
}
export async function meDto(userId: string) {
  const a = await loadActor(userId);
  if (!a) throw Unauthorized();
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { team: true, department: true, role: true } });
  return {
    id: u.id, email: u.email, fullName: u.fullName, status: u.status, presence: u.presence,
    role: { id: u.role.id, name: u.role.name }, department: { id: u.department.id, type: u.department.type, name: u.department.name },
    team: u.team ? { id: u.team.id, name: u.team.name } : null, isTeamLeader: u.isTeamLeader,
    permissions: [...a.permissions].sort(),
    scopes: { conversation: scopeOf(a, 'conversation.read'), customer: scopeOf(a, 'customer.read'), file: scopeOf(a, 'file.read'), lead: scopeOf(a, 'lead.read') },
  };
}

authRouter.post('/login', authLimiter, validate({ body: z.object({ email: z.string().email(), password: z.string().min(1) }) }), h(async (req, res) => {
  const email = req.body.email.toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });
  const generic = Unauthorized('Invalid email or password');
  if (!user || !user.passwordHash) { await bcrypt.compare('x', '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidi'); throw generic; }
  if (user.lockedUntil && user.lockedUntil > new Date()) throw Unauthorized('Account temporarily locked. Try again later.');
  const okPw = await bcrypt.compare(req.body.password, user.passwordHash);
  if (!okPw) {
    const fails = user.failedLogins + 1;
    await prisma.user.update({ where: { id: user.id }, data: { failedLogins: fails, lockedUntil: fails >= MAX_FAILS ? new Date(Date.now() + LOCK_MS) : null } });
    await audit({ actorId: user.id, action: 'auth.login_failed', entityType: 'User', entityId: user.id, req });
    throw generic;
  }
  if (user.status !== 'ACTIVE') throw Unauthorized('Account is not active');
  await prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastSeenAt: new Date() } });
  const familyId = randomToken(12);
  const { token } = await newRefresh(user.id, familyId, req);
  setRefreshCookie(res, token);
  await audit({ actorId: user.id, action: 'auth.login', entityType: 'User', entityId: user.id, req });
  ok(res, { accessToken: signAccess(user.id), user: await meDto(user.id) });
}));

authRouter.post('/refresh', authLimiter, h(async (req, res) => {
  const token = req.cookies?.[REFRESH_COOKIE] ?? req.body?.refreshToken;
  if (!token) throw Unauthorized('No refresh token');
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!row) throw Unauthorized('Invalid refresh token');
  if (row.revokedAt) {
    // Reuse of a rotated token => treat as theft, kill the whole family.
    await prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit({ actorId: row.userId, action: 'auth.refresh_reuse_detected', entityType: 'User', entityId: row.userId, req });
    throw Unauthorized('Session revoked');
  }
  if (row.expiresAt < new Date()) throw Unauthorized('Session expired');
  const actor = await loadActor(row.userId);
  if (!actor) throw Unauthorized('Account disabled');
  const next = await newRefresh(row.userId, row.familyId, req);
  await prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date(), replacedBy: next.row.id } });
  setRefreshCookie(res, next.token);
  ok(res, { accessToken: signAccess(row.userId) });
}));

authRouter.post('/logout', h(async (req, res) => {
  const token = req.cookies?.[REFRESH_COOKIE];
  if (token) await prisma.refreshToken.updateMany({ where: { tokenHash: sha256(token), revokedAt: null }, data: { revokedAt: new Date() } });
  res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
  noContent(res);
}));
authRouter.post('/logout-all', authenticate, h(async (req, res) => {
  const a = actorOf(req);
  await prisma.refreshToken.updateMany({ where: { userId: a.id, revokedAt: null }, data: { revokedAt: new Date() } });
  res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
  noContent(res);
}));
authRouter.get('/me', authenticate, h(async (req, res) => ok(res, await meDto(actorOf(req).id))));

authRouter.post('/change-password', authenticate, validate({ body: z.object({ currentPassword: z.string(), newPassword: password }) }), h(async (req, res) => {
  const a = actorOf(req);
  const u = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
  if (!u.passwordHash || !(await bcrypt.compare(req.body.currentPassword, u.passwordHash))) throw BadRequest('Current password is incorrect');
  await prisma.user.update({ where: { id: a.id }, data: { passwordHash: await hashPassword(req.body.newPassword) } });
  await prisma.refreshToken.updateMany({ where: { userId: a.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit({ actorId: a.id, action: 'auth.password_changed', entityType: 'User', entityId: a.id, req });
  noContent(res);
}));

// ---- Invitations ----
authRouter.get('/invitation/:token', h(async (req, res) => {
  const inv = await prisma.userInvitation.findUnique({ where: { tokenHash: sha256(String(req.params.token)) } });
  if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) throw BadRequest('Invitation is invalid or expired');
  ok(res, { email: inv.email, fullName: inv.fullName });
}));
authRouter.post('/accept-invite', authLimiter, validate({ body: z.object({ token: z.string().min(10), password, fullName: z.string().min(2).optional() }) }), h(async (req, res) => {
  const inv = await prisma.userInvitation.findUnique({ where: { tokenHash: sha256(req.body.token) } });
  if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) throw BadRequest('Invitation is invalid or expired');
  const user = await prisma.user.findUnique({ where: { email: inv.email } });
  if (!user) throw BadRequest('Invitation is invalid');
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(req.body.password), status: 'ACTIVE', ...(req.body.fullName ? { fullName: req.body.fullName } : {}) } }),
    prisma.userInvitation.update({ where: { id: inv.id }, data: { acceptedAt: new Date() } }),
  ]);
  await audit({ actorId: user.id, action: 'auth.invite_accepted', entityType: 'User', entityId: user.id, req });
  noContent(res);
}));

// ---- Password reset ----
authRouter.post('/forgot-password', authLimiter, validate({ body: z.object({ email: z.string().email() }) }), h(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { email: req.body.email.toLowerCase() } });
  if (user && user.status === 'ACTIVE') {
    const token = randomToken(32);
    await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 60 * 60 * 1000) } });
    await sendMail({ to: user.email, subject: `${config.APP_NAME} — استعادة كلمة المرور / Password reset`, text: `استخدم هذا الرابط لإعادة تعيين كلمة المرور (صالح ساعة واحدة):\n${config.WEB_URL}/reset-password?token=${token}\n\n———\nUse this link to reset your password (valid 1 hour):\n${config.WEB_URL}/reset-password?token=${token}` });
  }
  noContent(res); // identical response whether or not the email exists
}));
authRouter.post('/reset-password', authLimiter, validate({ body: z.object({ token: z.string().min(10), password }) }), h(async (req, res) => {
  const t = await prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(req.body.token) } });
  if (!t || t.usedAt || t.expiresAt < new Date()) throw BadRequest('Reset link is invalid or expired');
  await prisma.$transaction([
    prisma.user.update({ where: { id: t.userId }, data: { passwordHash: await hashPassword(req.body.password), failedLogins: 0, lockedUntil: null } }),
    prisma.passwordResetToken.updateMany({ where: { userId: t.userId, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.refreshToken.updateMany({ where: { userId: t.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await audit({ actorId: t.userId, action: 'auth.password_reset', entityType: 'User', entityId: t.userId, req });
  noContent(res);
}));

/** Used by user-disable: revoke sessions + drop live sockets immediately. */
export async function killUserSessions(userId: string) {
  await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  disconnectUserSockets(userId);
}
