import { createApp } from './app.js';
import { config } from './common/config.js';
import { logger } from './common/logger.js';
import { prisma } from './common/prisma.js';
import { createHttpServer } from './http-server.js';

const app = createApp();
const server = createHttpServer(app, config.SOCKET_IO_ENABLED);
server.listen(config.PORT, () => logger.info(`API listening on :${config.PORT} (${config.NODE_ENV}, META_MODE=${config.META_MODE})`));
const stop = async () => { server.close(); await prisma.$disconnect(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
