/**
 * Idempotent database seed script.
 * Safe to run multiple times (uses upsert so it never duplicates rows).
 *
 * Usage:
 *   npm run db:seed -w @krikbuzz/server
 */
import dotenv from 'dotenv';
import { PrismaClient, UserRole } from '@prisma/client';
import { ScryptPasswordHasher } from '../src/infrastructure/auth/scrypt-password-hasher.js';

dotenv.config({ path: '../../.env' });
dotenv.config();

const prisma = new PrismaClient();
const hasher = new ScryptPasswordHasher();

async function main() {
  const adminEmail = (process.env.SEED_ADMIN_EMAIL ?? 'admin@krikbuzz.local').toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'change-me-admin-password';
  const fanEmail = (process.env.SEED_FAN_EMAIL ?? 'fan@krikbuzz.local').toLowerCase();
  const fanPassword = process.env.SEED_FAN_PASSWORD ?? 'change-me-fan-password';
  const demoMatchId = process.env.DEMO_MATCH_ID ?? 'demo';

  // Seed admin user (needed for POST /api/matches/:id/simulate).
  const adminHash = await hasher.hash(adminPassword);
  await prisma.user.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      email: adminEmail,
      passwordHash: adminHash,
      name: 'Match Admin',
      role: UserRole.ADMIN,
    },
  });

  // Seed sample fan account.
  const fanHash = await hasher.hash(fanPassword);
  await prisma.user.upsert({
    where: { email: fanEmail },
    update: {},
    create: {
      email: fanEmail,
      passwordHash: fanHash,
      name: 'Demo Fan',
      role: UserRole.FAN,
    },
  });

  // Seed the always-live demo match with both innings records initialized.
  await prisma.match.upsert({
    where: { id: demoMatchId },
    update: {},
    create: {
      id: demoMatchId,
      title: 'IND vs AUS · T20 Demo',
      teamA: 'IND',
      teamB: 'AUS',
      oversPerInnings: 20,
      currentInnings: 1,
      currentSeq: 0,
      innings: {
        create: [
          {
            number: 1,
            battingTeam: 'IND',
            bowlingTeam: 'AUS',
          },
          {
            number: 2,
            battingTeam: 'AUS',
            bowlingTeam: 'IND',
          },
        ],
      },
    },
  });

  console.log(`[seed] Ready: match="${demoMatchId}", admin="${adminEmail}", fan="${fanEmail}"`);
}

main()
  .catch((err) => {
    console.error('[seed] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
