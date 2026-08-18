import { describe, expect, it } from "vitest";
import { DB_UNAVAILABLE_MESSAGE, withPersistence } from "./persist";

describe("withPersistence (P1 failure handling)", () => {
  it("resolves normally when the store succeeds (mock mode is untouched)", async () => {
    await expect(
      withPersistence(async () => ({ observationId: "OBS-1", duplicate: false })),
    ).resolves.toEqual({ observationId: "OBS-1", duplicate: false });
  });

  it("maps a store failure to the honest 'database unavailable' message", async () => {
    await expect(
      withPersistence(async () => {
        throw new Error("fetch failed: connection refused");
      }),
    ).rejects.toThrow(DB_UNAVAILABLE_MESSAGE);
  });

  it("does not double-wrap an already-mapped failure", async () => {
    await expect(
      withPersistence(async () => {
        throw new Error(DB_UNAVAILABLE_MESSAGE);
      }),
    ).rejects.toThrow(DB_UNAVAILABLE_MESSAGE);
  });

  it("never reports success when the write failed", async () => {
    const outcome = await withPersistence(async () => {
      throw new Error("network error");
    }).then(
      () => "resolved",
      () => "rejected",
    );
    expect(outcome).toBe("rejected");
  });
});
