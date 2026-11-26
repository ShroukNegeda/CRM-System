import crypto from 'node:crypto';
import { config } from '../../common/config.js';
import { decrypt } from '../../common/crypto.js';
import { AppError } from '../../common/errors.js';
import { logger } from '../../common/logger.js';

/** Normalised inbound events, independent of Meta payload shapes. */
export type InboundMessage = {
  kind: 'message'; channel: 'WHATSAPP' | 'MESSENGER'; accountExternalId: string; contactId: string; contactName?: string; phone?: string;
  messageId: string; type: 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'AUDIO' | 'VIDEO' | 'LOCATION' | 'UNSUPPORTED';
  body?: string; media?: { id?: string; url?: string; mimeType?: string; filename?: string }; timestamp: Date;
  referral?: { campaignId?: string; adId?: string; source?: string };
};
export type InboundStatus = { kind: 'status'; channel: 'WHATSAPP' | 'MESSENGER'; accountExternalId: string; messageId: string; status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED'; errorCode?: string };
export type InboundEvent = InboundMessage | InboundStatus;
export const WHATSAPP_WEBHOOK_CALLBACK_PATH = '/api/webhooks/meta/whatsapp';
export const LEGACY_META_WEBHOOK_CALLBACK_PATH = '/webhooks/meta';

export function webhookVerifyTokenConfigured(
  channel: 'WHATSAPP' | 'MESSENGER',
  channelVerifyToken: string | null | undefined,
  metaVerifyToken: string,
  whatsappVerifyToken: string,
): boolean {
  return channel === 'WHATSAPP' ? !!whatsappVerifyToken : !!(channelVerifyToken || metaVerifyToken);
}

export function channelWebhookInfo(options: {
  webhookUrl: string;
  metaVerifyToken: string;
  whatsappVerifyToken: string;
  appSecret: string;
  appId: string;
  graphVersion: string;
  mode: string;
}) {
  return {
    callbackPath: WHATSAPP_WEBHOOK_CALLBACK_PATH,
    callbackUrl: options.webhookUrl || null,
    legacyCallbackPath: LEGACY_META_WEBHOOK_CALLBACK_PATH,
    verifyTokenConfigured: !!options.whatsappVerifyToken,
    legacyVerifyTokenConfigured: !!options.metaVerifyToken,
    appSecretConfigured: !!options.appSecret,
    appIdConfigured: !!options.appId,
    graphVersion: options.graphVersion,
    mode: options.mode,
  };
}

export function providerForWebhookObject(object: unknown): 'whatsapp' | 'messenger' | null {
  return object === 'whatsapp_business_account' ? 'whatsapp' : object === 'page' ? 'messenger' : null;
}

/** Return Meta's challenge only for a complete WhatsApp subscription handshake. */
export function whatsappVerificationChallenge(
  mode: unknown,
  verifyToken: unknown,
  challenge: unknown,
  expectedToken: string,
): string | null {
  if (mode !== 'subscribe' || typeof verifyToken !== 'string' || !verifyToken || !expectedToken || verifyToken !== expectedToken) return null;
  return typeof challenge === 'string' && challenge.length > 0 ? challenge : null;
}

export interface SendResult { externalId: string }
export interface AccountCreds { externalId: string; accessToken: string | null; wabaId?: string | null }
export interface TemplateInfo { name: string; language: string; status: string; body?: string }
export interface ChannelProvider {
  sendText(acc: AccountCreds, to: string, text: string): Promise<SendResult>;
  sendMedia(acc: AccountCreds, to: string, media: { mimeType: string; data: Buffer; filename?: string; caption?: string }): Promise<SendResult>;
  sendTemplate?(acc: AccountCreds, to: string, template: { name: string; language: string; params?: string[] }): Promise<SendResult>;
  downloadMedia(acc: AccountCreds, media: { id?: string; url?: string; mimeType?: string }): Promise<{ data: Buffer; mimeType: string } | null>;
  /** Approved WhatsApp message templates (needed after the 24h window). */
  listTemplates?(acc: AccountCreds): Promise<TemplateInfo[]>;
  /** Messenger: fetch the customer's display name (page-scoped id). */
  getProfileName?(acc: AccountCreds, contactId: string): Promise<string | undefined>;
}

// ---------- parsing ----------
const WA_TYPES: Record<string, InboundMessage['type']> = { text: 'TEXT', image: 'IMAGE', document: 'DOCUMENT', audio: 'AUDIO', voice: 'AUDIO', video: 'VIDEO', location: 'LOCATION', sticker: 'IMAGE' };

export function parseWhatsApp(payload: any): InboundEvent[] {
  const out: InboundEvent[] = [];
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];
  for (const entry of entries) for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
    const v = change?.value; if (!v) continue;
    const phoneNumberId = v.metadata?.phone_number_id as string | undefined; if (!phoneNumberId) continue;
    const contacts = Array.isArray(v.contacts) ? v.contacts : [];
    const names = new Map<string, string>(contacts.filter((c: any) => typeof c?.wa_id === 'string' && typeof c?.profile?.name === 'string').map((c: any) => [c.wa_id, c.profile.name]));
    for (const m of Array.isArray(v.messages) ? v.messages : []) {
      if (typeof m?.id !== 'string' || !m.id || typeof m.from !== 'string' || !m.from) continue;
      const t = WA_TYPES[m.type] ?? 'UNSUPPORTED';
      const mediaValue = m[m.type] && typeof m[m.type] === 'object' ? m[m.type] : null;
      const media = mediaValue && t !== 'TEXT' && t !== 'LOCATION' ? {
        ...(typeof mediaValue.id === 'string' ? { id: mediaValue.id } : {}),
        ...(typeof mediaValue.mime_type === 'string' ? { mimeType: mediaValue.mime_type } : {}),
        ...(typeof mediaValue.filename === 'string' ? { filename: mediaValue.filename } : {}),
      } : undefined;
      const timestamp = Number(m.timestamp);
      if (!Number.isFinite(timestamp) || timestamp < 0) continue;
      const candidateBody = m.text?.body ?? mediaValue?.caption ?? (t === 'LOCATION' ? 'Location shared' : undefined);
      out.push({
        kind: 'message', channel: 'WHATSAPP', accountExternalId: phoneNumberId, contactId: m.from, contactName: names.get(m.from), phone: m.from,
        messageId: m.id, type: t, body: typeof candidateBody === 'string' ? candidateBody : undefined, media,
        timestamp: new Date(timestamp * 1000),
        referral: m.referral ? { campaignId: m.referral.source_id, adId: m.referral.source_id, source: m.referral.source_type } : undefined,
      });
    }
    for (const s of Array.isArray(v.statuses) ? v.statuses : []) {
      const map: Record<string, InboundStatus['status']> = { sent: 'SENT', delivered: 'DELIVERED', read: 'READ', failed: 'FAILED' };
      if (typeof s?.id === 'string' && s.id && map[s.status]) out.push({ kind: 'status', channel: 'WHATSAPP', accountExternalId: phoneNumberId, messageId: s.id, status: map[s.status], errorCode: s.errors?.[0]?.code?.toString() });
    }
  }
  return out;
}
export function parseMessenger(payload: any): InboundEvent[] {
  const out: InboundEvent[] = [];
  for (const entry of payload?.entry ?? []) for (const ev of entry?.messaging ?? []) {
    const pageId = ev.recipient?.id as string | undefined; const psid = ev.sender?.id as string | undefined;
    if (!pageId || !psid) continue;
    if (ev.message && !ev.message.is_echo) {
      const att = ev.message.attachments?.[0];
      const typeMap: Record<string, InboundMessage['type']> = { image: 'IMAGE', file: 'DOCUMENT', audio: 'AUDIO', video: 'VIDEO', location: 'LOCATION' };
      out.push({
        kind: 'message', channel: 'MESSENGER', accountExternalId: pageId, contactId: psid, messageId: ev.message.mid,
        type: att ? typeMap[att.type] ?? 'UNSUPPORTED' : 'TEXT', body: ev.message.text, media: att?.payload?.url ? { url: att.payload.url } : undefined,
        timestamp: new Date(ev.timestamp ?? Date.now()), referral: ev.referral ? { campaignId: ev.referral.ad_id ?? ev.referral.ref, adId: ev.referral.ad_id, source: ev.referral.source } : undefined,
      });
    } else if (ev.delivery) {
      for (const mid of ev.delivery.mids ?? []) out.push({ kind: 'status', channel: 'MESSENGER', accountExternalId: pageId, messageId: mid, status: 'DELIVERED' });
    } else if (ev.read) {
      out.push({ kind: 'status', channel: 'MESSENGER', accountExternalId: pageId, messageId: `__watermark__${ev.read.watermark}`, status: 'READ' });
    }
  }
  return out;
}

// ---------- signature ----------
export function verifySignature(raw: Buffer | undefined, header: string | undefined, secret: string): boolean {
  if (!raw || !header?.startsWith('sha256=') || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const got = header.slice(7);
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

// ---------- providers ----------
export class MockProvider implements ChannelProvider {
  static sent: Array<{ account: string; to: string; kind: string; text?: string; id: string }> = [];
  static failNext: string | null = null;
  private id() { return `mock_${crypto.randomUUID()}`; }
  async sendText(acc: AccountCreds, to: string, text: string) {
    if (MockProvider.failNext) { const e = MockProvider.failNext; MockProvider.failNext = null; throw new AppError(502, e, 'Mock provider failure'); }
    const id = this.id(); MockProvider.sent.push({ account: acc.externalId, to, kind: 'text', text, id }); return { externalId: id };
  }
  async sendMedia(acc: AccountCreds, to: string, m: { filename?: string }) { const id = this.id(); MockProvider.sent.push({ account: acc.externalId, to, kind: 'media', text: m.filename, id }); return { externalId: id }; }
  async sendTemplate(acc: AccountCreds, to: string, t: { name: string }) { const id = this.id(); MockProvider.sent.push({ account: acc.externalId, to, kind: 'template', text: t.name, id }); return { externalId: id }; }
  async downloadMedia() { return { data: Buffer.from('mock-media'), mimeType: 'image/png' }; }
  static profiles: Record<string, string> = {};
  async getProfileName(_a: AccountCreds, id: string) { return MockProvider.profiles[id]; }
  async listTemplates(): Promise<TemplateInfo[]> {
    return [{ name: 'welcome_ar', language: 'ar', status: 'APPROVED', body: 'أهلًا بك في أفندي للسفر، كيف نقدر نساعدك؟' }, { name: 'follow_up', language: 'en', status: 'APPROVED', body: 'Hello! Just following up on your inquiry.' }, { name: 'draft_offer', language: 'en', status: 'PENDING' }];
  }
}

const GRAPH = () => `https://graph.facebook.com/${config.META_GRAPH_VERSION}`;
export async function graph(path: string, token: string, init: RequestInit & { json?: unknown } = {}) {
  const res = await fetch(`${GRAPH()}${path}`, {
    ...init, headers: { Authorization: `Bearer ${token}`, ...(init.json ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
    body: init.json ? JSON.stringify(init.json) : init.body,
  });
  if (!res.ok) {
    const body: any = await res.json().catch(() => ({}));
    const code = String(body?.error?.code ?? res.status);
    logger.warn({ status: res.status, code }, 'Meta API error');
    throw new AppError(res.status === 401 || code === '190' ? 401 : 502, `META_${code}`, body?.error?.message ?? 'Meta API error', { status: res.status, code });
  }
  return res;
}
export class WhatsAppProvider implements ChannelProvider {
  async sendText(acc: AccountCreds, to: string, text: string) {
    const r: any = await (await graph(`/${acc.externalId}/messages`, acc.accessToken!, { method: 'POST', json: { messaging_product: 'whatsapp', to, type: 'text', text: { body: text } } })).json();
    return { externalId: r.messages[0].id };
  }
  async sendMedia(acc: AccountCreds, to: string, m: { mimeType: string; data: Buffer; filename?: string; caption?: string }) {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp'); form.append('type', m.mimeType);
    form.append('file', new Blob([new Uint8Array(m.data)], { type: m.mimeType }), m.filename ?? 'file');
    const up: any = await (await graph(`/${acc.externalId}/media`, acc.accessToken!, { method: 'POST', body: form })).json();
    const kind = m.mimeType.startsWith('image/') ? 'image' : m.mimeType.startsWith('audio/') ? 'audio' : m.mimeType.startsWith('video/') ? 'video' : 'document';
    const r: any = await (await graph(`/${acc.externalId}/messages`, acc.accessToken!, { method: 'POST', json: { messaging_product: 'whatsapp', to, type: kind, [kind]: { id: up.id, caption: m.caption, ...(kind === 'document' ? { filename: m.filename } : {}) } } })).json();
    return { externalId: r.messages[0].id };
  }
  async sendTemplate(acc: AccountCreds, to: string, t: { name: string; language: string; params?: string[] }) {
    const r: any = await (await graph(`/${acc.externalId}/messages`, acc.accessToken!, { method: 'POST', json: { messaging_product: 'whatsapp', to, type: 'template', template: { name: t.name, language: { code: t.language }, components: t.params?.length ? [{ type: 'body', parameters: t.params.map((p) => ({ type: 'text', text: p })) }] : [] } } })).json();
    return { externalId: r.messages[0].id };
  }
  async listTemplates(acc: AccountCreds): Promise<TemplateInfo[]> {
    if (!acc.wabaId) return [];
    const r: any = await (await graph(`/${acc.wabaId}/message_templates?fields=name,language,status,components&limit=100`, acc.accessToken!)).json();
    return (r.data ?? []).filter((t: any) => t.status === 'APPROVED').map((t: any) => ({ name: t.name, language: t.language, status: t.status, body: t.components?.find((c: any) => c.type === 'BODY')?.text }));
  }
  async downloadMedia(acc: AccountCreds, media: { id?: string }) {
    if (!media.id) return null;
    const meta: any = await (await graph(`/${media.id}`, acc.accessToken!)).json();
    const file = await fetch(meta.url, { headers: { Authorization: `Bearer ${acc.accessToken}` } });
    if (!file.ok) return null;
    return { data: Buffer.from(await file.arrayBuffer()), mimeType: meta.mime_type ?? 'application/octet-stream' };
  }
}
export class MessengerProvider implements ChannelProvider {
  async getProfileName(acc: AccountCreds, id: string) {
    try { const r: any = await (await graph(`/${id}?fields=name`, acc.accessToken!)).json(); return r.name as string | undefined; } catch { return undefined; } // needs pages_user_profile; optional
  }
  async sendText(acc: AccountCreds, to: string, text: string) {
    const r: any = await (await graph('/me/messages', acc.accessToken!, { method: 'POST', json: { recipient: { id: to }, messaging_type: 'RESPONSE', message: { text } } })).json();
    return { externalId: r.message_id };
  }
  async sendMedia(acc: AccountCreds, to: string, m: { mimeType: string; data: Buffer; filename?: string }) {
    const form = new FormData();
    form.append('recipient', JSON.stringify({ id: to })); form.append('messaging_type', 'RESPONSE');
    const type = m.mimeType.startsWith('image/') ? 'image' : m.mimeType.startsWith('audio/') ? 'audio' : m.mimeType.startsWith('video/') ? 'video' : 'file';
    form.append('message', JSON.stringify({ attachment: { type, payload: { is_reusable: false } } }));
    form.append('filedata', new Blob([new Uint8Array(m.data)], { type: m.mimeType }), m.filename ?? 'file');
    const r: any = await (await graph('/me/messages', acc.accessToken!, { method: 'POST', body: form })).json();
    return { externalId: r.message_id };
  }
  async downloadMedia(_acc: AccountCreds, media: { url?: string }) {
    if (!media.url) return null;
    const r = await fetch(media.url); if (!r.ok) return null;
    return { data: Buffer.from(await r.arrayBuffer()), mimeType: r.headers.get('content-type')?.split(';')[0] ?? 'application/octet-stream' };
  }
}
export function providerFor(channel: 'WHATSAPP' | 'MESSENGER'): ChannelProvider {
  if (config.META_MODE === 'mock') return new MockProvider();
  return channel === 'WHATSAPP' ? new WhatsAppProvider() : new MessengerProvider();
}
export const credsOf = (acc: { externalId: string; accessTokenEncrypted: string | null; wabaId?: string | null }): AccountCreds => ({ externalId: acc.externalId, accessToken: acc.accessTokenEncrypted ? decrypt(acc.accessTokenEncrypted) : null, wabaId: acc.wabaId });
