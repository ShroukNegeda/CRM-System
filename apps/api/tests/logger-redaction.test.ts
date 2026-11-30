import pino from 'pino';
import { describe, expect, it } from 'vitest';

describe('request log redaction paths', () => {
  it('redacts Meta verification tokens and webhook signatures in parsed request fields', () => {
    const output: string[] = [];
    const logger = pino({
      redact: {
        paths: ['req.query["hub.verify_token"]', 'req.headers["x-hub-signature-256"]'],
        censor: '[redacted]',
      },
    }, { write: (line: string) => output.push(line) });

    logger.info({ req: {
      query: { 'hub.verify_token': 'unit-test-verification-secret' },
      headers: { 'x-hub-signature-256': 'unit-test-signature' },
    } }, 'request');

    expect(output[0]).not.toContain('unit-test-verification-secret');
    expect(output[0]).not.toContain('unit-test-signature');
    expect(output[0]).toContain('[redacted]');
  });
});
