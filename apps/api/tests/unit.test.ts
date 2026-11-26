import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decrypt, encrypt } from '../src/common/crypto.js';
import { maskPhone, normalizePhone, phoneHash } from '../src/common/phone.js';
import { canTransition, computeContract } from '../src/modules/sales/contract-math.js';
import { channelWebhookInfo, LEGACY_META_WEBHOOK_CALLBACK_PATH, parseMessenger, parseWhatsApp, providerForWebhookObject, verifySignature, webhookVerifyTokenConfigured, whatsappVerificationChallenge, WHATSAPP_WEBHOOK_CALLBACK_PATH } from '../src/modules/channels/providers.js';

const sign = (body: string) => 'sha256=' + crypto.createHmac('sha256', 'test-meta-app-secret').update(body).digest('hex');

describe('maskPhone', () => {
  it('shows first 3 and last 2, stars in the middle', () => {
    expect(maskPhone('01012345678')).toBe('010******78');
    expect(maskPhone('+201012345678')).toBe('+20********78');
    expect(maskPhone('201012345678')).toBe('201*******78');
  });
  it('fully masks very short values and handles null', () => {
    expect(maskPhone('12345')).toBe('*****');
    expect(maskPhone(null)).toBeNull();
    expect(maskPhone('')).toBeNull();
  });
});
describe('phone hash & crypto', () => {
  it('normalises Egyptian formats to the same hash', () => {
    expect(phoneHash('+20 101 234 5678')).toBe(phoneHash('01012345678'));
    expect(normalizePhone('0020 101 234 5678')).toBe('01012345678');
  });
  it('encrypts/decrypts with random IVs', () => {
    const a = encrypt('01012345678'), b = encrypt('01012345678');
    expect(a).not.toBe(b); expect(decrypt(a)).toBe('01012345678');
  });
});
describe('contract math', () => {
  it('paid = total → fully paid, nothing remaining', () => {
    const m = computeContract({ service: 10000, translation: 0, paid: 10000 });
    expect(m.classification).toBe('FULLY_PAID'); expect(m.remainingAmount.toFixed(2)).toBe('0.00');
  });
  it('paid = 0 → pay after approval, remaining = total', () => {
    const m = computeContract({ service: 10000, paid: 0 });
    expect(m.classification).toBe('PAY_AFTER_APPROVAL'); expect(m.remainingAmount.toFixed(2)).toBe('10000.00');
  });
  it('0 < paid < total → partially paid (deposit)', () => {
    const m = computeContract({ service: 10000, paid: 3000 });
    expect(m.classification).toBe('PARTIALLY_PAID'); expect(m.remainingAmount.toFixed(2)).toBe('7000.00');
  });
  it('translation is part of the total but NOT of the commission base', () => {
    const m = computeContract({ service: 10000, translation: 1000, paid: 0 });
    expect(m.totalAmount.toFixed(2)).toBe('11000.00');
    expect(m.commissionBase.toFixed(2)).toBe('10000.00');
    expect(m.commissionBase.mul(0.1).toFixed(2)).toBe('1000.00'); // 10% commission = 1,000 (not 1,100)
  });
  it('uses exact decimals', () => {
    expect(computeContract({ service: '0.1', translation: '0.2', paid: 0 }).totalAmount.toFixed(2)).toBe('0.30');
  });
  it('rejects invalid amounts', () => {
    expect(() => computeContract({ service: 100, paid: 101 })).toThrow();
    expect(() => computeContract({ service: -1 })).toThrow();
    expect(() => computeContract({ service: 0 })).toThrow();
  });
});
describe('file state machine', () => {
  it('allows the documented flow and blocks shortcuts', () => {
    expect(canTransition('DRAFT', 'AWAITING_PAYMENT')).toBe(true);
    expect(canTransition('SENT_TO_OPERATIONS', 'IN_PROGRESS')).toBe(true);
    expect(canTransition('SUBMITTED', 'APPROVED')).toBe(true);
    expect(canTransition('DRAFT', 'APPROVED')).toBe(false);
    expect(canTransition('CLOSED', 'DRAFT')).toBe(false);
  });
});
describe('webhook signature', () => {
  it('accepts valid and rejects tampered bodies', () => {
    const body = Buffer.from('{"a":1}');
    expect(verifySignature(body, sign('{"a":1}'), 'test-meta-app-secret')).toBe(true);
    expect(verifySignature(Buffer.from('{"a":2}'), sign('{"a":1}'), 'test-meta-app-secret')).toBe(false);
    expect(verifySignature(body, undefined, 'test-meta-app-secret')).toBe(false);
  });
});
describe('Meta webhook callback routing', () => {
  it('uses the dedicated WhatsApp verify token and preserves legacy Messenger verification', () => {
    expect(webhookVerifyTokenConfigured('WHATSAPP', null, 'legacy-meta-token', '')).toBe(false);
    expect(webhookVerifyTokenConfigured('WHATSAPP', 'channel-token', '', 'whatsapp-token')).toBe(true);
    expect(webhookVerifyTokenConfigured('MESSENGER', null, 'legacy-meta-token', '')).toBe(true);
    expect(webhookVerifyTokenConfigured('MESSENGER', 'channel-token', '', 'whatsapp-token')).toBe(true);
    expect(webhookVerifyTokenConfigured('MESSENGER', null, '', 'whatsapp-token')).toBe(false);
  });
  it('advertises the WhatsApp callback by default without changing the legacy callback', () => {
    const info = channelWebhookInfo({ webhookUrl: '', metaVerifyToken: 'legacy-meta-token', whatsappVerifyToken: 'whatsapp-token', appSecret: '', appId: '', graphVersion: 'v27.0', mode: 'mock' });
    expect(info.callbackPath).toBe('/api/webhooks/meta/whatsapp');
    expect(info.callbackUrl).toBeNull();
    expect(info.verifyTokenConfigured).toBe(true);
    expect(info.legacyCallbackPath).toBe(LEGACY_META_WEBHOOK_CALLBACK_PATH);
    expect(info.legacyVerifyTokenConfigured).toBe(true);
    expect(WHATSAPP_WEBHOOK_CALLBACK_PATH).toBe('/api/webhooks/meta/whatsapp');
    expect(LEGACY_META_WEBHOOK_CALLBACK_PATH).toBe('/webhooks/meta');
  });
  it('dispatches WhatsApp and Page payloads to their parsers', () => {
    expect(providerForWebhookObject('whatsapp_business_account')).toBe('whatsapp');
    expect(providerForWebhookObject('page')).toBe('messenger');
    expect(providerForWebhookObject('instagram')).toBeNull();
  });
  it('normalizes an incoming WhatsApp message with its phone number and contact identity', () => {
    const events = parseWhatsApp({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: {
      metadata: { phone_number_id: 'phone-1' }, contacts: [{ wa_id: '201012345678', profile: { name: 'Test Contact' } }],
      messages: [{ id: 'wamid.1', from: '201012345678', timestamp: '1700000000', type: 'text', text: { body: 'Hello' } }],
    } }] }] });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'message', channel: 'WHATSAPP', accountExternalId: 'phone-1', contactId: '201012345678', contactName: 'Test Contact', messageId: 'wamid.1', body: 'Hello' });
  });
  it('accepts only a complete WhatsApp GET verification handshake with the configured token', () => {
    expect(whatsappVerificationChallenge('subscribe', 'verify-me', 'challenge-1', 'verify-me')).toBe('challenge-1');
    expect(whatsappVerificationChallenge('subscribe', 'wrong', 'challenge-1', 'verify-me')).toBeNull();
    expect(whatsappVerificationChallenge('subscribe', undefined, 'challenge-1', 'verify-me')).toBeNull();
    expect(whatsappVerificationChallenge('subscribe', 'verify-me', undefined, 'verify-me')).toBeNull();
    expect(whatsappVerificationChallenge('unsubscribe', 'verify-me', 'challenge-1', 'verify-me')).toBeNull();
    expect(whatsappVerificationChallenge('subscribe', 'verify-me', 'challenge-1', '')).toBeNull();
  });
  it('ignores malformed WhatsApp event arrays and invalid message records safely', () => {
    expect(() => parseWhatsApp({ entry: {} })).not.toThrow();
    expect(parseWhatsApp({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: {
      metadata: { phone_number_id: 'phone-1' },
      messages: [{ id: 'missing-sender', timestamp: '1700000000' }, { from: '201012345678', id: 'bad-time', timestamp: 'invalid' }],
    } }] }] })).toEqual([]);
  });
  it('normalizes an incoming Messenger Page message and ignores page echoes', () => {
    const events = parseMessenger({ object: 'page', entry: [{ messaging: [
      { sender: { id: 'psid-1' }, recipient: { id: 'page-1' }, timestamp: 1700000000000, message: { mid: 'mid.1', text: 'Hello' } },
      { sender: { id: 'page-1' }, recipient: { id: 'psid-1' }, message: { mid: 'mid.echo', is_echo: true, text: 'Hello' } },
    ] }] });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'message', channel: 'MESSENGER', accountExternalId: 'page-1', contactId: 'psid-1', messageId: 'mid.1', body: 'Hello' });
  });
});
