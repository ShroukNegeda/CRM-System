import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/common/prisma.js';
import { outbox } from '../src/common/mailer.js';
import { api, as, auth, mkTeam, mkUser, PASSWORD, resetDb, role, dept, superToken } from './helpers.js';

beforeEach(resetDb);
const tokenFromMail = (re: RegExp) => outbox[outbox.length - 1].text.match(re)![1];

describe('login & sessions', () => {
  it('logs in, returns /me with permissions and scopes', async () => {
    const u = await mkUser('Sales Agent', { teamId: (await mkTeam('T')).id });
    const r = await api().post('/api/auth/login').send({ email: u.email, password: PASSWORD });
    expect(r.status).toBe(200);
    expect(r.headers['set-cookie'][0]).toMatch(/rt=.*HttpOnly/);
    const me = await api().get('/api/auth/me').set(auth(r.body.data.accessToken));
    expect(me.body.data.permissions).toContain('conversation.reply');
    expect(me.body.data.scopes.conversation).toBe('own');
  });
  it('gives the same generic error for wrong password and unknown email', async () => {
    const u = await mkUser('Sales Agent');
    const a = await api().post('/api/auth/login').send({ email: u.email, password: 'Wrong12345' });
    const b = await api().post('/api/auth/login').send({ email: 'nobody@x.test', password: 'Wrong12345' });
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });
  it('locks the account after 5 failures', async () => {
    const u = await mkUser('Sales Agent');
    for (let i = 0; i < 5; i++) await api().post('/api/auth/login').send({ email: u.email, password: 'Wrong12345' });
    const r = await api().post('/api/auth/login').send({ email: u.email, password: PASSWORD });
    expect(r.status).toBe(401); expect(r.body.error.message).toMatch(/locked/i);
  });
  it('rotates refresh tokens and detects reuse (kills the whole family)', async () => {
    const u = await mkUser('Sales Agent');
    const login = await api().post('/api/auth/login').send({ email: u.email, password: PASSWORD });
    const cookie1 = login.headers['set-cookie'][0].split(';')[0];
    const r1 = await api().post('/api/auth/refresh').set('Cookie', cookie1);
    expect(r1.status).toBe(200);
    const cookie2 = r1.headers['set-cookie'][0].split(';')[0];
    expect(cookie2).not.toBe(cookie1);
    const reuse = await api().post('/api/auth/refresh').set('Cookie', cookie1); // old token replayed
    expect(reuse.status).toBe(401);
    const afterTheft = await api().post('/api/auth/refresh').set('Cookie', cookie2); // legit one is now revoked too
    expect(afterTheft.status).toBe(401);
  });
  it('rejects requests without / with a bad access token', async () => {
    expect((await api().get('/api/auth/me')).status).toBe(401);
    expect((await api().get('/api/auth/me').set(auth('garbage'))).status).toBe(401);
  });
  it('a disabled user is locked out immediately, even with a valid token', async () => {
    const admin = await superToken();
    const u = await mkUser('Sales Agent');
    const { h } = await as(u);
    expect((await api().get('/api/auth/me').set(h)).status).toBe(200);
    const d = await api().post(`/api/users/${u.id}/disable`).set(auth(admin));
    expect(d.status).toBe(200);
    expect((await api().get('/api/auth/me').set(h)).status).toBe(401);
    expect((await api().post('/api/auth/login').send({ email: u.email, password: PASSWORD })).status).toBe(401);
  });
  it('logout revokes the refresh token', async () => {
    const u = await mkUser('Sales Agent');
    const login = await api().post('/api/auth/login').send({ email: u.email, password: PASSWORD });
    const cookie = login.headers['set-cookie'][0].split(';')[0];
    await api().post('/api/auth/logout').set('Cookie', cookie);
    expect((await api().post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(401);
  });
});

describe('invitations', () => {
  it('invite → accept → login; token is single use', async () => {
    const admin = await superToken(); const team = await mkTeam('T');
    const r = await api().post('/api/users').set(auth(admin)).send({ email: 'new@t.test', fullName: 'New Agent', roleId: (await role('Sales Agent')).id, departmentId: (await dept('SALES')).id, teamId: team.id });
    expect(r.status).toBe(201); expect(r.body.data.user.status).toBe('INVITED');
    const token = tokenFromMail(/token=([\w-]+)/);
    expect((await api().post('/api/auth/login').send({ email: 'new@t.test', password: 'Passw0rd123' })).status).toBe(401); // not active yet
    expect((await api().post('/api/auth/accept-invite').send({ token, password: 'weak' })).status).toBe(400); // password policy
    expect((await api().post('/api/auth/accept-invite').send({ token, password: 'Passw0rd123' })).status).toBe(204);
    expect((await api().post('/api/auth/login').send({ email: 'new@t.test', password: 'Passw0rd123' })).status).toBe(200);
    expect((await api().post('/api/auth/accept-invite').send({ token, password: 'Passw0rd123' })).status).toBe(400); // reused
  });
  it('expired invitations are refused', async () => {
    const admin = await superToken();
    await api().post('/api/users').set(auth(admin)).send({ email: 'exp@t.test', fullName: 'Exp', roleId: (await role('Sales Agent')).id, departmentId: (await dept('SALES')).id });
    const token = tokenFromMail(/token=([\w-]+)/);
    await prisma.userInvitation.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await api().post('/api/auth/accept-invite').send({ token, password: 'Passw0rd123' })).status).toBe(400);
  });
  it('resends an invitation with a replacement single-use token', async () => {
    const admin = await superToken(); const team = await mkTeam('Resend Team');
    const created = await api().post('/api/users').set(auth(admin)).send({ email: 'resend@t.test', fullName: 'Resend User', roleId: (await role('Sales Agent')).id, departmentId: (await dept('SALES')).id, teamId: team.id });
    expect(created.status).toBe(201);
    const originalToken = tokenFromMail(/token=([\w-]+)/);
    const invitations = await api().get('/api/invitations').set(auth(admin));
    const invitation = invitations.body.data.find((item: { email: string }) => item.email === 'resend@t.test');

    const resent = await api().post(`/api/invitations/${invitation.id}/resend`).set(auth(admin));
    expect(resent.status).toBe(200);
    expect(outbox[outbox.length - 1].to).toBe('resend@t.test');
    const replacementToken = tokenFromMail(/token=([\w-]+)/);
    expect(replacementToken).not.toBe(originalToken);
    expect((await api().post('/api/auth/accept-invite').send({ token: originalToken, password: 'Passw0rd123' })).status).toBe(400);
    expect((await api().post('/api/auth/accept-invite').send({ token: replacementToken, password: 'Passw0rd123' })).status).toBe(204);
  });
});

describe('password reset', () => {
  it('does not reveal whether the email exists', async () => {
    const a = await api().post('/api/auth/forgot-password').send({ email: 'ghost@t.test' });
    expect(a.status).toBe(204); expect(outbox.length).toBe(0);
  });
  it('resets the password, single use, and revokes sessions', async () => {
    const u = await mkUser('Sales Agent');
    const login = await api().post('/api/auth/login').send({ email: u.email, password: PASSWORD });
    const cookie = login.headers['set-cookie'][0].split(';')[0];
    await api().post('/api/auth/forgot-password').send({ email: u.email });
    const token = tokenFromMail(/token=([\w-]+)/);
    expect((await api().post('/api/auth/reset-password').send({ token, password: 'NewPassw0rd9' })).status).toBe(204);
    expect((await api().post('/api/auth/reset-password').send({ token, password: 'NewPassw0rd9' })).status).toBe(400);
    expect((await api().post('/api/auth/login').send({ email: u.email, password: 'NewPassw0rd9' })).status).toBe(200);
    expect((await api().post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(401);
  });
  it('invalidates all outstanding reset links after a successful reset', async () => {
    const u = await mkUser('Sales Agent');
    await api().post('/api/auth/forgot-password').send({ email: u.email });
    const firstToken = tokenFromMail(/token=([\w-]+)/);
    await api().post('/api/auth/forgot-password').send({ email: u.email });
    const secondToken = tokenFromMail(/token=([\w-]+)/);

    expect((await api().post('/api/auth/reset-password').send({ token: firstToken, password: 'NewPassw0rd9' })).status).toBe(204);
    expect((await api().post('/api/auth/reset-password').send({ token: secondToken, password: 'OtherPassw0rd8' })).status).toBe(400);
  });
});
