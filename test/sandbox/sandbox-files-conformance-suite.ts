/**
 * Shared SandboxFiles conformance suite — the behavioural contract every
 * SandboxFiles adapter (FakeSandboxFiles, LocalProcessProvider, …) must satisfy.
 *
 * Extracted into a (non-`.test`) helper so both lanes can import it without
 * re-running each other's invocations. One bar, every adapter.
 */
import { describe, it, expect } from "vitest";
import type { SandboxFiles } from "../../src/lib/sandbox/sandbox-files";
import type { SandboxHandle } from "../../src/lib/sandbox/provider";

export function runSandboxFilesConformance(
  label: string,
  ctx: {
    make: () => SandboxFiles;
    handle: (id: string) => SandboxHandle;
  },
): void {
  describe(`SandboxFiles conformance — ${label}`, () => {
    it("put → get round-trip", async () => {
      const files = ctx.make();
      const id = crypto.randomUUID();
      const h = ctx.handle(id);

      await files.putFile(h, "greeting.txt", "hello world");
      await expect(files.getFile(h, "greeting.txt")).resolves.toBe("hello world");
    });

    it("get of missing path → null", async () => {
      const files = ctx.make();
      const id = crypto.randomUUID();
      const h = ctx.handle(id);

      await expect(files.getFile(h, "nope.txt")).resolves.toBeNull();
    });

    it("overwrite replaces content", async () => {
      const files = ctx.make();
      const id = crypto.randomUUID();
      const h = ctx.handle(id);

      await files.putFile(h, "data.env", "VERSION=1");
      await files.putFile(h, "data.env", "VERSION=2");
      await expect(files.getFile(h, "data.env")).resolves.toBe("VERSION=2");
    });

    it("put rejects absolute path", async () => {
      const files = ctx.make();
      const id = crypto.randomUUID();
      const h = ctx.handle(id);

      await expect(files.putFile(h, "/etc/passwd", "evil")).rejects.toThrow();
    });

    it("put rejects path with ../ segment", async () => {
      const files = ctx.make();
      const id = crypto.randomUUID();
      const h = ctx.handle(id);

      await expect(files.putFile(h, "../outside.txt", "evil")).rejects.toThrow();
    });

    it("put rejects path with backslash-..", async () => {
      const files = ctx.make();
      const id = crypto.randomUUID();
      const h = ctx.handle(id);

      await expect(files.putFile(h, "a\\..\\b.txt", "evil")).rejects.toThrow();
    });

    it("get rejects absolute path", async () => {
      const files = ctx.make();
      const id = crypto.randomUUID();
      const h = ctx.handle(id);

      await expect(files.getFile(h, "/etc/passwd")).rejects.toThrow();
    });

    it("get rejects path with ../ segment", async () => {
      const files = ctx.make();
      const id = crypto.randomUUID();
      const h = ctx.handle(id);

      await expect(files.getFile(h, "../outside.txt")).rejects.toThrow();
    });

    it("get rejects path with backslash-..", async () => {
      const files = ctx.make();
      const id = crypto.randomUUID();
      const h = ctx.handle(id);

      await expect(files.getFile(h, "a\\..\\b.txt")).rejects.toThrow();
    });

    it("sandbox isolation: different sandboxes have separate stores", async () => {
      const files = ctx.make();
      const idA = crypto.randomUUID();
      const idB = crypto.randomUUID();

      await files.putFile(ctx.handle(idA), "shared-key", "value-a");
      await expect(files.getFile(ctx.handle(idB), "shared-key")).resolves.toBeNull();
    });
  });
}
