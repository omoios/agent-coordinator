import { defineWorkersConfig, readD1Migrations } from '@cloudflare/vitest-pool-workers/config';
import { configDefaults } from 'vitest/config';

export default defineWorkersConfig(async () => {
  const migrations = await readD1Migrations('./drizzle');

  return {
    test: {
      exclude: [...configDefaults.exclude, 'packages/**'],
      pool: '@cloudflare/vitest-pool-workers',
      poolOptions: {
        workers: {
          isolatedStorage: false,
          wrangler: {
            configPath: './wrangler.jsonc',
          },
          main: './src/index.ts',
          miniflare: {
            d1Databases: ['DB'],
            d1Migrations: [{ migrations }],
            bindings: {
              ALLOW_LOCAL_ORIGIN: '1',
              ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
              GITHUB_WEBHOOK_SECRET: 'test-webhook-secret',
              GITHUB_APP_ID: '3542682',
            },
          },
        },
      },
    },
  };
});
