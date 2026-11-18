import pino from 'pino';
import { config } from './config.js';

// Never log secrets or phone numbers.
export const logger = pino({
  level: config.isTest ? 'silent' : config.isProd ? 'info' : 'debug',
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.passwordHash', '*.token', '*.accessToken', '*.phone', '*.contactPhone'],
    censor: '[redacted]',
  },
});
