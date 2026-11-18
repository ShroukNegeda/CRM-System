import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '../generated/prisma/client.js';
import { config } from './config.js';

const adapter = new PrismaPg({ connectionString: config.DATABASE_URL });
export const prisma = new PrismaClient({ adapter });
export { Prisma };
export type Tx = Prisma.TransactionClient;
export type DB = typeof prisma | Tx;

/** Run work inside one DB transaction (financial / status-changing operations). */
export function withTransaction<T>(fn: (tx: Tx) => Promise<T>, timeout = 20000): Promise<T> {
  return prisma.$transaction(fn, { timeout, maxWait: 10000 });
}
