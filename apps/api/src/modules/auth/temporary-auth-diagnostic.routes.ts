import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../../common/prisma.js';

/**
 * Temporary, read-only support route. It stays unavailable unless a sufficiently
 * long one-time key is supplied through the process environment.
 */
export const temporaryAuthDiagnosticRouter = Router();

const requestSchema = z.object({ email: z.string().email() }).strict();
const limiter = rateLimit({
  windowMs: 60_000,
  limit: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many diagnostic requests' },
});

function hasValidDiagnosticKey(authorization: string | undefined): boolean {
  const expected = process.env.TEMP_AUTH_DIAGNOSTIC_KEY;
  if (!expected || Buffer.byteLength(expected, 'utf8') < 32) return false;

  const match = /^Bearer (.+)$/i.exec(authorization ?? '');
  if (!match) return false;

  // Hash both values to fixed-size buffers so timingSafeEqual never leaks the
  // supplied key length through its unequal-length exception.
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  const suppliedDigest = createHash('sha256').update(match[1], 'utf8').digest();
  return timingSafeEqual(expectedDigest, suppliedDigest);
}

temporaryAuthDiagnosticRouter.post('/auth-diagnostic', limiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');

  // Use the already-redacted Authorization header. Return the same status for
  // a disabled route and an invalid key to avoid advertising route state.
  if (!hasValidDiagnosticKey(req.get('authorization'))) return res.sendStatus(404);

  const parsed = requestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid diagnostic request' });

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Enforce read-only behavior at PostgreSQL, rather than relying only on
      // this handler containing SELECT statements.
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;

      const [identity] = await tx.$queryRaw<Array<{
        databaseName: string;
        currentDatabaseUser: string;
      }>>`SELECT current_database() AS "databaseName", current_user AS "currentDatabaseUser"`;

      const user = await tx.user.findUnique({
        where: { email: parsed.data.email.toLowerCase() },
        select: {
          status: true,
          role: { select: { name: true } },
          department: { select: { name: true } },
        },
      });
      const passwordHashExists = user
        ? (await tx.user.count({
          where: { email: parsed.data.email.toLowerCase(), passwordHash: { not: null } },
        })) > 0
        : false;

      return {
        userFound: Boolean(user),
        status: user?.status ?? null,
        passwordHashExists,
        roleName: user?.role.name ?? null,
        departmentName: user?.department.name ?? null,
        databaseName: identity.databaseName,
        currentDatabaseUser: identity.currentDatabaseUser,
      };
    }, { maxWait: 5_000, timeout: 10_000 });

    return res.status(200).json(result);
  } catch {
    // Do not log Prisma errors here; diagnostics must never leak query details.
    return res.status(503).json({ error: 'Read-only diagnostic query failed' });
  }
});
