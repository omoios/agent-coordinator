import { describe, it, expect } from "vitest";
import { MemoryRepository } from "../../src/lib/record/memory-repository";
import type { RecordBase } from "../../src/lib/record/repository";

interface TestRecord extends RecordBase {
  value: number;
}

const mk = (id: string, tenantId: string, value: number): TestRecord => ({
  id,
  tenantId,
  value,
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const T_A = "tenant-alpha";
const T_B = "tenant-beta";

const A_RECORDS: TestRecord[] = [
  mk("a-1", T_A, 10),
  mk("a-2", T_A, 20),
  mk("a-3", T_A, 30),
];

const B_RECORDS: TestRecord[] = [
  mk("b-1", T_B, 100),
  mk("b-2", T_B, 200),
];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("MemoryRepository", () => {
  it("put + get round-trip", async () => {
    const repo = new MemoryRepository<TestRecord>();
    const record = mk("r1", T_A, 42);

    await repo.put(record);
    const got = await repo.get(T_A, "r1");

    expect(got).not.toBeNull();
    expect(got!.id).toBe("r1");
    expect(got!.tenantId).toBe(T_A);
    expect(got!.value).toBe(42);
  });

  it("get returns null for missing record", async () => {
    const repo = new MemoryRepository<TestRecord>();
    expect(await repo.get(T_A, "does-not-exist")).toBeNull();
  });

  it("get is tenant-scoped (B cannot read A)", async () => {
    const repo = new MemoryRepository<TestRecord>();
    await repo.put(mk("shared-id", T_A, 1));

    // Same id but different tenant — must NOT find tenant A's record.
    expect(await repo.get(T_B, "shared-id")).toBeNull();
  });

  it("query scoped to tenant (B sees zero of A's records)", async () => {
    const repo = new MemoryRepository<TestRecord>();

    for (const r of A_RECORDS) await repo.put(r);
    for (const r of B_RECORDS) await repo.put(r);

    const aResults = await repo.query(T_A, () => true);
    expect(aResults).toHaveLength(3);

    const bResults = await repo.query(T_B, () => true);
    expect(bResults).toHaveLength(2);
  });

  it("query filter works within a tenant", async () => {
    const repo = new MemoryRepository<TestRecord>();

    for (const r of A_RECORDS) await repo.put(r);

    const filtered = await repo.query(T_A, (r) => r.value > 15);
    expect(filtered).toHaveLength(2);
    expect(filtered.every((r) => r.value > 15)).toBe(true);
  });

  it("put replaces an existing record with the same key", async () => {
    const repo = new MemoryRepository<TestRecord>();
    await repo.put(mk("r1", T_A, 1));
    await repo.put(mk("r1", T_A, 999));

    const got = await repo.get(T_A, "r1");
    expect(got!.value).toBe(999);
  });

  it("transaction commits writes when fn succeeds", async () => {
    const repo = new MemoryRepository<TestRecord>();

    await repo.transaction(async () => {
      await repo.put(mk("tx-1", T_A, 7));
      await repo.put(mk("tx-2", T_A, 8));
    });

    expect(await repo.get(T_A, "tx-1")).not.toBeNull();
    expect(await repo.get(T_A, "tx-2")).not.toBeNull();
  });

  it("transaction that throws rolls back (no partial write)", async () => {
    const repo = new MemoryRepository<TestRecord>();

    // Write an initial record.
    await repo.put(mk("stable", T_A, 0));

    // Run a transaction that writes one record, then throws.
    await expect(
      repo.transaction(async () => {
        await repo.put(mk("doomed", T_A, 1));
        // Also write a second record before throwing — must both roll back.
        await repo.put(mk("doomed-too", T_A, 2));
        throw new Error("rollback!");
      }),
    ).rejects.toThrow("rollback!");

    // The pre-transaction record is still there.
    expect(await repo.get(T_A, "stable")).not.toBeNull();
    expect((await repo.get(T_A, "stable"))!.value).toBe(0);

    // Records written inside the failed transaction are gone.
    expect(await repo.get(T_A, "doomed")).toBeNull();
    expect(await repo.get(T_A, "doomed-too")).toBeNull();
  });
});
