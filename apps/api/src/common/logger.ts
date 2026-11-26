import pino from 'pino';
import { config } from './config.js';

// Never log secrets or phone numbers.
export const logger = pino({
  level: config.isTest ? 'silent' : config.isProd ? 'info' : 'debug',
  redact: {
    // Meta's GET verification token arrives in req.url's query string; redact
    // the URL so request logs cannot retain webhook verification credentials.
    paths: ['req.url', 'req.headers.authorization', 'req.headers.cookie', '*.password', '*.passwordHash', '*.token', '*.accessToken', '*.phone', '*.contactPhone'],
    censor: '[redacted]',
  },
});
