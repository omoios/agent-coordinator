import { describe, it, expect, vi } from 'vitest';

// Mock the cron handler so this test isolates the WIRING (default-export
// `scheduled` → handleRepoImageCron) from the handler's D1/Modal data deps.
// The real handler is exercised by smoke/E2E against a deployed env.
const cronCalls: Array<{ cron: string | undefined }> = [];
vi.mock('../src/cron/repo-image-build', () => ({
  handleRepoImageCron: vi.fn(async (controller: ScheduledController) => {
    cronCalls.push({ cron: controller.cron });
  }),
}));

// Imported AFTER the mock so the default export closes over the mocked handler.
import worker from '../src/index';

describe('scheduled handler wiring', () => {
  it('exposes a scheduled handler on the default export', () => {
    expect(typeof worker.scheduled).toBe('function');
  });

  it('routes a scheduled invocation to handleRepoImageCron', async () => {
    const waited: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => {
        waited.push(p);
      },
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;

    const controller = {
      scheduledTime: Date.now(),
      cron: '0 2 * * *',
      noRetry: () => {},
    } as unknown as ScheduledController;

    worker.scheduled!(controller, {} as never, ctx);

    // The handler runs via ctx.waitUntil — drain it.
    expect(waited.length).toBe(1);
    await Promise.all(waited);

    expect(cronCalls).toHaveLength(1);
    expect(cronCalls[0]?.cron).toBe('0 2 * * *');
  });
});
