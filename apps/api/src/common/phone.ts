import { config } from './config.js';
import { decrypt, encrypt, hmacSha256 } from './crypto.js';

/** Digits only (keeps a leading + out of the hash so +20101... and 0101... can be compared after normalising). */
export function normalizePhone(raw: string): string {
  let d = raw.replace(/[^\d]/g, '');
  if (d.startsWith('0020')) d = '0' + d.slice(4);
  else if (d.startsWith('20') && d.length === 12) d = '0' + d.slice(2); // Egyptian +20 1x → 01x
  return d;
}
export const phoneHash = (raw: string) => hmacSha256(config.PHONE_HASH_PEPPER, normalizePhone(raw));

/**
 * Privacy mask: first 3 chars + stars + last 2 chars. 01012345678 -> 010******78
 * Very short values are fully masked.
 */
export function maskPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (s.length <= 5) return '*'.repeat(s.length);
  return s.slice(0, 3) + '*'.repeat(s.length - 5) + s.slice(-2);
}
export const encryptPhone = (raw: string) => encrypt(raw.trim());
export const decryptPhone = (enc: string) => decrypt(enc);
