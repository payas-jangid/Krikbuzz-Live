import type { PublicUser, User, UserRole } from '../../domain/entities.js';

export interface PasswordHasher {
  hash(plainPassword: string): Promise<string>;
  verify(plainPassword: string, storedHash: string): Promise<boolean>;
}

export interface TokenPayload {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface TokenService {
  sign(user: PublicUser): string;
  verify(token: string): TokenPayload;
}

export interface CreateUserInput {
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
}

export interface UserRepository {
  findByEmail(email: string): Promise<User | null>;
  findById(id: string): Promise<User | null>;
  create(input: CreateUserInput): Promise<User>;
}
