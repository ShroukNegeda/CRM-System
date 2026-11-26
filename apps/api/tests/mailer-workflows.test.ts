import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => ({
  actor: {
    id: 'mailer-test-admin', email: 'admin@example.test', fullName: 'Mailer Test Admin',
    roleId: 'role-admin', roleName: 'Super Admin', departmentId: 'department-sales',
    departmentType: 'SALES', teamId: null, isTeamLeader: false,
    permissions: new Set(['user.create.all', 'user.read.all']),
  },
  sent: [] as Array<Record<string, unknown>>,
  sendMail: vi.fn(),
  createTransport: vi.fn(),
  users: new Map<string, any>(),
  invitations: new Map<string, any>(),
  prisma: {
    user: { findUnique: vi.fn(), update: vi.fn() },
    role: { findUnique: vi.fn() },
    team: { findUnique: vi.fn() },
    userInvitation: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    passwordResetToken: { create: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
    refreshToken: { updateMany: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn(),
  },
  tx: {
    user: { create: vi.fn() },
    userInvitation: { create: vi.fn() },
    teamMembershipHistory: { create: vi.fn() },
  },
}));

vi.mock('nodemailer', () => ({ default: { createTransport: fakes.createTransport } }));
vi.mock('../src/common/prisma.js', () => ({ prisma: fakes.prisma, Prisma: {} }));
vi.mock('../src/common/audit.js', () => ({ audit: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/middleware/http.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/middleware/http.js')>();
  return {
    ...actual,
    authenticate: (req: any, _res: any, next: () => void) => { req.actor = fakes.actor; next(); },
    requirePermission: () => (_req: any, _res: any, next: () => void) => next(),
  };
});

function setTestConfig() {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('DATABASE_URL', 'postgresql://test:test@127.0.0.1:65432/mailer_workflows_test');
  vi.stubEnv('JWT_ACCESS_SECRET', 'test-access-secret-value-0123456789abcdef');
  vi.stubEnv('JWT_REFRESH_SECRET', 'test-refresh-secret-value-0123456789abcdef');
  vi.stubEnv('ENCRYPTION_KEY', '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
  vi.stubEnv('PHONE_HASH_PEPPER', 'test-pepper');
  vi.stubEnv('SMTP_URL', 'smtp://fake-smtp.invalid:2525');
  vi.stubEnv('MAIL_FROM', 'crm-test@example.test');
}

let app: express.Express;

beforeAll(async () => {
  setTestConfig();
  fakes.createTransport.mockReturnValue({ sendMail: fakes.sendMail });
  const [{ authRouter }, { orgRouter }] = await Promise.all([
    import('../src/modules/auth/auth.routes.js'),
    import('../src/modules/org/org.routes.js'),
  ]);
  app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', orgRouter);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err?.name === 'ZodError' ? 400 : err.status ?? 500).json({ error: err.message }));
});

beforeEach(() => {
  fakes.sent.length = 0;
  fakes.users.clear();
  fakes.invitations.clear();
  vi.clearAllMocks();
  fakes.createTransport.mockReturnValue({ sendMail: fakes.sendMail });
  fakes.sendMail.mockImplementation(async (mail: Record<string, unknown>) => {
    fakes.sent.push(mail);
    return { messageId: 'fake-message-id' };
  });
  fakes.prisma.role.findUnique.mockResolvedValue({ id: 'role-sales', permissions: [] });
  fakes.prisma.user.findUnique.mockImplementation(async ({ where }: any) => fakes.users.get(where.email) ?? null);
  fakes.prisma.user.update.mockResolvedValue({});
  fakes.prisma.userInvitation.findMany.mockImplementation(async () => [...fakes.invitations.values()]);
  fakes.prisma.userInvitation.findFirst.mockImplementation(async ({ where }: any) => fakes.invitations.get(where.id) ?? null);
  fakes.prisma.userInvitation.update.mockImplementation(async ({ where, data }: any) => {
    const row = { ...fakes.invitations.get(where.id), ...data };
    fakes.invitations.set(where.id, row);
    return row;
  });
  fakes.prisma.passwordResetToken.create.mockResolvedValue({ id: 'reset-token-1' });
  fakes.prisma.passwordResetToken.findUnique.mockResolvedValue({ userId: 'active-user', usedAt: null, expiresAt: new Date(Date.now() + 60_000) });
  fakes.prisma.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });
  fakes.prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });
  fakes.prisma.auditLog.create.mockResolvedValue({});
  fakes.tx.user.create.mockImplementation(async ({ data }: any) => {
    const user = {
      id: 'invited-user', ...data, presence: 'OFFLINE', lastSeenAt: null, isTeamLeader: false,
      createdAt: new Date(), role: { id: data.roleId, name: 'Sales Agent' },
      department: { id: data.departmentId, name: 'Sales', type: 'SALES' }, team: null,
    };
    fakes.users.set(user.email, user);
    return user;
  });
  fakes.tx.userInvitation.create.mockImplementation(async ({ data }: any) => {
    const invitation = { id: 'invitation-1', acceptedAt: null, revokedAt: null, ...data };
    fakes.invitations.set(invitation.id, invitation);
    return invitation;
  });
  fakes.prisma.$transaction.mockImplementation(async (arg: any) =>
    typeof arg === 'function' ? arg(fakes.tx) : Promise.all(arg));
});

afterAll(() => vi.unstubAllEnvs());

describe('invite and password email flows through a fake Nodemailer transporter', () => {
  it('sends a newly created user invitation without opening an SMTP connection', async () => {
    const response = await request(app).post('/api/users').send({ email: 'new-user@example.test', fullName: 'New User', roleId: 'role-sales' });

    expect(response.status).toBe(201);
    expect(fakes.sendMail).toHaveBeenCalledOnce();
    expect(fakes.sent[0]).toMatchObject({ from: 'crm-test@example.test', to: 'new-user@example.test', subject: expect.stringContaining('Invitation'), text: expect.stringContaining('/accept-invite?token=') });
  });

  it('resends an invitation with a newly generated activation token', async () => {
    await request(app).post('/api/users').send({ email: 'resend@example.test', fullName: 'Resend User', roleId: 'role-sales' });
    const original = String(fakes.sent[0].text).match(/token=([\w-]+)/)?.[1];

    const response = await request(app).post('/api/invitations/invitation-1/resend');

    expect(response.status).toBe(200);
    expect(fakes.sendMail).toHaveBeenCalledTimes(2);
    expect(fakes.sent[1]).toMatchObject({ to: 'resend@example.test', text: expect.stringContaining('/accept-invite?token=') });
    expect(String(fakes.sent[1].text).match(/token=([\w-]+)/)?.[1]).not.toBe(original);
  });

  it('sends a reset link to the stored account email and accepts a reset without real mail delivery', async () => {
    fakes.prisma.user.findUnique.mockResolvedValueOnce({ id: 'active-user', email: 'stored@example.test', status: 'ACTIVE' });

    const forgot = await request(app).post('/api/auth/forgot-password').send({ email: 'stored@example.test' });

    expect(forgot.status).toBe(204);
    expect(fakes.sent[0]).toMatchObject({ to: 'stored@example.test', subject: expect.stringContaining('Password reset'), text: expect.stringContaining('/reset-password?token=') });
    const token = String(fakes.sent[0].text).match(/token=([\w-]+)/)?.[1];
    expect(token).toBeTruthy();
    const reset = await request(app).post('/api/auth/reset-password').send({ token, password: 'NewPassw0rd9' });
    expect(reset.status).toBe(204);
    expect(fakes.prisma.passwordResetToken.updateMany).toHaveBeenCalledOnce();
    expect(fakes.prisma.refreshToken.updateMany).toHaveBeenCalledOnce();
  });
});
