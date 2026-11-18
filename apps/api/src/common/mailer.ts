import nodemailer from 'nodemailer';
import { config } from './config.js';
import { logger } from './logger.js';

export interface Mail { to: string; subject: string; text: string }
/** Captured in dev/test when no SMTP is configured. */
export const outbox: Mail[] = [];
const transporter = config.SMTP_URL ? nodemailer.createTransport(config.SMTP_URL) : null;

export async function sendMail(m: Mail) {
  if (!transporter) {
    outbox.push(m);
    logger.debug({ to: m.to, subject: m.subject }, 'mail captured (no SMTP configured)');
    return;
  }
  await transporter.sendMail({ from: config.MAIL_FROM, ...m });
}
