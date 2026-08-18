/**
 * FileDataStore — a JSON-file-backed DataStore for offline field use.
 *
 * Field reality: processing happens at a forest rest house or range
 * forest office, on a laptop WITHOUT internet. Supabase is out; an
 * in-memory demo store loses everything on restart. This store persists
 * the full dataset to a single JSON file (`DATA_FILE`, default
 * `data/store.json`), so a deployment keeps its observations, alerts and
 * audit trail with zero network.
 *
 * Design notes:
 *  - A missing file is SEEDED with the deterministic demo dataset
 *    (buildSeededData), so a fresh checkout boots identically offline.
 *  - Writes are synchronous + atomic (temp file then rename) — the
 *    server is single-process and mutations are already serialized per
 *    request, so there is no write race and a crash can never leave a
 *    half-written file.
 *  - Repository semantics mirror the in-memory mock store exactly
 *    (filters, processed-image first-wins, append-only review log,
 *    alert status history).
 *  - A corrupt data file THROWS with an operator-facing message — the
 *    deployment is told to move the bad file aside, never silently
 *    wiped.
 */
import {
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import type {
  Alert,
  CameraStation,
  Observation,
  Tiger,
} from "@/lib/types";
import type { ReviewRecord } from "@/lib/types/review";
import type {
  AlertFilter,
  BatchRunRecord,
  DataStore,
  ObservationFilter,
  ProcessedImage,
} from "@/lib/data/types";
import { buildSeededData } from "@/lib/data/mock/seed";

/** On-disk shape — plain JSON, no functions, ready to inspect/back up. */
interface FileState {
  tigers: Tiger[];
  stations: CameraStation[];
  observations: Observation[];
  alerts: Alert[];
  processedImages: ProcessedImage[];
  reviews: ReviewRecord[];
  batchRuns: BatchRunRecord[];
}

export function createFileDataStore(
  filePath = resolve(process.cwd(), "data/store.json"),
): DataStore {
  return new FileDataStore(resolve(filePath));
}

function filterObservations(list: Observation[], filter?: ObservationFilter): Observation[] {
  if (!filter) return [...list];
  return list.filter((obs) => {
    if (filter.tigerId && obs.tigerId !== filter.tigerId) return false;
    if (filter.cameraId && obs.cameraId !== filter.cameraId) return false;
    if (filter.species && obs.species !== filter.species) return false;
    if (filter.from && obs.timestamp < filter.from) return false;
    if (filter.to && obs.timestamp > filter.to) return false;
    return true;
  });
}

function filterAlerts(list: Alert[], filter?: AlertFilter): Alert[] {
  if (!filter) return [...list];
  return list.filter((alert) => {
    if (filter.tigerId && alert.tigerId !== filter.tigerId) return false;
    if (filter.status && alert.status !== filter.status) return false;
    if (filter.type && alert.type !== filter.type) return false;
    return true;
  });
}

class FileDataStore implements DataStore {
  private readonly tigerMap = new Map<string, Tiger>();
  private readonly stationMap = new Map<string, CameraStation>();
  private readonly observationList: Observation[] = [];
  private readonly alertList: Alert[] = [];
  private readonly processedMap = new Map<string, ProcessedImage>();
  private readonly reviewList: ReviewRecord[] = [];
  private readonly batchRunMap = new Map<string, BatchRunRecord>();

  constructor(private readonly filePath: string) {
    const loaded = this.load();
    if (loaded) {
      for (const t of loaded.tigers) this.tigerMap.set(t.id, t);
      for (const s of loaded.stations) this.stationMap.set(s.id, s);
      this.observationList.push(...loaded.observations);
      this.alertList.push(...loaded.alerts);
      for (const p of loaded.processedImages) this.processedMap.set(p.imageHash, p);
      this.reviewList.push(...loaded.reviews);
      for (const r of loaded.batchRuns ?? []) this.batchRunMap.set(r.batchId, r);
    } else {
      // Fresh deployment: seed the deterministic demo dataset so the app
      // boots offline with the same story as every other backend.
      const seed = buildSeededData();
      for (const t of seed.tigers) this.tigerMap.set(t.id, t);
      for (const s of seed.stations) this.stationMap.set(s.id, s);
      this.observationList.push(...seed.observations);
      this.alertList.push(...seed.alerts);
      this.reviewList.push(...seed.reviews);
      this.persist();
    }
  }

  /** Read the file; null when it does not exist yet. Throws on corrupt data. */
  private load(): FileState | null {
    try {
      const raw = readFileSync(this.filePath, "utf8");
      const state = JSON.parse(raw) as FileState;
      if (!Array.isArray(state.tigers)) {
        throw new Error("data file is missing its 'tigers' array");
      }
      return state;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new Error(
        `The offline data file "${this.filePath}" could not be read (${(err as Error).message}). ` +
          `Move the file aside to start fresh, or fix it — it will NEVER be silently overwritten.`,
      );
    }
  }

  /** Atomic write: temp file + rename, so a crash never corrupts data. */
  private persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const state: FileState = {
      tigers: [...this.tigerMap.values()],
      stations: [...this.stationMap.values()],
      observations: this.observationList,
      alerts: this.alertList,
      processedImages: [...this.processedMap.values()],
      reviews: this.reviewList,
      batchRuns: [...this.batchRunMap.values()],
    };
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    renameSync(tmp, this.filePath);
  }

  readonly tigers: DataStore["tigers"] = {
    list: async () => [...this.tigerMap.values()],
    getById: async (id) => this.tigerMap.get(id) ?? null,
    upsert: async (tiger) => {
      this.tigerMap.set(tiger.id, tiger);
      this.persist();
      return tiger;
    },
  };

  readonly cameraStations: DataStore["cameraStations"] = {
    list: async () => [...this.stationMap.values()],
    getById: async (id) => this.stationMap.get(id) ?? null,
    upsert: async (station) => {
      this.stationMap.set(station.id, station);
      this.persist();
      return station;
    },
  };

  readonly observations: DataStore["observations"] = {
    list: async (filter) => filterObservations(this.observationList, filter),
    create: async (observation) => {
      this.observationList.push(observation);
      this.persist();
      return observation;
    },
    update: async (id, patch) => {
      const observation = this.observationList.find((o) => o.id === id);
      if (!observation) throw new Error(`Observation not found: ${id}`);
      Object.assign(observation, patch);
      this.persist();
      return observation;
    },
  };

  readonly alerts: DataStore["alerts"] = {
    list: async (filter) => filterAlerts(this.alertList, filter),
    create: async (alert) => {
      this.alertList.push(alert);
      this.persist();
      return alert;
    },
    update: async (id, patch) => {
      const alert = this.alertList.find((a) => a.id === id);
      if (!alert) throw new Error(`Alert not found: ${id}`);
      Object.assign(alert, patch);
      this.persist();
      return alert;
    },
    updateStatus: async (id, status) => {
      const alert = this.alertList.find((a) => a.id === id);
      if (!alert) throw new Error(`Alert not found: ${id}`);
      if (!alert.history || alert.history.length === 0) {
        alert.history = [{ status: alert.status, at: alert.timestamp, by: "engine" }];
      }
      if (alert.status !== status) {
        alert.history.push({
          status,
          at: new Date().toISOString(),
          by: "field reviewer (offline)",
        });
        alert.status = status;
      }
      this.persist();
      return alert;
    },
  };

  readonly processedImages: DataStore["processedImages"] = {
    getByHash: async (imageHash) => this.processedMap.get(imageHash) ?? null,
    create: async (record) => {
      const prior = this.processedMap.get(record.imageHash);
      if (prior) return prior; // first-wins: never overwrite a cached result
      this.processedMap.set(record.imageHash, record);
      this.persist();
      return record;
    },
    updateStation: async (imageHash, cameraStationId) => {
      const record = this.processedMap.get(imageHash);
      if (!record) return null;
      record.cameraStationId = cameraStationId;
      this.persist();
      return record;
    },
  };

  readonly reviews: DataStore["reviews"] = {
    list: async (filter) => {
      const sorted = [...this.reviewList].sort((a, b) =>
        b.reviewTimestamp.localeCompare(a.reviewTimestamp),
      );
      if (!filter) return sorted;
      return sorted.filter((r) => {
        if (filter.observationId && r.observationId !== filter.observationId) return false;
        return true;
      });
    },
    create: async (record) => {
      // Append-only: a re-review creates a NEW record — the history is
      // never rewritten or deduplicated.
      this.reviewList.push(record);
      this.persist();
      return record;
    },
  };

  readonly batchRuns: DataStore["batchRuns"] = {
    get: async (batchId) => this.batchRunMap.get(batchId) ?? null,
    create: async (record) => {
      this.batchRunMap.set(record.batchId, record);
      this.persist();
      return record;
    },
    update: async (batchId, patch) => {
      const prior = this.batchRunMap.get(batchId);
      if (!prior) return null;
      const next = { ...prior, ...patch, batchId: prior.batchId, mode: "real" as const };
      this.batchRunMap.set(batchId, next);
      this.persist();
      return next;
    },
    list: async () =>
      [...this.batchRunMap.values()].sort((a, b) =>
        b.startedAt.localeCompare(a.startedAt),
      ),
  };
}
