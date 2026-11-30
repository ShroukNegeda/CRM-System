import { describe, expect, it } from 'vitest';
import { resolvePrismaDatabaseUrl } from '../prisma-env.js';

describe('Prisma datasource URL selection', () => {
  it('prioritizes the process environment over the dotenv value', () => {
    expect(resolvePrismaDatabaseUrl('postgresql://test/process', 'postgresql://test/dotenv'))
      .toBe('postgresql://test/process');
  });

  it('uses the dotenv value for local Prisma commands when no process value exists', () => {
    expect(resolvePrismaDatabaseUrl(undefined, 'postgresql://test/dotenv'))
      .toBe('postgresql://test/dotenv');
  });

  it('fails clearly rather than selecting an implicit local database', () => {
    expect(() => resolvePrismaDatabaseUrl(undefined, undefined))
      .toThrow('DATABASE_URL is required for Prisma commands');
    expect(() => resolvePrismaDatabaseUrl('', 'postgresql://test/dotenv'))
      .toThrow('DATABASE_URL is required for Prisma commands');
  });
});
