"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { reviewObservation } from "@/app/actions";
import type { CameraStation, Observation, Tiger } from "@/lib/types";
import type {
  HumanReviewAction,
  ReviewRecord,
} from "@/lib/types/review";
import { formatDateTime } from "@/lib/utils/time";
import { tigerColor } from "@/lib/utils/tiger-colors";
import { stripeMarkDataUrl } from "@/components/tigers/stripe-mark";
import {
  CheckCircleIcon,
  CheckIcon,
  SparkleIcon,
} from "@/components/ui/icons";
import { surfaceClass } from "@/components/ui/Surface";

interface ReviewQueueProps {
  /** Records still awaiting a human decision. */
  observations: Observation[];
  /** Recently human-confirmed records (AI prediction preserved). */
  reviewed?: Observation[];
  /** Append-only decision history (P1 audit trail). */
  reviewHistory?: ReviewRecord[];
  tigers: Tiger[];
  stationsById: Map<string, CameraStation>;
}

const ACTION_BADGE: Record<HumanReviewAction, string> = {
  CONFIRM: "border-accent/40 bg-accent/10 text-accent",
  ASSIGN_DIFFERENT_TIGER: "border-warn/40 bg-warn/10 text-warn",
  MARK_NEW_INDIVIDUAL: "border-edge bg-forest text-ink-muted",
  NOT_A_TIGER: "border-danger/40 bg-danger/10 text-danger",
  DISMISS: "border-edge bg-forest text-ink-faint",
};

/* ------------------------------------------------------------------ */
/* Work-queue categories                                               */
/* ------------------------------------------------------------------ */

type QueueFilter = "all" | "ambiguous" | "new" | "unidentified";

const FILTERS: Array<{ key: QueueFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "ambiguous", label: "Ambiguous ID" },
  { key: "new", label: "New tiger" },
  { key: "unidentified", label: "Unidentified" },
];

/**
 * Which decision band a queued capture falls into:
 *   ambiguous     — the model has a tentative match below the confident
 *                   band (possible, or unknown with a best match)
 *   new           — a tiger with no catalogue match at all
 *   unidentified  — identification never produced a similarity
 */
function reviewCategory(o: Observation): QueueFilter | null {
  if (o.visualSimilarity === undefined || o.aiStatus === "unavailable")
    return "unidentified";
  if (o.aiStatus === "possible") return "ambiguous";
  if (o.aiStatus === "unknown")
    return o.aiBestMatch != null ? "ambiguous" : "new";
  return null;
}

export function ReviewQueue({
  observations,
  reviewed,
  reviewHistory,
  tigers,
  stationsById,
}: ReviewQueueProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [assignments, setAssignments] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [message, setMessage] = useState<string | null>(null);
  /** Sliding thumb for the work-queue filter tabs. */
  const filterRefs = useRef<Partial<Record<QueueFilter, HTMLButtonElement | null>>>({});
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null);

  useEffect(() => {
    const el = filterRefs.current[filter];
    const parent = el?.parentElement;
    if (el && parent) {
      setThumb({ left: el.offsetLeft - parent.offsetLeft, width: el.offsetWidth });
    }
  }, [filter]);
  /** Last action per observation — drives the brief confirm highlight. */
  const [recentAction, setRecentAction] = useState<{
    id: string;
    action: HumanReviewAction;
  } | null>(null);
  /** Audit sections (recently reviewed + decision history) collapsed by default. */
  const [showAudit, setShowAudit] = useState(false);

  const sortedTigers = [...tigers].sort((a, b) => a.id.localeCompare(b.id));
  const tigersById = new Map(tigers.map((t) => [t.id, t]));

  const counts = useMemo(() => {
    const c: Record<QueueFilter, number> = {
      all: observations.length,
      ambiguous: 0,
      new: 0,
      unidentified: 0,
    };
    for (const o of observations) {
      const cat = reviewCategory(o);
      if (cat) c[cat] += 1;
    }
    return c;
  }, [observations]);

  const visible = useMemo(() => {
    if (filter === "all") return observations;
    return observations.filter((o) => reviewCategory(o) === filter);
  }, [observations, filter]);

  /** Primary-button action inferred from the select state. */
  const primaryAction = (observation: Observation): HumanReviewAction => {
    const chosen = assignments[observation.id] ?? observation.tigerId ?? "";
    if (chosen === "") {
      // Nothing assigned yet: a tiger-species capture is a NEW individual;
      // only an explicitly flagged non-tiger defaults to NOT_A_TIGER.
      return observation.species === "tiger"
        ? "MARK_NEW_INDIVIDUAL"
        : "NOT_A_TIGER";
    }
    return chosen === observation.tigerId ? "CONFIRM" : "ASSIGN_DIFFERENT_TIGER";
  };

  const primaryLabel = (observation: Observation): string => {
    const action = primaryAction(observation);
    const chosen = assignments[observation.id] ?? observation.tigerId ?? "";
    if (action === "MARK_NEW_INDIVIDUAL") return "Create new individual";
    if (action === "NOT_A_TIGER") return "Mark not a tiger";
    if (action === "CONFIRM") return "Confirm";
    const t = tigersById.get(chosen);
    return `Assign ${t?.name ?? chosen} & confirm`;
  };

  /**
   * Submit ONE explicit review action. The action is derived from the
   * select state only for the primary button; the secondary actions are
   * explicit.
   */
  const submit = (observation: Observation, action: HumanReviewAction) => {
    const chosen = assignments[observation.id] ?? observation.tigerId ?? "";
    const tigerId =
      action === "CONFIRM" || action === "ASSIGN_DIFFERENT_TIGER"
        ? chosen === ""
          ? null
          : chosen
        : null; // new individual / not a tiger / dismiss need no tiger
    setMessage(null);
    startTransition(async () => {
      try {
        const res = await reviewObservation(observation.id, {
          action,
          tigerId,
        });
        setMessage(
          `Reviewed ${observation.id} (${action})${res.resolvedAlerts > 0 ? ` — ${res.resolvedAlerts} alert resolved` : ""}.`,
        );
        setRecentAction({ id: observation.id, action });
        window.setTimeout(
          () => setRecentAction((cur) => (cur?.id === observation.id ? null : cur)),
          1600,
        );
        router.refresh();
      } catch (e) {
        setMessage(e instanceof Error ? e.message : "Review failed.");
      }
    });
  };

  const confirmLabel = (action: HumanReviewAction): string => {
    switch (action) {
      case "DISMISS":
        return "Dismissed";
      case "NOT_A_TIGER":
        return "Marked not a tiger";
      case "MARK_NEW_INDIVIDUAL":
        return "Created new individual";
      case "ASSIGN_DIFFERENT_TIGER":
        return "Assigned & confirmed";
      default:
        return "Confirmed";
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {message ? (
        <p className="text-sm text-accent">{message}</p>
      ) : null}

      {/* Work-queue filter pills */}
      {observations.length > 0 ? (
        <div className="relative flex flex-wrap items-center gap-1 rounded-lg border border-edge bg-surface p-1">
          {thumb ? (
            <span
              aria-hidden
              className="absolute inset-y-1 rounded-md bg-accent transition-all duration-300 ease-out"
              style={{ left: thumb.left, width: thumb.width }}
            />
          ) : null}
          {FILTERS.map((f) => (
            <button
              key={f.key}
              ref={(el) => {
                filterRefs.current[f.key] = el;
              }}
              type="button"
              onClick={() => setFilter(f.key)}
              className={`relative z-10 rounded-md px-3 py-1 text-sm transition-colors duration-200 active:scale-95 ${
                filter === f.key
                  ? "font-medium text-forest"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              {f.label}
              <span
                className={`data ml-1.5 text-xs ${
                  filter === f.key ? "text-forest/70" : "text-ink-faint"
                }`}
              >
                {counts[f.key]}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {observations.length === 0 ? (
        <div className="rounded-xl border border-edge bg-surface p-10 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-accent/40 bg-accent/10">
            <CheckIcon size={20} className="text-accent" />
          </div>
          <p className="mt-3 font-medium text-ink">Review queue is clear</p>
          <p className="mt-1 text-sm text-ink-muted">
            Observations flagged for human review will appear here — e.g.
            low-similarity matches that need a second look.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {visible.map((observation) => {
            const station = stationsById.get(observation.cameraId);
            const visualSimilarity = observation.visualSimilarity;
            const bestMatch = observation.aiBestMatch
              ? tigersById.get(observation.aiBestMatch)
              : undefined;
            const bestColor = observation.aiBestMatch
              ? tigerColor(
                  tigers.findIndex((t) => t.id === observation.aiBestMatch) < 0
                    ? 0
                    : tigers.findIndex((t) => t.id === observation.aiBestMatch),
                )
              : "";
            // Only a real URL (stored originals / bundled demo frames)
            // is reopened as an image — legacy bare file names are not.
            const imageUrl =
              observation.imageUrl?.startsWith("/") ||
              observation.imageUrl?.startsWith("http")
                ? observation.imageUrl
                : undefined;
            return (
              <li
                key={observation.id}
                className={`${surfaceClass(
                  "resting",
                  "flex flex-col gap-4 p-4 transition-colors duration-500 md:flex-row",
                )} ${
                  recentAction?.id === observation.id
                    ? "ring-1 ring-accent/60"
                    : "hover:shadow-raised"
                }`}
              >
                {/* Evidence — the frame under review, dominant on the left */}
                <div className="flex shrink-0 flex-col items-center justify-center gap-1.5 rounded-lg border border-edge bg-forest p-3 md:w-52">
                  <div className="relative flex aspect-square w-full max-w-[180px] items-center justify-center overflow-hidden rounded-md border border-edge">
                    {imageUrl ? (
                      // The ORIGINAL stored frame — reopened from disk.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={imageUrl}
                        alt={`Original frame ${observation.id}`}
                        className="h-full w-full object-cover"
                      />
                    ) : observation.aiBestMatch && bestMatch ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={stripeMarkDataUrl(
                          observation.aiBestMatch,
                          bestColor,
                          { label: false },
                        )}
                        alt={`${bestMatch.name} stripe pattern`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center border border-dashed border-edge">
                        <SparkleIcon size={30} className="text-ink-faint" />
                      </span>
                    )}
                    {visualSimilarity !== undefined && !imageUrl ? (
                      <span className="absolute bottom-1.5 right-1.5 rounded bg-forest/85 px-1.5 py-0.5 text-[11px] font-semibold text-ink">
                        <span className="data">{Math.round(visualSimilarity * 100)}%</span>
                      </span>
                    ) : null}
                  </div>
                  <span className="text-[9px] uppercase tracking-wide text-ink-faint">
                    {imageUrl
                      ? "Original frame"
                      : observation.aiBestMatch
                        ? "AI match evidence"
                        : "No catalogue match"}
                  </span>
                </div>

                {/* Minimal details */}
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="data font-medium text-ink">{observation.id}</span>
                    {station ? (
                      <span className="text-xs text-ink-muted">
                        {station.id}
                        <span className="text-ink-faint"> · {station.name}</span>
                      </span>
                    ) : null}
                    <span className="data ml-auto text-xs text-ink-faint">
                      {formatDateTime(observation.timestamp)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
                    <span>
                      Detection{" "}
                      <span className="data font-semibold text-ink">
                        {Math.round(observation.confidence * 100)}%
                      </span>
                    </span>
                    {observation.aiBestMatch !== undefined ? (
                      <span className="text-ink-faint">
                        AI best:{" "}
                        <span className="data font-medium text-ink-muted">
                          {observation.aiBestMatch == null
                            ? "none"
                            : `${tigersById.get(observation.aiBestMatch)?.name ?? observation.aiBestMatch}`}
                        </span>
                      </span>
                    ) : null}
                    {observation.reviewed ? (
                      <span className="text-accent">confirmed</span>
                    ) : null}
                  </div>
                  {visualSimilarity !== undefined ? (
                    <div className="mt-1 h-1 w-40 overflow-hidden rounded-full bg-forest">
                      <div
                        className="h-full rounded-full bg-danger"
                        style={{ width: `${Math.round(visualSimilarity * 100)}%` }}
                      />
                    </div>
                  ) : null}
                </div>

                {/* Potential matches + actions */}
                <div className="flex shrink-0 flex-col justify-end gap-2 md:w-60">
                  {recentAction?.id === observation.id ? (
                    <span className="anim-pop inline-flex items-center gap-1.5 text-xs font-medium text-accent">
                      <CheckCircleIcon size={13} />
                      {confirmLabel(recentAction.action)}
                    </span>
                  ) : null}
                  <label className="text-xs font-medium text-ink-muted">
                    Assign to
                    <select
                      value={assignments[observation.id] ?? observation.tigerId ?? ""}
                      onChange={(e) =>
                        setAssignments((prev) => ({
                          ...prev,
                          [observation.id]: e.target.value,
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-edge bg-forest px-3 py-2 text-sm text-ink"
                    >
                      <option value="">— not a tiger —</option>
                      {sortedTigers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.id})
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => submit(observation, "MARK_NEW_INDIVIDUAL")}
                      disabled={isPending}
                      className="rounded-lg border border-edge px-2 py-1.5 text-xs font-medium text-ink-muted transition hover:text-ink disabled:opacity-50"
                    >
                      New
                    </button>
                    <button
                      type="button"
                      onClick={() => submit(observation, "NOT_A_TIGER")}
                      disabled={isPending}
                      className="rounded-lg border border-danger/40 px-2 py-1.5 text-xs font-medium text-danger transition hover:bg-danger/10 disabled:opacity-50"
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      onClick={() => submit(observation, "DISMISS")}
                      disabled={isPending}
                      className="rounded-lg border border-edge px-2 py-1.5 text-xs font-medium text-ink-faint transition hover:text-ink disabled:opacity-50"
                    >
                      Dismiss
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => submit(observation, primaryAction(observation))}
                    disabled={isPending}
                    className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-forest transition-colors hover:bg-accent-dim disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {primaryLabel(observation)}
                  </button>
                </div>
              </li>
            );
          })}
          {visible.length === 0 ? (
            <li className="rounded-xl border border-edge bg-surface px-4 py-8 text-center text-sm text-ink-faint">
              No captures in this category.
            </li>
          ) : null}
        </ul>
      )}

      {(reviewed && reviewed.length > 0) ||
      (reviewHistory && reviewHistory.length > 0) ? (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setShowAudit((v) => !v)}
            aria-expanded={showAudit}
            className="self-start rounded-full border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-ink-muted transition hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {showAudit ? "Hide audit ▾" : "View audit ▸"}
          </button>
        </div>
      ) : null}

      {showAudit && reviewed && reviewed.length > 0 ? (
        <div>
          <h2 className="mt-2 text-sm font-semibold tracking-tight text-ink">
            Recently reviewed
          </h2>
          <ul className="mt-3 flex flex-col gap-2">
            {reviewed.map((observation) => {
              const station = stationsById.get(observation.cameraId);
              return (
                <li
                  key={observation.id}
                  className="rounded-lg border border-edge bg-surface px-4 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <span className="data font-medium text-ink">{observation.id}</span>
                    {station ? (
                      <span className="text-ink-muted">
                        {station.name} (<span className="data">{station.id}</span>)
                      </span>
                    ) : null}
                    <span className="data ml-auto text-ink-faint">
                      {formatDateTime(observation.timestamp)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-ink-muted">
                    <span>
                      AI best match:{" "}
                      <span className="font-medium text-ink-muted">
                        {observation.aiBestMatch == null
                          ? "none"
                          : `${tigersById.get(observation.aiBestMatch)?.name ?? observation.aiBestMatch} (${observation.aiBestMatch})`}
                      </span>
                    </span>
                    <span>
                      Human-confirmed identity:{" "}
                      <span className="font-medium text-accent">
                        {observation.tigerId === null
                          ? "not a tiger"
                          : `${tigersById.get(observation.tigerId)?.name ?? observation.tigerId} (${observation.tigerId})`}
                      </span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {/* Decision history — the append-only audit trail (P1) */}
      {showAudit && reviewHistory && reviewHistory.length > 0 ? (
        <div>
          <h2 className="mt-2 text-sm font-semibold tracking-tight text-ink">
            Decision history
          </h2>
          <ul className="mt-3 flex flex-col gap-2">
            {reviewHistory.slice(0, 10).map((record) => {
              const observation = observations
                .concat(reviewed ?? [])
                .find((o) => o.id === record.observationId);
              const station = observation
                ? stationsById.get(observation.cameraId)
                : undefined;
              return (
                <li
                  key={record.id}
                  className="rounded-lg border border-edge bg-surface px-4 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <span className="data font-medium text-ink">
                      {record.observationId}
                    </span>
                    {record.detectionId ? (
                      <span className="data text-ink-faint">
                        {record.detectionId}
                      </span>
                    ) : null}
                    {station ? (
                      <span className="text-ink-muted">
                        {station.name} ({station.id})
                      </span>
                    ) : null}
                    <span className="data ml-auto text-ink-faint">
                      {formatDateTime(record.reviewTimestamp)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-ink-muted">
                    <span>
                      AI →{" "}
                      <span className="data font-medium text-ink-muted">
                        {record.originalAiTigerId ?? "none"}
                      </span>
                      {record.originalAiSimilarity !== null ? (
                        <span className="data text-ink-faint">
                          {" "}
                          {(record.originalAiSimilarity * 100).toFixed(0)}% ·{" "}
                          {record.originalAiStatus ?? "unknown"}
                        </span>
                      ) : null}
                    </span>
                    <span>
                      Human →{" "}
                      <span className="data font-medium text-accent">
                        {record.humanSelectedTigerId ?? "none"}
                      </span>
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${ACTION_BADGE[record.humanAction]}`}
                    >
                      {record.humanAction}
                    </span>
                    <span className="text-ink-faint">
                      {record.finalStatus} · by {record.reviewerId}
                    </span>
                  </div>
                  {record.reason ? (
                    <p className="mt-1 text-[11px] italic text-ink-faint">
                      {record.reason}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
