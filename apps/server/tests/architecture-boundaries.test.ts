import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = resolve(TEST_DIR, '../src');

const FORBIDDEN_FRAMEWORKS = new Set([
  'express',
  'ws',
  'prisma',
  '@prisma/client',
  'ioredis',
  'redis',
  'dotenv',
  'zod',
]);

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (entry.endsWith('.ts')) {
      results.push(fullPath);
    }
  }
  return results;
}

function extractImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const regex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(regex)) {
    if (match[1]) specifiers.push(match[1]);
  }
  return specifiers;
}

function isForbiddenPackage(specifier: string, packages: Set<string>): boolean {
  return [...packages].some((pkg) => specifier === pkg || specifier.startsWith(`${pkg}/`));
}

describe('Architecture layer boundaries', () => {
  it('domain/ has zero framework, DB, node:*, outer-layer, or process.env dependencies', () => {
    const files = collectTsFiles(join(SRC_DIR, 'domain'));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} must not access process.env`).not.toMatch(/\bprocess\.env\b/);

      for (const spec of extractImportSpecifiers(content)) {
        expect(isForbiddenPackage(spec, FORBIDDEN_FRAMEWORKS), `${file} imports ${spec}`).toBe(
          false,
        );
        expect(spec.startsWith('node:'), `${file} imports node builtin ${spec}`).toBe(false);
        expect(spec, `${file} imports outer layer ${spec}`).not.toMatch(
          /(?:^|\/)(application|infrastructure|transport|config)(?:\/|$)/,
        );
      }
    }
  });

  it('application/ imports only domain/ and never frameworks, infra, or process.env', () => {
    const files = collectTsFiles(join(SRC_DIR, 'application'));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} must not access process.env`).not.toMatch(/\bprocess\.env\b/);

      for (const spec of extractImportSpecifiers(content)) {
        expect(isForbiddenPackage(spec, FORBIDDEN_FRAMEWORKS), `${file} imports ${spec}`).toBe(
          false,
        );
        expect(spec, `${file} imports outer layer ${spec}`).not.toMatch(
          /(?:^|\/)(infrastructure|transport|config)(?:\/|$)/,
        );
      }
    }
  });

  it('transport/ does not import infrastructure/, DB/Redis clients, or process.env directly', () => {
    const infraOnly = new Set(['prisma', '@prisma/client', 'ioredis', 'redis', 'dotenv']);
    const files = collectTsFiles(join(SRC_DIR, 'transport'));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} must not access process.env`).not.toMatch(/\bprocess\.env\b/);

      for (const spec of extractImportSpecifiers(content)) {
        expect(isForbiddenPackage(spec, infraOnly), `${file} imports ${spec}`).toBe(false);
        expect(spec, `${file} imports infrastructure ${spec}`).not.toMatch(
          /(?:^|\/)infrastructure(?:\/|$)/,
        );
      }
    }
  });
});
