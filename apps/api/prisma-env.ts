/** Resolve Prisma's datasource URL without ever selecting an implicit database. */
export function resolvePrismaDatabaseUrl(
  processUrl: string | undefined,
  dotenvUrl: string | undefined,
): string {
  const selected = processUrl !== undefined ? processUrl : dotenvUrl;
  if (!selected?.trim()) {
    throw new Error('DATABASE_URL is required for Prisma commands; set it in the process environment or apps/api/.env.');
  }
  return selected.trim();
}
