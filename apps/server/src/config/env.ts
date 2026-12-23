import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: '../../.env' });
dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().max(65535).default(4000),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  JWT_SECRET: z
    .string()
    .min(16, 'JWT_SECRET must be at least 16 characters')
    .default('dev-only-jwt-secret-change-in-production'),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
  DEMO_MATCH_ID: z.string().min(1).default('demo'),
  DEMO_BALL_INTERVAL_MS: z.coerce.number().int().min(250).max(60000).default(2500),
  LLM_PROVIDER: z.enum(['mock', 'gemini', 'groq', 'openrouter']).default('mock'),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(8000),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().min(1).default('gemini-2.5-flash'),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().min(1).default('llama-3.1-8b-instant'),
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_MODEL: z.string().min(1).default('meta-llama/llama-3.3-70b-instruct:free'),
  SEED_ADMIN_EMAIL: z.string().email().default('admin@krikbuzz.local'),
  SEED_ADMIN_PASSWORD: z.string().min(6).default('change-me-admin-password'),
  SEED_FAN_EMAIL: z.string().email().default('fan@krikbuzz.local'),
  SEED_FAN_PASSWORD: z.string().min(6).default('change-me-fan-password'),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(raw: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.parse(raw);

  // Refuse to boot in production with the development fallback JWT secret.
  if (
    parsed.NODE_ENV === 'production' &&
    parsed.JWT_SECRET === 'dev-only-jwt-secret-change-in-production'
  ) {
    throw new Error('JWT_SECRET must be set explicitly in production.');
  }

  return parsed;
}
