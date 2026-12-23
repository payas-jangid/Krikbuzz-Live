import { UserRole, type PrismaClient } from '@prisma/client';
import type { PasswordHasher } from '../../application/ports/auth.port.js';
import type { AppConfig } from '../../config/env.js';

/**
 * Idempotent boot-time seed so fresh production databases (e.g. Neon on Render)
 * ALWAYS have the always-live `demo` match, plus demo fan & admin accounts,
 * without needing a separate manual shell step after deploy.
 */
export async function ensureDefaultSeedData(
  prisma: PrismaClient,
  hasher: PasswordHasher,
  config: AppConfig,
): Promise<void> {
  const adminEmail = config.SEED_ADMIN_EMAIL.toLowerCase();
  const fanEmail = config.SEED_FAN_EMAIL.toLowerCase();

  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (!existingAdmin) {
    await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash: await hasher.hash(config.SEED_ADMIN_PASSWORD),
        name: 'Match Admin',
        role: UserRole.ADMIN,
      },
    });
  }

  const existingFan = await prisma.user.findUnique({ where: { email: fanEmail } });
  if (!existingFan) {
    await prisma.user.create({
      data: {
        email: fanEmail,
        passwordHash: await hasher.hash(config.SEED_FAN_PASSWORD),
        name: 'Demo Fan',
        role: UserRole.FAN,
      },
    });
  }

  await prisma.match.upsert({
    where: { id: config.DEMO_MATCH_ID },
    update: {},
    create: {
      id: config.DEMO_MATCH_ID,
      title: 'IND vs AUS · T20 Demo',
      teamA: 'IND',
      teamB: 'AUS',
      oversPerInnings: 20,
      currentInnings: 1,
      currentSeq: 0,
      innings: {
        create: [
          { number: 1, battingTeam: 'IND', bowlingTeam: 'AUS' },
          { number: 2, battingTeam: 'AUS', bowlingTeam: 'IND' },
        ],
      },
    },
  });
}
