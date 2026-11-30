import pino from 'pino';
import { config } from './config.js';

// Never log secrets or phone numbers.
export const logger = pino({
  level: config.isTest ? 'silent' : config.isProd ? 'info' : 'debug',
  redact: {
    // Meta's GET verify token is also present in pino-http's parsed query field;
    // redact both representations and the signature header from request logs.
    paths: ['req.url', 'req.query["hub.verify_token"]', 'req.headers["x-hub-signature-256"]', 'req.headers.authorization', 'req.headers.cookie', '*.password', '*.passwordHash', '*.token', '*.accessToken', '*.phone', '*.contactPhone'],
    censor: '[redacted]',
  },
});
