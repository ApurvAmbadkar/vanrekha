import { afterEach, describe, expect, it, vi } from "vitest";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.resetModules();
});

describe("data store composition root", () => {
  it("defaults to the seeded mock store", async () => {
    delete process.env.DATA_STORE;
    const { store } = await import("@/lib/data");
    const tigers = await store.tigers.list();
    const stations = await store.cameraStations.list();
    // Part 2 seed: 6 tigers, 30 stations.
    expect(tigers.length).toBe(6);
    expect(stations.length).toBe(30);
  });

  it("throws a helpful error when supabase env vars are missing", async () => {
    process.env.DATA_STORE = "supabase";
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await expect(import("@/lib/data")).rejects.toThrow(/SUPABASE_URL/);
  });
});
