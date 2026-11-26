import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const transportMocks = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn(),
}));

vi.mock('nodemailer', () => ({ default: { createTransport: transportMocks.createTransport } }));

function setTestConfig(smtpUrl: string) {
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('DATABASE_URL', 'postgresql://test:test@127.0.0.1:65432/mailer_unit_test');
  vi.stubEnv('JWT_ACCESS_SECRET', 'test-access-secret-value-0123456789abcdef');
  vi.stubEnv('JWT_REFRESH_SECRET', 'test-refresh-secret-value-0123456789abcdef');
  vi.stubEnv('ENCRYPTION_KEY', '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
  vi.stubEnv('PHONE_HASH_PEPPER', 'test-pepper');
  vi.stubEnv('SMTP_URL', smtpUrl);
  vi.stubEnv('MAIL_FROM', 'crm-test@example.test');
}

describe('mailer with Nodemailer transport isolation', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    transportMocks.createTransport.mockReturnValue({ sendMail: transportMocks.sendMail });
    transportMocks.sendMail.mockResolvedValue({ messageId: 'fake-message-id' });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('sends the existing text-mail shape through a fake Nodemailer transporter', async () => {
    setTestConfig('smtp://fake-smtp.invalid:2525');
    const { sendMail, outbox } = await import('../src/common/mailer.js');

    await sendMail({ to: 'invitee@example.test', subject: 'Invite', text: 'Invitation link: test-token' });

    expect(transportMocks.createTransport).toHaveBeenCalledWith('smtp://fake-smtp.invalid:2525');
    expect(transportMocks.sendMail).toHaveBeenCalledWith({
      from: 'crm-test@example.test',
      to: 'invitee@example.test',
      subject: 'Invite',
      text: 'Invitation link: test-token',
    });
    expect(outbox).toHaveLength(0);
  });

  it('preserves the in-memory outbox when SMTP is not configured', async () => {
    setTestConfig('');
    const { sendMail, outbox } = await import('../src/common/mailer.js');

    await sendMail({ to: 'user@example.test', subject: 'Reset', text: 'Reset link: test-token' });

    expect(transportMocks.createTransport).not.toHaveBeenCalled();
    expect(transportMocks.sendMail).not.toHaveBeenCalled();
    expect(outbox).toEqual([{ to: 'user@example.test', subject: 'Reset', text: 'Reset link: test-token' }]);
  });

  it('propagates transport failures to the caller', async () => {
    setTestConfig('smtp://fake-smtp.invalid:2525');
    const failure = new Error('fake SMTP failure');
    transportMocks.sendMail.mockRejectedValue(failure);
    const { sendMail } = await import('../src/common/mailer.js');

    await expect(sendMail({ to: 'user@example.test', subject: 'Reset', text: 'Reset link: test-token' })).rejects.toBe(failure);
  });
});
