"use client";

import { useState } from "react";
import Link from "next/link";
import type { BatchRunRecord as PersistedRun } from "@/lib/data/types";
import type { BatchRunRecord } from "@/lib/batch/types";
import { surfaceClass } from "@/components/ui/Surface";
import { CheckCircleIcon, ClockIcon, XCircleIcon } from "@/components/ui/icons";
import { formatDateTime } from "@/lib/utils/time";

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

interface ProcessingRunsProps {
  initialRuns: BatchRunRecord[];
  /** Rich persisted records for REAL runs (real counts, no fabrication). */
  realDetails: Record<string, PersistedRun>;
}

/**
 * Runs history — the LIST stays compact (run number, label, date, status);
 * clicking a run opens its detail panel. Every number shown is a number
 * that was actually recorded: real runs show their persisted counters
 * (images, succeeded / failed / deduped, detections, observations,
 * alerts); demo runs show the counts their simulation recorded. Nothing
 * is extrapolated or fabricated.
 */
export default function ProcessingRuns({ initialRuns, realDetails }: ProcessingRunsProps) {
  const [selectedId, setSelectedId] = useState(initialRuns[0]?.batchId ?? null);
  const selected = initialRuns.find((r) => r.batchId === selectedId) ?? null;

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
      {/* Run list */}
      <div className={surfaceClass("resting", "p-5")}>
        <div className="flex items-center justify-between">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
            Run History
          </p>
          <span className="text-[11px] text-ink-faint">
            {initialRuns.length} runs recorded
          </span>
        </div>

        <div className="mt-3 flex flex-col gap-2">
          {initialRuns.map((r, i) => {
            const isSelected = r.batchId === selectedId;
            return (
              <button
                key={r.batchId}
                type="button"
                onClick={() => setSelectedId(r.batchId)}
                aria-pressed={isSelected}
                className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2.5 text-left text-xs transition ${
                  isSelected
                    ? "border-accent/40 bg-accent/8 text-ink"
                    : "border-edge bg-forest text-ink-muted hover:border-edge hover:bg-surface-2 hover:text-ink"
                }`}
              >
                <span className="data font-semibold text-ink">
                  #{String(initialRuns.length - i).padStart(3, "0")}
                </span>
                <span className="data text-ink-faint">{r.batchId}</span>
                <span className="text-ink-muted">{formatDateTime(r.startedAt)}</span>
                {r.simulated ? (
                  <span className="rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-[10px] font-semibold text-warn">
                    simulated
                  </span>
                ) : (
                  <span className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent">
                    real
                  </span>
                )}
                <span
                  className={`ml-auto inline-flex items-center gap-1 font-semibold ${
                    r.status === "completed" ? "text-accent" : "text-danger"
                  }`}
                >
                  {r.status === "completed" ? (
                    <CheckCircleIcon size={13} />
                  ) : (
                    <XCircleIcon size={13} />
                  )}
                  {r.status.toUpperCase()}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Detail panel */}
      <div className={surfaceClass("raised", "self-start p-5")}>
        {selected ? (
          <RunDetail run={selected} persisted={realDetails[selected.batchId] ?? null} />
        ) : (
          <p className="text-xs text-ink-faint">Select a run to see its detail.</p>
        )}
      </div>
    </div>
  );
}

function RunDetail({
  run,
  persisted,
}: {
  run: BatchRunRecord;
  persisted: PersistedRun | null;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-faint">
          {run.simulated ? "Simulated run" : "Real processing run"}
        </p>
        <p className="mt-0.5 text-xs text-ink-muted">{run.label}</p>
      </div>

      <div className="flex items-center gap-2 text-xs text-ink-muted">
        <ClockIcon size={13} className="text-ink-faint" />
        <span>
          Started <span className="data text-ink">{formatDateTime(run.startedAt)}</span>
        </span>
      </div>

      {/* Real runs: the persisted counters are the truth */}
      {persisted ? (
        <div className="flex flex-col gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
              Input
            </p>
            <dl className="mt-1.5 flex flex-col gap-1.5 text-xs">
              <div className="flex justify-between">
                <dt className="text-ink-muted">Images</dt>
                <dd className="data font-semibold text-ink">
                  {persisted.imagesTotal.toLocaleString()}
                </dd>
              </div>
            </dl>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
              Output
            </p>
            <dl className="mt-1.5 flex flex-col gap-1.5 text-xs">
              <div className="flex justify-between">
                <dt className="text-ink-muted">Succeeded</dt>
                <dd className="data font-semibold text-accent">
                  {persisted.imagesSucceeded.toLocaleString()}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-muted">Failed</dt>
                <dd className="data font-semibold text-danger">
                  {persisted.imagesFailed.toLocaleString()}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-muted">Deduped (already processed)</dt>
                <dd className="data font-semibold text-ink">
                  {persisted.imagesDeduped.toLocaleString()}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-muted">Tiger detections</dt>
                <dd className="data font-semibold text-ink">
                  {persisted.detections.toLocaleString()}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-muted">Observations written</dt>
                <dd className="data font-semibold text-ink">
                  {persisted.observationsCreated.toLocaleString()}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-ink-muted">Alerts</dt>
                <dd className="data font-semibold text-ink">{persisted.alerts}</dd>
              </div>
            </dl>
          </div>
          {persisted.errors.length > 0 ? (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                Failures (retryable)
              </p>
              <ul className="mt-1.5 flex max-h-40 flex-col gap-1 overflow-y-auto text-[11px] text-ink-muted">
                {persisted.errors.slice(0, 20).map((e, i) => (
                  <li key={i} className="truncate">
                    <span className="data text-ink-faint">{e.fileName}</span> — {e.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="rounded-lg border border-edge bg-forest px-3 py-2 text-[10px] text-ink-faint">
            CPU mode · no internet required
          </p>
        </div>
      ) : (
        // Demo runs: only the numbers the simulation recorded.
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
            Recorded
          </p>
          <dl className="mt-1.5 flex flex-col gap-1.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-ink-muted">Images</dt>
              <dd className="data font-semibold text-ink">{run.images.toLocaleString()}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-muted">Tiger detections</dt>
              <dd className="data font-semibold text-ink">{run.detections.toLocaleString()}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-muted">Alerts</dt>
              <dd className="data font-semibold text-ink">{run.alerts}</dd>
            </div>
          </dl>
          <p className="mt-3 text-[10px] text-ink-faint">
            Deterministic simulation — no models, no store writes.
          </p>
        </div>
      )}

      <Link
        href="/batch"
        className="rounded-lg bg-accent px-4 py-2 text-center text-sm font-medium text-forest transition hover:bg-accent-dim"
      >
        Open Processing
      </Link>
    </div>
  );
}
