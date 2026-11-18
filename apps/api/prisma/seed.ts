import { seedBase, seedDemo } from '../src/seed/base.js';
import { prisma } from '../src/common/prisma.js';

const demo = process.argv.includes('--demo');
await seedBase();
if (demo) await seedDemo();
console.log(`Seed complete${demo ? ' (with demo data)' : ''}`);
await prisma.$disconnect();
