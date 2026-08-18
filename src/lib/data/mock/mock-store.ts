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
  ReviewFilter,
} from "@/lib/data/types";

/**
 * In-memory mock data store.
 *
 * Part 1: repositories exist and return empty results so the app boots.
 * Part 2 seeds this store with the demo dataset (stations, tigers,
 * observations, alerts). Later, Supabase replaces this implementation —
 * nothing else in the app needs to change.
 */

const tigers = new Map<string, Tiger>();
const stations = new Map<string, CameraStation>();
const observations: Observation[] = [];
const alerts: Alert[] = [];
/** Processed-image cache keyed by content hash (P1 image dedup). */
const processedImages = new Map<string, ProcessedImage>();
/** Append-only human-review decision log (P1 audit trail). */
const reviews: ReviewRecord[] = [];
/** Persisted real batch-run status (mock: in-memory per server process). */
const batchRuns = new Map<string, BatchRunRecord>();

/** Clear all in-memory data (used before seeding and on HMR re-seed). */
export function resetMockStore(): void {
  tigers.clear();
  stations.clear();
  observations.length = 0;
  alerts.length = 0;
  processedImages.clear();
  reviews.length = 0;
  batchRuns.clear();
}

/** Replace the entire store contents in one synchronous step. */
export function loadMockStore(dataset: {
  tigers: Tiger[];
  stations: CameraStation[];
  observations: Observation[];
  alerts: Alert[];
  /** Optional pre-seeded decision history (demo audit trail). */
  reviews?: ReviewRecord[];
}): void {
  resetMockStore();
  for (const tiger of dataset.tigers) tigers.set(tiger.id, tiger);
  for (const station of dataset.stations) stations.set(station.id, station);
  observations.push(...dataset.observations);
  alerts.push(...dataset.alerts);
  reviews.push(...(dataset.reviews ?? []));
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

export const mockDataStore: DataStore = {
  tigers: {
    async list() {
      return [...tigers.values()];
    },
    async getById(id) {
      return tigers.get(id) ?? null;
    },
    async upsert(tiger) {
      tigers.set(tiger.id, tiger);
      return tiger;
    },
  },
  cameraStations: {
    async list() {
      return [...stations.values()];
    },
    async getById(id) {
      return stations.get(id) ?? null;
    },
    async upsert(station) {
      stations.set(station.id, station);
      return station;
    },
  },
  observations: {
    async list(filter) {
      return filterObservations(observations, filter);
    },
    async create(observation) {
      observations.push(observation);
      return observation;
    },
    async update(id, patch) {
      const observation = observations.find((o) => o.id === id);
      if (!observation) throw new Error(`Observation not found: ${id}`);
      Object.assign(observation, patch);
      return observation;
    },
  },
  alerts: {
    async list(filter) {
      return filterAlerts(alerts, filter);
    },
    async create(alert) {
      alerts.push(alert);
      return alert;
    },
    async update(id, patch) {
      const alert = alerts.find((a) => a.id === id);
      if (!alert) throw new Error(`Alert not found: ${id}`);
      Object.assign(alert, patch);
      return alert;
    },
    async updateStatus(id, status) {
      const alert = alerts.find((a) => a.id === id);
      if (!alert) throw new Error(`Alert not found: ${id}`);
      // Seed the trail from creation when it isn't present (legacy alerts).
      if (!alert.history || alert.history.length === 0) {
        alert.history = [
          { status: alert.status, at: alert.timestamp, by: "engine" },
        ];
      }
      if (alert.status !== status) {
        alert.history.push({
          status,
          at: new Date().toISOString(),
          by: "demo reviewer (simulated)",
        });
        alert.status = status;
      }
      return alert;
    },
  },
  processedImages: {
    async getByHash(imageHash) {
      return processedImages.get(imageHash) ?? null;
    },
    async create(record) {
      const prior = processedImages.get(record.imageHash);
      if (prior) return prior; // first-wins: never overwrite a cached result
      processedImages.set(record.imageHash, record);
      return record;
    },
    async updateStation(imageHash, cameraStationId) {
      const record = processedImages.get(imageHash);
      if (!record) return null;
      record.cameraStationId = cameraStationId;
      return record;
    },
  },
  reviews: {
    async list(filter?: ReviewFilter) {
      // Newest decision first — mirrors the Supabase store ordering.
      const sorted = [...reviews].sort((a, b) =>
        b.reviewTimestamp.localeCompare(a.reviewTimestamp),
      );
      if (!filter) return sorted;
      return sorted.filter((r) => {
        if (filter.observationId && r.observationId !== filter.observationId) return false;
        return true;
      });
    },
    async create(record) {
      // Append-only: a re-review creates a NEW record — the history is
      // never rewritten or deduplicated.
      reviews.push(record);
      return record;
    },
  },
  batchRuns: {
    async get(batchId) {
      return batchRuns.get(batchId) ?? null;
    },
    async create(record) {
      batchRuns.set(record.batchId, record);
      return record;
    },
    async update(batchId, patch) {
      const prior = batchRuns.get(batchId);
      if (!prior) return null;
      const next = { ...prior, ...patch, batchId: prior.batchId, mode: "real" as const };
      batchRuns.set(batchId, next);
      return next;
    },
    async list() {
      // Newest first — the UI shows the most recent run on top.
      return [...batchRuns.values()].sort((a, b) =>
        b.startedAt.localeCompare(a.startedAt),
      );
    },
  },
};
