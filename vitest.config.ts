import { defineWorkersConfig, readD1Migrations } from '@cloudflare/vitest-pool-workers/config';
import { configDefaults } from 'vitest/config';

export default defineWorkersConfig(async () => {
  const migrations = await readD1Migrations('./drizzle');

  return {
    test: {
      exclude: [...configDefaults.exclude, 'packages/**', '.sisyphus/**'],
      pool: '@cloudflare/vitest-pool-workers',
      poolOptions: {
        workers: {
          isolatedStorage: false,
          // All test files share one worker so modules are fetched from the
          // vite-node service ONCE rather than per-file. Without this, the
          // single-runtime suite opens tens of thousands of short-lived loopback
          // connections (one per module fetch × file), exhausting the macOS
          // ephemeral port range mid-run ("Can't assign requested address").
          singleWorker: true,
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
              // The pool inherits the Hyperdrive→pg0 binding from wrangler.jsonc;
              // disable the durable run flush so terminal transitions across the
              // suite don't open real pg connections (connection churn exhausts
              // ephemeral ports and destabilizes workerd). The flush write is
              // verified against the live acdev stack, not the unit suite.
              RUN_FLUSH_DISABLED: '1',
              // Environment-validation routes: a shared HMAC secret so the
              // callback can be exercised, and a deliberately-unreachable Modal
              // URL so the validate dispatch fails fast (we test the run-created
              // + failRun path; the happy dispatch is covered by smoke/E2E).
              MODAL_API_SECRET: 'test-modal-secret',
              MODAL_API_URL: 'http://127.0.0.1:9',
            },
          },
        },
      },
    },
  };
});
