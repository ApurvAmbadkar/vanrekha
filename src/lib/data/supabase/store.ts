import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AlertFilter,
  BatchRunRecord,
  DataStore,
  ObservationFilter,
  ProcessedImage,
  ReviewFilter,
} from "@/lib/data/types";
import type { ReviewRecord } from "@/lib/types/review";
import type {
  Alert,
  CameraStation,
  Observation,
  Tiger,
} from "@/lib/types";
import {
  alertToRow,
  observationToRow,
  partialAlertToRow,
  partialObservationToRow,
  processedImageToRow,
  reviewRecordToRow,
  rowToAlert,
  rowToObservation,
  rowToProcessedImage,
  rowToReviewRecord,
  rowToStation,
  rowToTiger,
  stationToRow,
  tigerToRow,
} from "./mappers";

/**
 * Supabase-backed data store.
 *
 * Implements the exact same repository interfaces as the in-memory mock
 * store (src/lib/data/mock) — swap one for the other at the composition
 * root (src/lib/data/index.ts) and nothing else in the app changes.
 *
 * Requires the tables from supabase/migrations/0001_init.sql.
 */
export function createSupabaseDataStore(client: SupabaseClient): DataStore {
  const tigers = {
    async list(): Promise<Tiger[]> {
      const { data, error } = await client
        .from("tigers")
        .select("*")
        .order("id", { ascending: true });
      if (error) throw error;
      return (data ?? []).map(rowToTiger);
    },
    async getById(id: string): Promise<Tiger | null> {
      const { data, error } = await client
        .from("tigers")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      return data ? rowToTiger(data) : null;
    },
    async upsert(tiger: Tiger): Promise<Tiger> {
      const { data, error } = await client
        .from("tigers")
        .upsert(tigerToRow(tiger), { onConflict: "id" })
        .select()
        .single();
      if (error) throw error;
      return rowToTiger(data);
    },
  };

  const cameraStations = {
    async list(): Promise<CameraStation[]> {
      const { data, error } = await client
        .from("camera_stations")
        .select("*")
        .order("id", { ascending: true });
      if (error) throw error;
      return (data ?? []).map(rowToStation);
    },
    async getById(id: string): Promise<CameraStation | null> {
      const { data, error } = await client
        .from("camera_stations")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      return data ? rowToStation(data) : null;
    },
    async upsert(station: CameraStation): Promise<CameraStation> {
      const { data, error } = await client
        .from("camera_stations")
        .upsert(stationToRow(station), { onConflict: "id" })
        .select()
        .single();
      if (error) throw error;
      return rowToStation(data);
    },
  };

  const observations = {
    async list(filter?: ObservationFilter): Promise<Observation[]> {
      let query = client
        .from("observations")
        .select("*")
        .order("timestamp", { ascending: false });
      if (filter?.tigerId) query = query.eq("tiger_id", filter.tigerId);
      if (filter?.cameraId) query = query.eq("camera_id", filter.cameraId);
      if (filter?.species) query = query.eq("species", filter.species);
      if (filter?.from) query = query.gte("timestamp", filter.from);
      if (filter?.to) query = query.lte("timestamp", filter.to);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []).map(rowToObservation);
    },
    async create(observation: Observation): Promise<Observation> {
      const { data, error } = await client
        .from("observations")
        .insert(observationToRow(observation))
        .select()
        .single();
      if (error) throw error;
      return rowToObservation(data);
    },
    async update(id: string, patch: Partial<Observation>): Promise<Observation> {
      const { data, error } = await client
        .from("observations")
        .update(partialObservationToRow(patch))
        .eq("id", id)
        .select()
        .single();
      if (error) throw error;
      return rowToObservation(data);
    },
  };

  const alerts = {
    async list(filter?: AlertFilter): Promise<Alert[]> {
      let query = client
        .from("alerts")
        .select("*")
        .order("timestamp", { ascending: false });
      if (filter?.tigerId) query = query.eq("tiger_id", filter.tigerId);
      if (filter?.status) query = query.eq("status", filter.status);
      if (filter?.type) query = query.eq("type", filter.type);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []).map(rowToAlert);
    },
    async create(alert: Alert): Promise<Alert> {
      const { data, error } = await client
        .from("alerts")
        .insert(alertToRow(alert))
        .select()
        .single();
      if (error) throw error;
      return rowToAlert(data);
    },
    async update(id: string, patch: Partial<Alert>): Promise<Alert> {
      const { data, error } = await client
        .from("alerts")
        .update(partialAlertToRow(patch))
        .eq("id", id)
        .select()
        .single();
      if (error) throw error;
      return rowToAlert(data);
    },
    async updateStatus(id: string, status: Alert["status"]): Promise<Alert> {
      // Merge into the existing history trail rather than overwriting it.
      const { data: current } = await client
        .from("alerts")
        .select("*")
        .eq("id", id)
        .single();
      const alert = rowToAlert(current);
      const history = [...(alert.history ?? [])];
      if (history.length === 0) {
        history.push({ status: alert.status, at: alert.timestamp, by: "engine" });
      }
      if (alert.status !== status) {
        history.push({
          status,
          at: new Date().toISOString(),
          by: "demo reviewer (simulated)",
        });
      }
      const { data, error } = await client
        .from("alerts")
        .update({ status, history })
        .eq("id", id)
        .select()
        .single();
      if (error) throw error;
      return rowToAlert(data);
    },
  };

  const processedImages = {
    async getByHash(imageHash: string): Promise<ProcessedImage | null> {
      const { data, error } = await client
        .from("processed_images")
        .select("*")
        .eq("image_hash", imageHash)
        .maybeSingle();
      if (error) throw error;
      return data ? rowToProcessedImage(data) : null;
    },
    async create(record: ProcessedImage): Promise<ProcessedImage> {
      // First-wins: an existing hash keeps its original cached result.
      const existing = await this.getByHash(record.imageHash);
      if (existing) return existing;
      const { data, error } = await client
        .from("processed_images")
        .insert(processedImageToRow(record))
        .select()
        .single();
      if (error) throw error;
      return rowToProcessedImage(data);
    },
    async updateStation(
      imageHash: string,
      cameraStationId: string,
    ): Promise<ProcessedImage | null> {
      const { data, error } = await client
        .from("processed_images")
        .update({ camera_station_id: cameraStationId })
        .eq("image_hash", imageHash)
        .select()
        .single();
      if (error) throw error;
      return data ? rowToProcessedImage(data) : null;
    },
  };

  const reviews = {
    async list(filter?: ReviewFilter): Promise<ReviewRecord[]> {
      let query = client
        .from("review_records")
        .select("*")
        .order("review_timestamp", { ascending: false });
      if (filter?.observationId) query = query.eq("observation_id", filter.observationId);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []).map(rowToReviewRecord);
    },
    async create(record: ReviewRecord): Promise<ReviewRecord> {
      // Append-only: each review is a new row — history is never rewritten.
      const { data, error } = await client
        .from("review_records")
        .insert(reviewRecordToRow(record))
        .select()
        .single();
      if (error) throw error;
      return rowToReviewRecord(data);
    },
  };

  // Batch-run status needs a `batch_runs` table (see
  // supabase/migrations/0001_init.sql). Until that migration is applied
  // to the project, these calls fall back to in-memory so REAL
  // processing never crashes — the honesty note in the UI reflects the
  // store actually in use.
  const inMemoryBatchRuns = new Map<string, BatchRunRecord>();
  let batchRunsFallbackLogged = false;
  const noteFallback = () => {
    if (batchRunsFallbackLogged) return;
    batchRunsFallbackLogged = true;
    console.warn(
      "[batchRuns] Supabase table not available — run status is kept in memory for this process. " +
        "Apply the batch_runs migration for persistent resumability.",
    );
  };
  const batchRuns = {
    async get(batchId: string): Promise<BatchRunRecord | null> {
      const { data, error } = await client
        .from("batch_runs")
        .select("*")
        .eq("batch_id", batchId)
        .maybeSingle();
      if (error) {
        noteFallback();
        return inMemoryBatchRuns.get(batchId) ?? null;
      }
      return data ? rowToBatchRun(data) : null;
    },
    async create(record: BatchRunRecord): Promise<BatchRunRecord> {
      const { error } = await client.from("batch_runs").insert(batchRunToRow(record));
      if (error) {
        noteFallback();
        inMemoryBatchRuns.set(record.batchId, record);
      }
      return record;
    },
    async update(
      batchId: string,
      patch: Partial<BatchRunRecord>,
    ): Promise<BatchRunRecord | null> {
      const prior = inMemoryBatchRuns.get(batchId) ?? (await this.get(batchId));
      if (!prior) return null;
      const next: BatchRunRecord = { ...prior, ...patch, batchId, mode: "real" };
      const { error } = await client
        .from("batch_runs")
        .upsert(batchRunToRow(next), { onConflict: "batch_id" });
      if (error) {
        noteFallback();
        inMemoryBatchRuns.set(batchId, next);
      }
      return next;
    },
    async list(): Promise<BatchRunRecord[]> {
      const { data, error } = await client
        .from("batch_runs")
        .select("*")
        .order("started_at", { ascending: false });
      if (error) {
        noteFallback();
        return [...inMemoryBatchRuns.values()].sort((a, b) =>
          b.startedAt.localeCompare(a.startedAt),
        );
      }
      return (data ?? []).map(rowToBatchRun);
    },
  };

  return { tigers, cameraStations, observations, alerts, processedImages, reviews, batchRuns };
}

/* ------------------------------------------------------------------ */
/* batch_runs row mapping                                             */
/* ------------------------------------------------------------------ */

interface BatchRunRow {
  batch_id: string;
  label: string;
  started_at: string;
  updated_at: string;
  status: BatchRunRecord["status"];
  images_total: number;
  images_done: number;
  images_succeeded: number;
  images_failed: number;
  images_deduped: number;
  detections: number;
  observations_created: number;
  alerts: number;
  errors: BatchRunRecord["errors"];
}

function batchRunToRow(r: BatchRunRecord): BatchRunRow {
  return {
    batch_id: r.batchId,
    label: r.label,
    started_at: r.startedAt,
    updated_at: r.updatedAt,
    status: r.status,
    images_total: r.imagesTotal,
    images_done: r.imagesDone,
    images_succeeded: r.imagesSucceeded,
    images_failed: r.imagesFailed,
    images_deduped: r.imagesDeduped,
    detections: r.detections,
    observations_created: r.observationsCreated,
    alerts: r.alerts,
    errors: r.errors,
  };
}

function rowToBatchRun(row: BatchRunRow): BatchRunRecord {
  return {
    batchId: row.batch_id,
    mode: "real",
    label: row.label,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    status: row.status,
    imagesTotal: row.images_total,
    imagesDone: row.images_done,
    imagesSucceeded: row.images_succeeded,
    imagesFailed: row.images_failed,
    imagesDeduped: row.images_deduped,
    detections: row.detections,
    observationsCreated: row.observations_created,
    alerts: row.alerts,
    errors: row.errors ?? [],
  };
}
