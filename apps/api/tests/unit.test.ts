import { describe, expect, it } from 'vitest';
import { decrypt, encrypt } from '../src/common/crypto.js';
import { maskPhone, normalizePhone, phoneHash } from '../src/common/phone.js';
import { canTransition, computeContract } from '../src/modules/sales/contract-math.js';
import { verifySignature } from '../src/modules/channels/providers.js';
import { sign } from './helpers.js';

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
