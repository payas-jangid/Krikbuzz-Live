import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

const FRAMEWORK_AND_INFRA_PACKAGES = [
  'express',
  'ws',
  'prisma',
  '@prisma/client',
  'ioredis',
  'redis',
  'dotenv',
  'zod',
];

const NO_PROCESS_ENV_RULE = [
  'error',
  {
    object: 'process',
    property: 'env',
    message: 'Read environment variables only inside src/config/.',
  },
];

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', '**/*.d.ts'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['apps/server/src/**/*.ts', 'apps/server/tests/**/*.ts', 'scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  // Layer boundary: domain/ must stay pure TypeScript with zero framework/DB/env imports.
  {
    files: ['apps/server/src/domain/**/*.ts'],
    rules: {
      'no-restricted-properties': NO_PROCESS_ENV_RULE,
      'no-restricted-imports': [
        'error',
        {
          paths: FRAMEWORK_AND_INFRA_PACKAGES,
          patterns: [
            {
              group: [
                'node:*',
                '../application/*',
                '../infrastructure/*',
                '../transport/*',
                '../config/*',
                '**/application/**',
                '**/infrastructure/**',
                '**/transport/**',
                '**/config/**',
              ],
              message: 'domain/ must be pure TypeScript with zero outer-layer or runtime imports.',
            },
          ],
        },
      ],
    },
  },
  // Layer boundary: application/ depends only on domain/.
  {
    files: ['apps/server/src/application/**/*.ts'],
    rules: {
      'no-restricted-properties': NO_PROCESS_ENV_RULE,
      'no-restricted-imports': [
        'error',
        {
          paths: FRAMEWORK_AND_INFRA_PACKAGES,
          patterns: [
            {
              group: [
                '../infrastructure/*',
                '../transport/*',
                '../config/*',
                '**/infrastructure/**',
                '**/transport/**',
                '**/config/**',
              ],
              message: 'application/ may only import from domain/.',
            },
          ],
        },
      ],
    },
  },
  // Layer boundary: transport/ must not bypass application/ to touch DB/Redis/infrastructure directly.
  {
    files: ['apps/server/src/transport/**/*.ts'],
    rules: {
      'no-restricted-properties': NO_PROCESS_ENV_RULE,
      'no-restricted-imports': [
        'error',
        {
          paths: ['prisma', '@prisma/client', 'ioredis', 'redis', 'dotenv'],
          patterns: [
            {
              group: ['../infrastructure/*', '**/infrastructure/**'],
              message:
                'transport/ must depend on application/ ports, not infrastructure/ adapters.',
            },
          ],
        },
      ],
    },
  },
  // React web client rules.
  {
    files: ['apps/web/src/**/*.{ts,tsx}', 'apps/web/tests/**/*.{ts,tsx}'],
    languageOptions: {
      globals: {
        ...globals.browser,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
);
