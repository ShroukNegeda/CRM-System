import { prisma } from './prisma.js';

export const SETTING_DEFAULTS: Record<string, { value: unknown; description: string }> = {
  treasury_review_hours: { value: 8, description: 'Hours the treasury has to confirm a payment' },
  send_to_ops_reminder_hours: { value: 2, description: 'Hours before reminding sales to send a paid file to operations' },
  auto_forward_hours: { value: 4, description: 'Hours before the system auto-forwards the file to operations' },
  ops_upload_sla_hours: { value: 24, description: 'Hours operations has to upload the final PDF once documents are complete' },
  ops_max_active_files: { value: 15, description: 'Max active files per operations employee' },
  idle_after_minutes: { value: 10, description: 'Minutes of inactivity before a user is marked Idle' },
  sla_mode: { value: 'CALENDAR', description: 'BUSINESS_HOURS or CALENDAR' },
  slow_responder_seconds: { value: 300, description: 'Average first-response seconds above which an agent is flagged slow' },
  default_currency: { value: 'EGP', description: 'Contract currency' },
  payment_message: {
    value: 'من فضلك حوّل المبلغ المستحق على الحساب التالي وأرسل لنا صورة التحويل: [بيانات الحساب]. شكرًا لك!\n\nPlease transfer the due amount to the following account and send us a screenshot of the transfer: [Account details]. Thank you!',
    description: 'Fixed payment-details message sent to customers',
  },
  whatsapp_window_hours: { value: 24, description: 'Free-form messaging window after last customer message' },
};
const cache = new Map<string, { v: unknown; at: number }>();
const TTL = 15_000;

export async function getSetting<T = unknown>(key: string): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.v as T;
  const row = await prisma.systemSetting.findUnique({ where: { key } });
  const v = (row ? row.value : SETTING_DEFAULTS[key]?.value) as T;
  cache.set(key, { v, at: Date.now() });
  return v;
}
export async function setSetting(key: string, value: unknown) {
  await prisma.systemSetting.upsert({
    where: { key }, update: { value: value as any },
    create: { key, value: value as any, description: SETTING_DEFAULTS[key]?.description },
  });
  cache.delete(key);
}
export const clearSettingsCache = () => cache.clear();
