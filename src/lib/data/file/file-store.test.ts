import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Alert, Observation, Tiger } from "@/lib/types";
import { createFileDataStore } from "./file-store";

const dir = mkdtempSync(join(tmpdir(), "file-store-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const file = (name: string) => join(dir, name);

function makeTiger(id: string, name: string): Tiger {
  return {
    id,
    name,
    sex: "unknown",
    status: "active",
    firstSeen: "2026-01-01T00:00:00Z",
    lastSeen: "2026-08-01T00:00:00Z",
    confidence: 0.9,
  };
}

function makeObservation(id: string, tigerId: string): Observation {
  return {
    id,
    tigerId,
    cameraId: "CAM-01",
    timestamp: "2026-08-10T03:00:00Z",
    latitude: 21.71,
    longitude: 79.29,
    confidence: 0.95,
    visualSimilarity: 0.9,
    species: "tiger",
    reviewed: true,
    reviewRequired: false,
  };
}

describe("FileDataStore", () => {
  it("seeds a fresh file with the deterministic demo dataset", async () => {
    const path = file("fresh.json");
    const store = createFileDataStore(path);
    const tigers = await store.tigers.list();
    expect(tigers.length).toBeGreaterThanOrEqual(6);
    expect((await store.observations.list()).length).toBeGreaterThan(100);
    // The seed is persisted to disk immediately.
    const onDisk = JSON.parse(readFileSync(path, "utf8"));
    expect(onDisk.tigers.length).toBe(tigers.length);
  });

  it("persists tiger upserts across a reload", async () => {
    const path = file("tigers.json");
    const a = createFileDataStore(path);
    await a.tigers.upsert(makeTiger("T-F1", "File Tiger"));
    expect((await a.tigers.getById("T-F1"))?.name).toBe("File Tiger");

    const b = createFileDataStore(path); // reload from disk
    expect((await b.tigers.getById("T-F1"))?.name).toBe("File Tiger");
  });

  it("persists observation create + update across a reload", async () => {
    const path = file("obs.json");
    const a = createFileDataStore(path);
    const obs = makeObservation("OBS-F1", "T-001");
    await a.observations.create(obs);
    await a.observations.update("OBS-F1", { confidence: 0.5 });

    const b = createFileDataStore(path);
    const loaded = (await b.observations.list({ tigerId: "T-001" })).find(
      (o) => o.id === "OBS-F1",
    );
    expect(loaded?.confidence).toBe(0.5);
  });

  it("applies observation filters like the mock store", async () => {
    const path = file("filters.json");
    const a = createFileDataStore(path);
    await a.observations.create(makeObservation("OBS-A", "T-002"));
    await a.observations.create({
      ...makeObservation("OBS-B", "T-003"),
      timestamp: "2026-06-01T00:00:00Z",
    });
    const b = createFileDataStore(path);
    expect((await b.observations.list({ tigerId: "T-002" })).some((o) => o.id === "OBS-A")).toBe(true);
    expect((await b.observations.list({ from: "2026-07-01T00:00:00Z" })).some((o) => o.id === "OBS-B")).toBe(false);
  });

  it("persists alert status changes with a history trail", async () => {
    const path = file("alerts.json");
    const a = createFileDataStore(path);
    const alert: Alert = {
      id: "ALR-F1",
      tigerId: "T-001",
      type: "new_station",
      severity: "low",
      description: "test alert",
      timestamp: "2026-08-10T03:00:00Z",
      confidence: 0.8,
      status: "open",
      stationId: "CAM-02",
    };
    await a.alerts.create(alert);
    await a.alerts.updateStatus("ALR-F1", "acknowledged");

    const b = createFileDataStore(path);
    const loaded = (await b.alerts.list({ status: "acknowledged" })).find(
      (al) => al.id === "ALR-F1",
    )!;
    expect(loaded.status).toBe("acknowledged");
    expect(loaded.history?.length).toBeGreaterThanOrEqual(2);
    expect(loaded.history?.at(-1)?.status).toBe("acknowledged");
  });

  it("keeps processed-image first-wins across a reload", async () => {
    const path = file("processed.json");
    const a = createFileDataStore(path);
    const record = {
      imageHash: "abc123",
      cameraStationId: null,
      captureTimestamp: "2026-08-10T03:00:00Z",
      processingStatus: "processed" as const,
      result: { verdict: "tiger" },
    };
    await a.processedImages.create(record);
    await a.processedImages.create({ ...record, result: { verdict: "no_tiger" } });
    expect((await a.processedImages.getByHash("abc123"))?.result).toEqual({ verdict: "tiger" });

    const b = createFileDataStore(path);
    expect((await b.processedImages.getByHash("abc123"))?.result).toEqual({ verdict: "tiger" });
  });

  it("keeps the review log append-only across a reload", async () => {
    const path = file("reviews.json");
    const a = createFileDataStore(path);
    const first = await a.reviews.list();
    await a.reviews.create({
      id: "REV-F1",
      observationId: "OBS-F1",
      detectionId: null,
      originalAiTigerId: "T-001",
      originalAiSimilarity: 0.8,
      originalAiStatus: "possible",
      humanAction: "CONFIRM",
      humanSelectedTigerId: "T-001",
      finalStatus: "confirmed",
      reviewTimestamp: "2099-01-01T00:00:00Z",
      reviewerId: "offline-test",
      reason: "test",
    });
    const b = createFileDataStore(path);
    const list = await b.reviews.list();
    expect(list).toHaveLength(first.length + 1);
    expect(list[0].id).toBe("REV-F1"); // newest first
  });

  it("throws an operator-facing error on a corrupt data file", async () => {
    const path = file("corrupt.json");
    writeFileSync(path, "{ not json !!!");
    expect(() => createFileDataStore(path)).toThrow(/could not be read/);
    expect(() => createFileDataStore(path)).toThrow(/never be silently overwritten/i);
  });
});
