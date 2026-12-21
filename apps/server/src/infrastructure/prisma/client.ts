import { PrismaClient } from '@prisma/client';

/**
 * Creates a PrismaClient bound to the given PostgreSQL URL.
 * Kept as a factory (not a hidden module singleton reading process.env) so the
 * composition root (src/index.ts) controls startup and graceful shutdown cleanly.
 */
export function createPrismaClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    datasources: {
      db: {
        url: databaseUrl,
      },
    },
  });
}
