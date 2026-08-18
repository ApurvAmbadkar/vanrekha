/**
 * Recent batch runs (in-memory, per server process).
 *
 * Seeded with fixed simulated entries so the page has history on first
 * load; completed live batches (demo or real) are prepended. The seeded
 * entries are simulated records — never claimed to be real processing.
 */
import type { BatchRunRecord } from "./types";

const SEEDED_RUNS: BatchRunRecord[] = [
  {
    batchId: "BATCH-DEMO-38421",
    mode: "demo",
    label: "Pench demo camera-trap dataset",
    startedAt: "2026-08-16T06:10:00.000Z",
    images: 38_421,
    detections: 4_120,
    alerts: 6,
    status: "completed",
    simulated: true,
  },
  {
    batchId: "BATCH-004",
    mode: "demo",
    label: "Pench demo camera-trap dataset",
    startedAt: "2026-08-15T09:00:00.000Z",
    images: 38_421,
    detections: 4_120,
    alerts: 6,
    status: "completed",
    simulated: true,
  },
  {
    batchId: "BATCH-003",
    mode: "demo",
    label: "Pench demo camera-trap dataset",
    startedAt: "2026-08-14T09:00:00.000Z",
    images: 2_104,
    detections: 221,
    alerts: 3,
    status: "completed",
    simulated: true,
  },
  {
    batchId: "BATCH-002",
    mode: "demo",
    label: "Pench demo camera-trap dataset",
    startedAt: "2026-08-12T09:00:00.000Z",
    images: 1_240,
    detections: 98,
    alerts: 1,
    status: "completed",
    simulated: true,
  },
];

let runs: BatchRunRecord[] = [...SEEDED_RUNS];

export function listBatchRuns(): BatchRunRecord[] {
  return [...runs];
}

export function recordBatchRun(run: BatchRunRecord): void {
  runs = [run, ...runs.filter((r) => r.batchId !== run.batchId)].slice(0, 20);
}

export function resetBatchHistory(): void {
  runs = [...SEEDED_RUNS];
}
