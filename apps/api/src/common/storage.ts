import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { BadRequest } from './errors.js';

/**
 * Private file storage. No public URLs: downloads go through an authorised API route
 * with a short-lived signed token. Local driver for dev; swap for an S3-compatible driver in production
 * by implementing the same interface.
 */
export interface StoredFile { key: string; size: number; mimeType: string }
const ROOT = path.resolve(config.STORAGE_DIR);
export const ALLOWED_MIME = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/amr',
  'video/mp4', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/plain',
]);
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

export async function putFile(buf: Buffer, mimeType: string, folder = 'files'): Promise<StoredFile> {
  if (!ALLOWED_MIME.has(mimeType)) throw BadRequest(`File type not allowed: ${mimeType}`);
  if (buf.length > MAX_FILE_BYTES) throw BadRequest('File too large');
  const key = `${folder}/${crypto.randomUUID()}`; // random, not derived from user input
  const full = path.join(ROOT, key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, buf);
  return { key, size: buf.length, mimeType };
}
export async function readFile(key: string): Promise<Buffer> {
  const full = path.resolve(ROOT, key);
  if (!full.startsWith(ROOT + path.sep)) throw BadRequest('Invalid key');
  return fs.readFile(full);
}
export async function removeFile(key: string): Promise<void> {
  const full = path.resolve(ROOT, key);
  if (!full.startsWith(ROOT + path.sep)) throw BadRequest('Invalid key');
  await fs.unlink(full);
}
/** Short-lived signed download token. Always issue ONLY after a permission check. */
export function signDownload(key: string, ttlSeconds = 300, mime?: string): string {
  return jwt.sign({ k: key, m: mime }, config.JWT_ACCESS_SECRET, { expiresIn: ttlSeconds, audience: 'download' });
}
export function verifyDownload(token: string): { key: string; mime?: string } {
  const p = jwt.verify(token, config.JWT_ACCESS_SECRET, { audience: 'download' }) as { k: string; m?: string };
  return { key: p.k, mime: p.m };
}
