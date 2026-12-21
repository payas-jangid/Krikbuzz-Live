import { Prisma, UserRole as PrismaUserRole, type PrismaClient } from '@prisma/client';
import type { CreateUserInput, UserRepository } from '../../application/ports/auth.port.js';
import type { User, UserRole } from '../../domain/entities.js';
import { ConflictError } from '../../domain/errors.js';

function toDomainRole(role: PrismaUserRole): UserRole {
  return role === PrismaUserRole.ADMIN ? 'admin' : 'fan';
}

function toPrismaRole(role: UserRole): PrismaUserRole {
  return role === 'admin' ? PrismaUserRole.ADMIN : PrismaUserRole.FAN;
}

function mapUserRow(row: {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: PrismaUserRole;
  createdAt: Date;
}): User {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.passwordHash,
    name: row.name,
    role: toDomainRole(row.role),
    createdAt: row.createdAt.toISOString(),
  };
}

export class PrismaUserRepository implements UserRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findByEmail(email: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { email } });
    return row ? mapUserRow(row) : null;
  }

  async findById(id: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { id } });
    return row ? mapUserRow(row) : null;
  }

  async create(input: CreateUserInput): Promise<User> {
    try {
      const row = await this.prisma.user.create({
        data: {
          email: input.email,
          passwordHash: input.passwordHash,
          name: input.name,
          role: toPrismaRole(input.role),
        },
      });
      return mapUserRow(row);
    } catch (err) {
      // Translate PostgreSQL unique email constraint violation into a domain 409 error.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictError('An account with this email already exists.');
      }
      throw err;
    }
  }
}
