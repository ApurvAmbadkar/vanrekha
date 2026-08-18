"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  finishRealBatch,
  getBatchHistory,
  getBatchLog,
  getRealBatchRuns,
  processBatchImage,
  runDemoBatch100,
  startRealBatch,
  updateRealBatchProgress,
} from "@/app/actions";
import { demoAlerts } from "@/lib/batch/demo";
import { BATCH100_TOTALS } from "@/lib/batch/batch100";
import {
  discoverIntake,
  parentDir,
  scanSourceFile,
  stationIdForFile,
  type IntakeDiscovery,
  type IntakeFileScan,
  type IntakeSourceFile,
} from "@/lib/batch/intake";
import type {
  BatchImageResult,
  BatchRunRecord,
  BatchRunResult,
  DetectionStatus,
} from "@/lib/batch/types";
import type { BatchRunRecord as PersistedBatchRun } from "@/lib/data/types";
import type { CameraStation } from "@/lib/types";
import { surfaceClass } from "@/components/ui/Surface";
import {
  AlertTriangleIcon,
  CameraIcon,
  CheckIcon,
  EyeIcon,
  FolderIcon,
  PawIcon,
  RefreshIcon,
  SirenIcon,
  SparkleIcon,
  XIcon,
} from "@/components/ui/icons";

const PAGE_SIZE = 25;

/* ------------------------------------------------------------------ */
/* Demo-mode constants (100-frame simulation)                          */
/* ------------------------------------------------------------------ */

const TOTAL_IMAGES = BATCH100_TOTALS.imagesProcessed; // 100
const TIGER_FRAMES = BATCH100_TOTALS.tigers; // 12
const WILDLIFE_FRAMES = BATCH100_TOTALS.wildlife; // 3
const CANDIDATE_FRAMES = TIGER_FRAMES + WILDLIFE_FRAMES; // 15 — the verify grid
const RUN_MS = 5_000; // live run duration (5s)

const RUN_COUNTERS = [
  { key: "processed", label: "Processed", target: TOTAL_IMAGES },
  { key: "blank", label: "Blank (quarantined)", target: BATCH100_TOTALS.blank },
  { key: "tiger", label: "Tiger detected", target: TIGER_FRAMES },
  { key: "wildlife", label: "Other wildlife", target: WILDLIFE_FRAMES },
  { key: "human", label: "Human detected", target: 0 },
  { key: "review", label: "Needs review", target: CANDIDATE_FRAMES },
] as const;

const PIPELINE_STAGES = [
  { label: "Blank image detection", note: "removes empty and unusable frames" },
  { label: "Tiger detection", note: "candidate boxes verified per image" },
  { label: "Individual identification", note: "stripe pattern matched to catalogue" },
  { label: "Metadata extraction", note: "camera · timestamp · GPS" },
];

/* ------------------------------------------------------------------ */
/* Blank-image triage (demo)                                           */
/* ------------------------------------------------------------------ */

function quarantinedAt(threshold: number): number {
  const rate = 0.85 + (92 - threshold) * 0.004;
  return Math.round(TOTAL_IMAGES * rate);
}

const MB_PER_FRAME = (46 / TOTAL_IMAGES) * 1024;
const REVIEW_SECONDS_PER_FRAME = 4;

const QUARANTINE_SAMPLES: {
  label: "BLANK" | "SUBJECT";
  conf: number;
  gradient: string;
}[] = [
  { label: "BLANK", conf: 99.8, gradient: "radial-gradient(120% 90% at 30% 18%, #20301f 0%, #101a12 58%, #0a120c 100%)" },
  { label: "BLANK", conf: 99.3, gradient: "radial-gradient(120% 90% at 72% 24%, #1d2b1d 0%, #0f1911 60%, #0a120c 100%)" },
  { label: "BLANK", conf: 98.7, gradient: "radial-gradient(120% 90% at 44% 64%, #1f2e1e 0%, #101a12 60%, #0a120c 100%)" },
  { label: "BLANK", conf: 98.1, gradient: "radial-gradient(120% 90% at 18% 70%, #223221 0%, #111b13 58%, #0a120c 100%)" },
  { label: "BLANK", conf: 97.6, gradient: "radial-gradient(120% 90% at 60% 40%, #1c2a1c 0%, #0f1911 62%, #0a120c 100%)" },
  { label: "BLANK", conf: 96.9, gradient: "radial-gradient(120% 90% at 34% 52%, #20301f 0%, #111b13 58%, #0a120c 100%)" },
  { label: "BLANK", conf: 96.2, gradient: "radial-gradient(120% 90% at 80% 68%, #1e2d1e 0%, #101a12 60%, #0a120c 100%)" },
  { label: "BLANK", conf: 95.4, gradient: "radial-gradient(120% 90% at 26% 34%, #1d2b1d 0%, #0f1911 60%, #0a120c 100%)" },
  { label: "BLANK", conf: 94.8, gradient: "radial-gradient(120% 90% at 56% 76%, #20301f 0%, #111b13 58%, #0a120c 100%)" },
  { label: "BLANK", conf: 94.1, gradient: "radial-gradient(120% 90% at 40% 28%, #1c2a1c 0%, #0f1911 62%, #0a120c 100%)" },
  { label: "SUBJECT", conf: 97.1, gradient: "radial-gradient(120% 90% at 48% 42%, #33291a 0%, #191508 58%, #0d0c07 100%)" },
  { label: "SUBJECT", conf: 96.4, gradient: "radial-gradient(120% 90% at 62% 30%, #2f2617 0%, #171307 60%, #0d0c07 100%)" },
];

const DEFAULT_THRESHOLD = 92;

/* ------------------------------------------------------------------ */
/* Shared bits                                                         */
/* ------------------------------------------------------------------ */

const STATUS_BADGE: Record<
  DetectionStatus,
  { label: string; icon: React.ReactNode; className: string }
> = {
  confident: {
    label: "CONFIDENT MATCH",
    icon: <CheckIcon size={11} className="shrink-0" />,
    className: "border-accent/40 bg-accent/10 text-accent",
  },
  possible: {
    label: "POSSIBLE MATCH",
    icon: <AlertTriangleIcon size={11} className="shrink-0" />,
    className: "border-warn/40 bg-warn/10 text-warn",
  },
  unknown: {
    label: "UNKNOWN INDIVIDUAL",
    icon: <SparkleIcon size={11} className="shrink-0" />,
    className: "border-edge bg-forest text-ink-muted",
  },
  rejected: {
    label: "REJECTED",
    icon: <XIcon size={11} className="shrink-0" />,
    className: "border-edge bg-forest text-ink-faint",
  },
  unavailable: {
    label: "identification unavailable",
    icon: null,
    className: "border-edge bg-forest text-ink-faint",
  },
  none: {
    label: "no tiger",
    icon: null,
    className: "border-edge bg-forest text-ink-faint",
  },
};

/** Structural subset both demo detections and real results expose. */
interface VerifyCandidate {
  imageId: string;
  tigerId: string | null;
  species?: string | null;
  yoloConfidence: number;
  dinoSimilarity: number | null;
  timestamp: string;
  stationName: string;
  /** Optional so both demo detections and real results assign directly. */
  thumbnail?: string | null | undefined;
}

function VerifyGrid({
  candidates,
  verdicts,
  onToggle,
  footnote,
}: {
  candidates: VerifyCandidate[];
  verdicts: Record<string, "confirmed" | "rejected">;
  onToggle: (imageId: string, verdict: "confirmed" | "rejected") => void;
  footnote: string;
}) {
  const confirmedCount = candidates.filter((d) => verdicts[d.imageId] === "confirmed").length;
  const rejectedCount = candidates.filter((d) => verdicts[d.imageId] === "rejected").length;
  const pendingCount = candidates.length - confirmedCount - rejectedCount;
  const agreedCount = candidates.filter((d) => {
    const v = verdicts[d.imageId];
    if (!v) return false;
    const isTigerFrame = !d.species;
    return (v === "confirmed" && isTigerFrame) || (v === "rejected" && !isTigerFrame);
  }).length;

  return (
    <div className={surfaceClass("spotlight", "p-5")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Verify detections</h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            Double-check every flagged frame for an actual tiger sighting — your verdict
            overrides the AI for this run.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="rounded-md border border-accent/40 bg-accent/10 px-2 py-1 font-semibold text-accent">
            {confirmedCount} confirmed
          </span>
          <span className="rounded-md border border-danger/40 bg-danger/10 px-2 py-1 font-semibold text-danger">
            {rejectedCount} rejected
          </span>
          <span className="rounded-md border border-edge bg-forest px-2 py-1 font-semibold text-ink-muted">
            {pendingCount} pending
          </span>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {candidates.map((d) => {
          const v = verdicts[d.imageId];
          const isTigerFrame = !d.species;
          return (
            <div
              key={d.imageId}
              className={`overflow-hidden rounded-lg border bg-forest transition ${
                v === "confirmed"
                  ? "border-accent/60"
                  : v === "rejected"
                    ? "border-danger/60"
                    : "border-edge"
              }`}
            >
              <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-edge">
                {d.thumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={d.thumbnail}
                    alt={`Frame ${d.imageId}`}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="flex h-full w-full items-center justify-center bg-surface">
                    <PawIcon size={20} className="text-ink-faint" />
                  </span>
                )}
                <span className="data absolute left-1.5 top-1.5 rounded bg-forest/85 px-1.5 py-0.5 text-[10px] font-semibold text-ink">
                  {d.imageId}
                </span>
                {v ? (
                  <span
                    className={`absolute right-1.5 top-1.5 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                      v === "confirmed" ? "bg-accent text-forest" : "bg-danger text-white"
                    }`}
                  >
                    {v === "confirmed" ? "CONFIRMED" : "REJECTED"}
                  </span>
                ) : null}
              </div>
              <div className="p-2.5">
                <div className="flex items-center gap-1.5 text-[11px]">
                  <PawIcon
                    size={12}
                    className={isTigerFrame ? "text-accent" : "text-ink-faint"}
                  />
                  <span className="font-semibold text-ink">
                    {isTigerFrame
                      ? d.tigerId
                        ? `TIGER · ${d.tigerId}`
                        : "TIGER · UNKNOWN"
                      : "CANDIDATE"}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-ink-muted">
                  {isTigerFrame ? (
                    <>
                      Detection{" "}
                      <span className="data">{Math.round(d.yoloConfidence * 100)}%</span>
                      {d.dinoSimilarity !== null ? (
                        <>
                          {" · "}Match{" "}
                          <span className="data">
                            {Math.round(d.dinoSimilarity * 100)}%
                          </span>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <>
                      {d.species} ·{" "}
                      <span className="data">{Math.round(d.yoloConfidence * 100)}%</span>
                      {" — species check rejected"}
                    </>
                  )}
                </p>
                <p className="mt-0.5 truncate text-[10px] text-ink-faint">
                  {d.stationName} · {new Date(d.timestamp).toLocaleString()}
                </p>
                <div className="mt-2 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => onToggle(d.imageId, "confirmed")}
                    className={`inline-flex flex-1 items-center justify-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                      v === "confirmed"
                        ? "border-accent bg-accent text-forest"
                        : "border-edge text-ink-muted hover:border-accent/60 hover:text-accent"
                    }`}
                  >
                    <CheckIcon size={11} />
                    Tiger
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggle(d.imageId, "rejected")}
                    className={`inline-flex flex-1 items-center justify-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
                      v === "rejected"
                        ? "border-danger bg-danger text-white"
                        : "border-edge text-ink-muted hover:border-danger/60 hover:text-danger"
                    }`}
                  >
                    <XIcon size={11} />
                    No
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {pendingCount === 0 ? (
        <div className="mt-4 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2.5 text-xs text-accent">
          All {candidates.length} frames double-checked — {confirmedCount} confirmed as
          tigers, {rejectedCount} rejected as wildlife · agreed with the AI on{" "}
          {agreedCount}/{candidates.length}.
        </div>
      ) : (
        <p className="mt-3 text-[11px] text-ink-faint">
          {pendingCount} of {candidates.length} frames still pending — check each frame for
          an actual tiger before confirming.
        </p>
      )}

      <p className="mt-2 text-[10px] leading-snug text-ink-faint">{footnote}</p>
    </div>
  );
}

/** easeOutCubic — counters decelerate into their final values. */
function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/* ------------------------------------------------------------------ */
/* Resume manifest (localStorage)                                      */
/* ------------------------------------------------------------------ */

interface ManifestFile {
  path: string;
  name: string;
  size: number;
  done: boolean;
  success: boolean;
  duplicate: boolean;
  verdict: string | null;
}

interface BatchManifest {
  batchId: string;
  label: string;
  files: ManifestFile[];
}

const MANIFEST_KEY = (batchId: string) => `vanrekha:batch:${batchId}`;

function loadManifest(batchId: string): BatchManifest | null {
  try {
    const raw = localStorage.getItem(MANIFEST_KEY(batchId));
    return raw ? (JSON.parse(raw) as BatchManifest) : null;
  } catch {
    return null;
  }
}

function saveManifest(manifest: BatchManifest): void {
  try {
    localStorage.setItem(MANIFEST_KEY(manifest.batchId), JSON.stringify(manifest));
  } catch {
    // storage full/blocked — resume still works via the persisted run + dedup
  }
}

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

type Mode = "demo" | "real";
type Phase = "setup" | "running" | "triage" | "results";
type RealPhase = "setup" | "discovered" | "running" | "results";

/** Real-pipeline stage definitions — the five-step field workflow. */
const REAL_STAGES = [
  { key: "validated", label: "Import" },
  { key: "quality", label: "Filter" },
  { key: "detection", label: "Detect" },
  { key: "identification", label: "Identify" },
  { key: "analyze", label: "Analyze" },
] as const;

interface BatchPanelProps {
  initialHistory: BatchRunRecord[];
  initialStations: CameraStation[];
}

export default function BatchPanel({ initialHistory, initialStations }: BatchPanelProps) {
  /* ---- demo mode state ---- */
  const [phase, setPhase] = useState<Phase>("setup");
  const [runNo, setRunNo] = useState("");
  const [progress, setProgress] = useState(0);
  const [demoResult, setDemoResult] = useState<BatchRunResult | null>(null);
  const [history, setHistory] = useState<BatchRunRecord[]>(initialHistory);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD);
  const [undoStack, setUndoStack] = useState<number[]>([]);
  const [showQuarantine, setShowQuarantine] = useState(false);
  const [verdicts, setVerdicts] = useState<Record<string, "confirmed" | "rejected">>({});
  const [reducedMotion] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const cancelRef = useRef(false);
  const resultRef = useRef<BatchRunResult | null>(null);

  /* ---- real mode state ---- */
  // REAL PROCESSING is the primary workflow; Demo Mode is the explicit,
  // clearly-labelled alternative (requirement: real pipeline by default).
  const [mode, setMode] = useState<Mode>("real");
  const [realPhase, setRealPhase] = useState<RealPhase>("setup");
  const [stations] = useState<CameraStation[]>(initialStations);
  const [realLabel, setRealLabel] = useState("");
  const [fallbackStationId, setFallbackStationId] = useState("");
  const [sourceFiles, setSourceFiles] = useState<IntakeSourceFile[] | null>(null);
  const [discovery, setDiscovery] = useState<IntakeDiscovery | null>(null);
  const [realBatchId, setRealBatchId] = useState<string | null>(null);
  const [realResults, setRealResults] = useState<BatchImageResult[]>([]);
  const [realCurrent, setRealCurrent] = useState<string | null>(null);
  const [realFinished, setRealFinished] = useState(false);
  const [realError, setRealError] = useState<string | null>(null);
  const [realAlerts, setRealAlerts] = useState<number | null>(null);
  const [resumable, setResumable] = useState<PersistedBatchRun | null>(null);
  const [resumeManifest, setResumeManifest] = useState<BatchManifest | null>(null);
  const [viewLogs, setViewLogs] = useState(false);
  const [logs, setLogs] = useState<string | null>(null);
  const realCancelRef = useRef(false);
  const fileMapRef = useRef<Map<string, File>>(new Map());
  const runningRef = useRef(false);

  /* Find an interrupted REAL run on mount → offer resume. */
  useEffect(() => {
    getRealBatchRuns().then((runs) => {
      const running = runs.find((r) => r.status === "running");
      if (!running) return;
      const manifest = loadManifest(running.batchId);
      setResumable(running);
      setResumeManifest(manifest ?? null);
      if (manifest) {
        setRealBatchId(running.batchId);
        setRealLabel(manifest.label);
      }
    });
  }, []);

  /* Live demo run: tick progress over RUN_MS. */
  useEffect(() => {
    if (phase !== "running" || reducedMotion) return;
    const start = performance.now();
    const id = window.setInterval(() => {
      setProgress(Math.min(1, (performance.now() - start) / RUN_MS));
    }, 80);
    return () => window.clearInterval(id);
  }, [phase, reducedMotion]);

  /* Advance demo to triage once the run finished AND the result landed. */
  useEffect(() => {
    if (phase === "running" && progress >= 1 && resultRef.current) {
      setDemoResult(resultRef.current);
      setHistory((h) => [...h]);
      setPhase("triage");
    }
  }, [phase, progress]);

  /* ---------------- demo actions ---------------- */

  function reset() {
    cancelRef.current = true;
    setPhase("setup");
    setDemoResult(null);
    resultRef.current = null;
    setError(null);
    setProgress(0);
    setPage(0);
    setThreshold(DEFAULT_THRESHOLD);
    setUndoStack([]);
    setShowQuarantine(false);
    setVerdicts({});
  }

  async function startRun() {
    cancelRef.current = false;
    setError(null);
    setDemoResult(null);
    resultRef.current = null;
    setProgress(reducedMotion ? 1 : 0);
    setRunNo(`#${String(history.length + 1).padStart(3, "0")}`);
    setPhase("running");

    try {
      const result = await runDemoBatch100();
      if (cancelRef.current) return;
      resultRef.current = result;
      setHistory(await getBatchHistory());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Processing run failed");
      setPhase("setup");
    }
  }

  /* ---------------- real actions ---------------- */

  /** Folder / multi-file pick → client-side intake discovery. */
  async function onPickFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    realCancelRef.current = false;
    setRealError(null);
    setSourceFiles(null);
    setDiscovery(null);
    setRealResults([]);
    setVerdicts({});
    setRealFinished(false);
    setRealCurrent(null);

    const files: File[] = Array.from(fileList);
    fileMapRef.current = new Map(files.map((f) => [(f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, f]));
    const scans: IntakeSourceFile[] = [];
    // Scan in small batches so the UI stays responsive on big cards.
    for (let i = 0; i < files.length; i += 12) {
      const chunk = files.slice(i, i + 12);
      scans.push(...(await Promise.all(chunk.map((f) => scanSourceFile(f)))));
    }
    setSourceFiles(scans);
    const d = discoverIntake(scans, stations);
    setDiscovery(d);

    // Resume: this folder is the interrupted run's — skip completed files.
    if (resumeManifest && resumable && scans.some((s) => resumeManifest.files.some((m) => m.path === s.path && m.done))) {
      const pending = d.files.filter(
        (f) => !f.malformed && !resumeManifest.files.some((m) => m.path === f.path && m.done),
      );
      if (pending.length > 0) {
        setRealPhase("running");
        void runRealLoop(resumeManifest.batchId, resumeManifest, pending);
        return;
      }
    }
    setRealPhase("discovered");
  }

  /** Mark a completed image in the manifest and return the updated manifest. */
  function markManifestFile(
    manifest: BatchManifest,
    path: string,
    result: BatchImageResult,
  ): BatchManifest {
    const next: BatchManifest = {
      ...manifest,
      files: manifest.files.map((f) =>
        f.path === path
          ? {
              ...f,
              done: true,
              success: !result.error && !result.duplicate,
              duplicate: !!result.duplicate,
              verdict: result.error ? "error" : result.verdict,
            }
          : f,
      ),
    };
    saveManifest(next);
    return next;
  }

  async function startRealRun() {
    if (!discovery) return;
    const runnable = discovery.files.filter((f) => !f.malformed);
    if (runnable.length === 0) {
      setRealError("No runnable images — everything in the folder is malformed or empty.");
      return;
    }
    if (fallbackStationId === "" && runnable.some((f) => stationIdForFile(f, null) === null)) {
      setRealError("Pick the station this card came from — some files carry no camera id in their name.");
      return;
    }
    const label = realLabel.trim() || `raw camera folder · ${runnable.length} images`;
    setRealResults([]);
    setVerdicts({});
    setRealFinished(false);
    setRealCurrent(null);
    setRealError(null);
    setRealAlerts(null);

    let batchId: string;
    try {
      ({ batchId } = await startRealBatch({ label, imagesTotal: runnable.length }));
    } catch (err) {
      setRealError(err instanceof Error ? err.message : "Could not start the run");
      return;
    }
    setRealBatchId(batchId);

    const manifest: BatchManifest = {
      batchId,
      label,
      files: runnable.map((f) => ({
        path: f.path,
        name: f.name,
        size: f.size,
        done: false,
        success: false,
        duplicate: false,
        verdict: null,
      })),
    };
    saveManifest(manifest);
    setRealPhase("running");
    void runRealLoop(batchId, manifest, runnable);
  }

  const realResultsRef = useRef<BatchImageResult[]>([]);
  useEffect(() => {
    realResultsRef.current = realResults;
  }, [realResults]);

  /**
   * The real processing loop: one image at a time through the REAL
   * pipeline (processBatchImage → YOLO/ViT/DINOv2 + observation store).
   * A failing image is recorded and the batch continues; progress is
   * persisted after every image so the run survives restarts.
   */
  async function runRealLoop(
    batchId: string,
    manifest: BatchManifest,
    runnable: IntakeFileScan[],
  ) {
    if (runningRef.current) return;
    runningRef.current = true;
    let manifestRef = manifest;
    let observationsCreated = 0;

  const aggregate = (m: BatchManifest) => ({
    imagesDone: m.files.filter((f) => f.done).length,
    imagesSucceeded: m.files.filter((f) => f.done && f.success).length,
    imagesFailed: m.files.filter((f) => f.done && f.verdict === "error").length,
    imagesDeduped: m.files.filter((f) => f.done && f.duplicate).length,
  });

    const recordResult = (scan: IntakeFileScan, res: BatchImageResult) => {
      manifestRef = markManifestFile(manifestRef, scan.path, res);
      if (res.observationId) observationsCreated += 1;
      setRealResults((prev) => [...prev, res]);
    };

    for (const scan of runnable) {
      if (realCancelRef.current) break;
      setRealCurrent(scan.name);
      const file = fileMapRef.current.get(scan.path);
      if (!file) {
        recordResult(scan, {
          imageId: "",
          fileName: scan.name,
          analyzedAt: new Date().toISOString(),
          duplicate: false,
          error: "File no longer available — re-pick the folder to resume.",
          verdict: "no_tiger",
          qualityUsable: false,
          tigerCount: 0,
          detections: [],
          outcomeStatus: "none",
          alertsCreated: 0,
        });
        continue;
      }
      const stationId = stationIdForFile(scan, fallbackStationId || null) ?? "";
      if (!stationId) {
        recordResult(scan, {
          imageId: "",
          fileName: scan.name,
          analyzedAt: new Date().toISOString(),
          duplicate: false,
          error: "No camera station — pick the station this card came from.",
          verdict: "no_tiger",
          qualityUsable: false,
          tigerCount: 0,
          detections: [],
          outcomeStatus: "none",
          alertsCreated: 0,
        });
        continue;
      }

      const fd = new FormData();
      fd.append("photo", file);
      fd.append("stationId", stationId);
      // Capture time parsed from the file name (best available source
      // short of EXIF) — kept separate from processing time server-side.
      if (scan.timestamp) fd.append("captureAt", scan.timestamp);
      if (batchId) fd.append("batchId", batchId);
      let res: BatchImageResult;
      try {
        res = await processBatchImage(fd);
      } catch (err) {
        res = {
          imageId: "",
          fileName: scan.name,
          analyzedAt: new Date().toISOString(),
          duplicate: false,
          error: err instanceof Error ? err.message : "processing failed",
          verdict: "no_tiger",
          qualityUsable: false,
          tigerCount: 0,
          detections: [],
          outcomeStatus: "none",
          alertsCreated: 0,
        };
      }
      recordResult(scan, res);

      // Persist progress after every image — resumable across restarts.
      const agg = aggregate(manifestRef);
      const errors = manifestRef.files
        .filter((f) => f.done && f.verdict === "error")
        .slice(-50)
        .map((f) => {
          const r = res.error ? { imageId: res.imageId || f.name, fileName: f.name, message: res.error } : null;
          return r;
        })
        .filter((e): e is { imageId: string; fileName: string; message: string } => e !== null);
      try {
        await updateRealBatchProgress(batchId, {
          imagesDone: agg.imagesDone,
          imagesSucceeded: agg.imagesSucceeded,
          imagesFailed: agg.imagesFailed,
          imagesDeduped: agg.imagesDeduped,
          detections: manifestRef.files.filter((f) => f.verdict === "tiger").length,
          observationsCreated,
          errors,
        });
      } catch {
        // progress persistence is best-effort; the run continues
      }
    }

    runningRef.current = false;
    if (realCancelRef.current) {
      setRealCurrent(null);
      const now = new Date().toISOString();
      setResumable({
        batchId,
        mode: "real",
        label: manifestRef.label,
        startedAt: manifestRef.batchId === batchId ? now : now,
        updatedAt: now,
        status: "running",
        imagesTotal: manifestRef.files.length,
        imagesDone: aggregate(manifestRef).imagesDone,
        imagesSucceeded: aggregate(manifestRef).imagesSucceeded,
        imagesFailed: aggregate(manifestRef).imagesFailed,
        imagesDeduped: aggregate(manifestRef).imagesDeduped,
        detections: 0,
        observationsCreated,
        alerts: 0,
        errors: [],
      });
      setResumeManifest(manifestRef);
      return;
    }

    try {
      const { alertsCreated } = await finishRealBatch(batchId);
      setRealAlerts(alertsCreated);
      setRealFinished(true);
      setHistory(await getBatchHistory());
    } catch (err) {
      setRealError(err instanceof Error ? err.message : "Could not finalise the run");
    }
    setRealCurrent(null);
    setRealPhase("results");
  }

  /* ---- derived real-run stats ---- */
  const realDone = discovery ? discovery.files.filter((f) => !f.malformed).length : 0;
  const realNeedsFallback = discovery
    ? discovery.files.some((f) => !f.malformed && f.stationId === null)
    : false;
  const realAgg = (() => {
    const results = realResults;
    const succeeded = results.filter((r) => !r.error && !r.duplicate).length;
    const failed = results.filter((r) => r.error).length;
    const deduped = results.filter((r) => r.duplicate).length;
    const detections = results.filter((r) => r.tigerCount > 0).length;
    const observations = results.filter((r) => r.observationId).length;
    const quality = results.filter((r) => r.qualityUsable).length;
    const identified = results.filter((r) => r.observationId).length;
    return { succeeded, failed, deduped, detections, observations, quality, identified, total: results.length };
  })();
  const realStagePct = REAL_STAGES.map((s) => {
    const target = realDone || 1;
    if (s.key === "validated") return Math.round((realAgg.total / target) * 100);
    if (s.key === "quality") return Math.round((realAgg.quality / target) * 100);
    if (s.key === "detection") return Math.round((realAgg.detections / target) * 100);
    if (s.key === "identification") return Math.round((realAgg.identified / target) * 100);
    // Analyze = the run is finished (anomaly pass has run).
    return realFinished ? 100 : Math.round((realAgg.total / target) * 60);
  });
  const realCandidates: VerifyCandidate[] = realResults
    .filter((r) => r.thumbnail)
    .map((r) => ({
      imageId: r.imageId || r.fileName,
      tigerId: r.verdict === "tiger" ? (r.identification?.bestMatch ?? null) : null,
      species: null,
      yoloConfidence: r.tigerScore ?? r.detections[0]?.confidence ?? 0,
      dinoSimilarity: r.identification?.similarity ?? null,
      timestamp: r.analyzedAt,
      stationName: fallbackStationId ? stations.find((s) => s.id === fallbackStationId)?.name ?? fallbackStationId : "",
      thumbnail: r.thumbnail ?? null,
    }));

  /* ---- demo derived state ---- */
  const p = progress;
  const eased = easeOutCubic(p);
  const counters = RUN_COUNTERS.map((c) => ({
    ...c,
    value: Math.round(c.target * eased),
  }));
  const processedValue = counters[0].value;
  const stagePct = PIPELINE_STAGES.map((_, i) => {
    const local = Math.min(1, Math.max(0, (p - i * 0.25) / 0.25));
    return Math.round(local * 100);
  });

  const quarantined = quarantinedAt(threshold);
  const retained = TOTAL_IMAGES - quarantined;
  const savedGb = (quarantined * MB_PER_FRAME) / 1024;
  const savedHours = (quarantined * REVIEW_SECONDS_PER_FRAME) / 3600;

  function setThresholdWithUndo(next: number) {
    if (next === threshold) return;
    setUndoStack((s) => [...s, threshold]);
    setThreshold(next);
  }

  function undoThreshold() {
    setUndoStack((s) => {
      if (s.length === 0) return s;
      const prev = s[s.length - 1];
      setThreshold(prev);
      return s.slice(0, -1);
    });
  }

  function toggleVerdict(imageId: string, verdict: "confirmed" | "rejected") {
    setVerdicts((prev) => {
      if (prev[imageId] === verdict) {
        const next = { ...prev };
        delete next[imageId];
        return next;
      }
      return { ...prev, [imageId]: verdict };
    });
  }

  const runningDemo = phase === "running";
  const detections = demoResult?.detections ?? [];

  const candidates = detections.filter((d) => d.thumbnail);
  const pageCount = Math.max(1, Math.ceil(detections.length / PAGE_SIZE));
  const clampedPage = Math.min(page, pageCount - 1);
  const pageRows = detections.slice(clampedPage * PAGE_SIZE, (clampedPage + 1) * PAGE_SIZE);
  const summary = demoResult?.summary;

  return (
    <div className="flex flex-col gap-6">
      {/* ============ MODE TOGGLE — REAL PROCESSING vs DEMO MODE ============ */}
      <div className="flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          onClick={() => setMode("real")}
          className={`flex-1 rounded-xl border px-4 py-3 text-left transition ${
            mode === "real"
              ? "border-accent/60 bg-accent/10"
              : "border-edge bg-surface hover:border-accent/40"
          }`}
        >
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-ink">REAL PROCESSING</p>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                mode === "real" ? "bg-accent text-forest" : "bg-forest text-ink-faint"
              }`}
            >
              {mode === "real" ? "SELECTED" : "ACTUAL MODELS"}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-ink-muted">
            Runs your raw camera-trap folder through the actual pipeline — blank filtering,
            YOLO/ViT tiger detection, DINOv2 identification, observations and alerts.
          </p>
        </button>
        <button
          type="button"
          onClick={() => setMode("demo")}
          className={`flex-1 rounded-xl border px-4 py-3 text-left transition ${
            mode === "demo"
              ? "border-warn/50 bg-warn/10"
              : "border-edge bg-surface hover:border-warn/40"
          }`}
        >
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-ink">DEMO MODE</p>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                mode === "demo" ? "bg-warn text-forest" : "bg-forest text-ink-faint"
              }`}
            >
              {mode === "demo" ? "SELECTED" : "SIMULATED"}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-ink-muted">
            The deterministic 100-frame demonstration batch — identical results every run,
            no models, no store writes. Clearly labelled SIMULATED everywhere.
          </p>
        </button>
      </div>

      {/* ==================== REAL PROCESSING ==================== */}
      {mode === "real" ? (
        <>
          {resumable && !realFinished && realPhase !== "running" ? (
            <div className="rounded-xl border border-accent/50 bg-accent/10 px-4 py-3">
              <p className="text-xs font-semibold text-ink">
                Interrupted run <span className="data">{resumable.batchId}</span> —{" "}
                {resumable.imagesDone}/{resumable.imagesTotal} images done
                {resumeManifest
                  ? " (resumable — re-select the same folder to continue)"
                  : " (progress is stored, but resume needs the folder re-selected)"}
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">
                {resumable.label} · started {new Date(resumable.startedAt).toLocaleString()} ·
                deduped {resumable.imagesDeduped} · {resumable.imagesFailed} failed
              </p>
            </div>
          ) : null}

          {/* ---- REAL SETUP / DISCOVERY ---- */}
          {realPhase === "setup" || realPhase === "discovered" ? (
            <div className={surfaceClass("resting", "p-5")}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-[15px] font-semibold text-ink">New Real Processing Run</h2>
                <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                  REAL PROCESSING
                </span>
              </div>

              {realPhase === "setup" ? (
                <>
                  <div className="mt-4 flex flex-col items-center gap-3 rounded-xl border border-dashed border-edge bg-forest px-4 py-8">
                    <span className="flex h-11 w-11 items-center justify-center rounded-lg border border-edge bg-surface text-ink-muted">
                      <FolderIcon size={20} />
                    </span>
                    <p className="text-sm font-medium text-ink">
                      Import raw camera-trap folder
                    </p>
                    <p className="max-w-md text-center text-[11px] leading-relaxed text-ink-faint">
                      Pick the SD-card / camera-station directory. Every file is inspected
                      first (count, stations, size, malformed files, missing metadata,
                      duplicates) — nothing is uploaded until you start the run.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <label className="cursor-pointer rounded-lg bg-accent px-4 py-2 text-sm font-medium text-forest transition hover:bg-accent-dim">
                        Select folder…
                        <input
                          type="file"
                          multiple
                          {...({
                            webkitdirectory: "",
                            directory: "",
                          } as React.InputHTMLAttributes<HTMLInputElement>)}
                          className="hidden"
                          onChange={(e) => void onPickFiles(e.target.files)}
                        />
                      </label>
                      <label className="cursor-pointer rounded-lg border border-edge px-4 py-2 text-sm font-medium text-ink-muted transition hover:text-ink">
                        or select image files…
                        <input
                          type="file"
                          multiple
                          accept=".jpg,.jpeg,.png"
                          className="hidden"
                          onChange={(e) => void onPickFiles(e.target.files)}
                        />
                      </label>
                    </div>
                  </div>
                </>
              ) : null}

              {/* Station attribution — shown at setup AND discovery review */}
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="real-label"
                    className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted"
                  >
                    Run label (optional)
                  </label>
                  <input
                    id="real-label"
                    type="text"
                    value={realLabel}
                    onChange={(e) => setRealLabel(e.target.value)}
                    placeholder="e.g. SD card 3 — Aug 2026"
                    className="mt-1 w-full rounded-lg border border-edge bg-forest px-3 py-2 text-sm text-ink outline-none transition focus:border-accent/60"
                  />
                </div>
                <div>
                  <label
                    htmlFor="real-station"
                    className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted"
                  >
                    Station this card came from
                  </label>
                  <select
                    id="real-station"
                    value={fallbackStationId}
                    onChange={(e) => setFallbackStationId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-edge bg-forest px-3 py-2 text-sm text-ink outline-none transition focus:border-accent/60"
                  >
                    <option value="">— pick a station —</option>
                    {stations.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.id} · {s.name} ({s.zone})
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[10px] text-ink-faint">
                    Files whose names carry a camera id (e.g. CAM-07) are attributed to
                    that station automatically; the rest use this pick.
                  </p>
                </div>
              </div>                  <p className="mt-3 text-[11px] leading-relaxed text-ink-faint">
                    Real models, no simulation — failing images never stop the run, identical
                    bytes are never re-processed, and progress is resumable.
                  </p>

              {/* ---- DISCOVERY REPORT ---- */}
              {realPhase === "discovered" && discovery && sourceFiles ? (
                <>
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {[
                      ["Images", discovery.images],
                      ["Dataset size", `${(discovery.totalBytes / 1024 / 1024).toFixed(1)} MB`],
                      ["Camera folders", new Set(sourceFiles.map((s) => parentDir(s.path))).size],
                      ["Stations found", discovery.stationsFound.length],
                    ].map(([label, value]) => (
                      <div key={String(label)} className="rounded-lg border border-edge bg-forest px-3 py-2.5">
                        <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">{label}</p>
                        <p className="mt-1 text-sm font-semibold tabular-nums text-ink">{value}</p>
                      </div>
                    ))}
                  </div>

                  {discovery.stationsFound.length > 0 ? (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                        Stations:
                      </span>
                      {discovery.stationsFound.map((id) => (
                        <span
                          key={id}
                          className="rounded-md border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent"
                        >
                          {id}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {/* Intake issue cards */}
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <div
                      className={`rounded-lg border px-3 py-2.5 ${
                        discovery.malformed.length > 0
                          ? "border-danger/40 bg-danger/8"
                          : "border-edge bg-forest"
                      }`}
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                        Malformed files
                      </p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                        {discovery.malformed.length}
                      </p>
                      {discovery.malformed.length > 0 ? (
                        <div className="mt-1.5 flex max-h-24 flex-col gap-0.5 overflow-y-auto">
                          {discovery.malformed.map((m) => (
                            <p key={m.path} className="truncate text-[10px] text-danger/90">
                              {m.name}: {m.malformed}
                            </p>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-0.5 text-[10px] text-ink-faint">All files pass the extension + content gate</p>
                      )}
                    </div>
                    <div
                      className={`rounded-lg border px-3 py-2.5 ${
                        discovery.missingMetadata.length > 0
                          ? "border-warn/40 bg-warn/8"
                          : "border-edge bg-forest"
                      }`}
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                        Missing metadata
                      </p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                        {discovery.missingMetadata.length}
                      </p>
                      {discovery.missingMetadata.length > 0 ? (
                        <div className="mt-1.5 flex max-h-24 flex-col gap-0.5 overflow-y-auto">
                          {discovery.missingMetadata.map((m) => (
                            <p key={m.path} className="truncate text-[10px] text-warn/90">
                              {m.name}: no camera/timestamp in the name
                            </p>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-0.5 text-[10px] text-ink-faint">Every file name carries camera + timestamp</p>
                      )}
                    </div>
                    <div
                      className={`rounded-lg border px-3 py-2.5 ${
                        discovery.duplicates.length > 0
                          ? "border-warn/40 bg-warn/8"
                          : "border-edge bg-forest"
                      }`}
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                        Duplicate images
                      </p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                        {discovery.duplicates.reduce((sum, d) => sum + d.paths.length - 1, 0)}
                      </p>
                      {discovery.duplicates.length > 0 ? (
                        <div className="mt-1.5 flex max-h-24 flex-col gap-0.5 overflow-y-auto">
                          {discovery.duplicates.map((d) => (
                            <p key={d.hash} className="truncate text-[10px] text-warn/90">
                              {d.paths.length} files share identical bytes
                            </p>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-0.5 text-[10px] text-ink-faint">No identical-byte repeats detected</p>
                      )}
                    </div>
                    <div
                      className={`rounded-lg border px-3 py-2.5 ${
                        discovery.sdMixups.length > 0
                          ? "border-warn/40 bg-warn/8"
                          : "border-edge bg-forest"
                      }`}
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                        SD-card mixups
                      </p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                        {discovery.sdMixups.length}
                      </p>
                      {discovery.sdMixups.length > 0 ? (
                        <div className="mt-1.5 flex max-h-24 flex-col gap-0.5 overflow-y-auto">
                          {discovery.sdMixups.map((m) => (
                            <p key={m.dir} className="truncate text-[10px] text-warn/90">
                              {m.dir}: {m.cameras.join(", ")}
                            </p>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-0.5 text-[10px] text-ink-faint">Each folder holds one camera&apos;s files</p>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void startRealRun()}
                      disabled={realNeedsFallback && fallbackStationId === ""}
                      className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-forest transition hover:bg-accent-dim disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Start Real Processing ({discovery.images - discovery.malformed.length} images)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRealPhase("setup");
                        setDiscovery(null);
                        setSourceFiles(null);
                      }}
                      className="rounded-lg border border-edge px-4 py-2 text-sm font-medium text-ink-muted transition hover:text-ink"
                    >
                      Choose a different folder
                    </button>
                  </div>
                  {realError ? (
                    <p className="mt-3 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
                      {realError}
                    </p>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}

          {/* ---- REAL RUNNING ---- */}
          {realPhase === "running" && realBatchId ? (
            <div className={surfaceClass("raised", "p-5")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-accent">
                    REAL PROCESSING RUN
                  </p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    <span className="data">{realBatchId}</span> ·{" "}
                    <span className="anim-pulse inline-block h-2 w-2 rounded-full bg-accent align-middle" />{" "}
                    live · {realResults.length}/{realDone} images ·{" "}
                    <span className="data">{realCurrent ?? "finishing…"}</span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setViewLogs((v) => !v);
                      if (!logs && realBatchId) void getBatchLog(realBatchId).then(setLogs);
                    }}
                    className="rounded-lg border border-edge px-3 py-1.5 text-xs font-medium text-ink-muted transition hover:text-ink"
                  >
                    {viewLogs ? "Hide logs" : "View logs"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      realCancelRef.current = true;
                      setRealCurrent(null);
                    }}
                    className="rounded-lg border border-edge px-3 py-1.5 text-xs font-medium text-ink-muted transition hover:text-ink"
                  >
                    Pause run
                  </button>
                </div>
              </div>

              {/* Real stage bars — cumulative counts, not decoration */}
              <div className="mt-5 flex flex-col gap-4">
                {REAL_STAGES.map((s, i) => (
                  <div key={s.key}>
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="font-medium text-ink">{s.label}</span>
                      <span className="data text-ink-muted">{realStagePct[i]}%</span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-forest">
                      <div
                        className="h-full rounded-full bg-accent transition-[width] duration-300"
                        style={{ width: `${realStagePct[i]}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Live counters — REAL numbers from the pipeline */}
              <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  ["Processed", realAgg.total],
                  ["Succeeded", realAgg.succeeded],
                  ["Failed", realAgg.failed],
                  ["Deduped", realAgg.deduped],
                  ["Tiger detections", realAgg.detections],
                  ["Observations", realAgg.observations],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-lg border border-edge bg-forest px-3 py-2.5">
                    <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">{label}</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                      {value.toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>

              {viewLogs ? (
                <pre className="mt-3 max-h-40 overflow-auto rounded-lg border border-edge bg-forest p-3 text-[10px] leading-relaxed text-ink-faint">
                  {logs || "No log lines yet."}
                </pre>
              ) : null}
            </div>
          ) : null}

          {/* ---- REAL RESULTS ---- */}
          {realPhase === "results" && realBatchId ? (
            <div className="flex flex-col gap-5">
              <div className={surfaceClass("resting", "p-5")}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[15px] font-semibold text-ink">Real Processing Complete</h2>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      <span className="data">{realBatchId}</span> ·{" "}
                      <span className="data">
                        {new Date().toLocaleString()}
                      </span>
                    </p>
                  </div>
                  <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                    REAL PROCESSING RESULTS
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
                  {[
                    ["Images", realDone],
                    ["Succeeded", realAgg.succeeded],
                    ["Failed", realAgg.failed],
                    ["Deduped", realAgg.deduped],
                    ["Tiger Detected", realAgg.detections],
                    ["Observations", realAgg.observations],
                    ["Alerts", realAlerts ?? "—"],
                  ].map(([label, value]) => (
                    <div key={String(label)} className="rounded-lg border border-edge bg-forest px-3 py-2.5">
                      <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">{label}</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                        {typeof value === "number" ? value.toLocaleString() : value}
                      </p>
                    </div>
                  ))}
                </div>

                {realAgg.failed > 0 ? (
                  <div className="mt-4 rounded-lg border border-danger/30 bg-danger/8 px-3 py-2.5">
                    <p className="text-xs font-semibold text-danger">
                      {realAgg.failed} failed images — the run continued (a failing image never stops a batch)
                    </p>
                    <div className="mt-1 flex max-h-28 flex-col gap-0.5 overflow-y-auto">
                      {realResults
                        .filter((r) => r.error)
                        .map((r, i) => (
                          <p key={i} className="text-[11px] text-danger/90">
                            {r.fileName}: {r.error}
                          </p>
                        ))}
                    </div>
                  </div>
                ) : null}

                {realAgg.deduped > 0 ? (
                  <p className="mt-3 text-[11px] text-ink-muted">
                    {realAgg.deduped} images were identical bytes to a previous run — skipped
                    by the persistent dedup store, not re-processed.
                  </p>
                ) : null}

                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <p className="text-[11px] text-ink-faint">
                    Run status persisted (<span className="data">{realBatchId}</span>) · verdicts from
                    the actual models · observations written to the store the dashboard reads.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setViewLogs((v) => !v);
                      if (!logs && realBatchId) void getBatchLog(realBatchId).then(setLogs);
                    }}
                    className="ml-auto rounded-md border border-edge px-2.5 py-1 text-[11px] font-medium text-ink-muted transition hover:bg-surface-2 hover:text-ink"
                  >
                    {viewLogs ? "Hide logs" : "View logs"}
                  </button>
                </div>
                {viewLogs ? (
                  <pre className="mt-2 max-h-40 overflow-auto rounded-lg border border-edge bg-forest p-3 text-[10px] leading-relaxed text-ink-faint">
                    {logs || "No log lines yet."}
                  </pre>
                ) : null}
              </div>

              {/* Tiger detections */}
              <div className={surfaceClass("resting", "p-5")}>
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                    Tiger Detections ({realResults.filter((r) => r.tigerCount > 0).length})
                  </p>
                </div>
                {realResults.filter((r) => r.tigerCount > 0).length > 0 ? (
                  <div className="mt-3 flex flex-col gap-2">
                    {realResults
                      .filter((r) => r.tigerCount > 0)
                      .slice(0, PAGE_SIZE)
                      .map((r, i) => {
                        const badge = STATUS_BADGE[r.outcomeStatus];
                        return (
                          <div
                            key={`${r.imageId}-${i}`}
                            className="flex items-center gap-3 rounded-lg border border-edge bg-forest px-3 py-2.5"
                          >
                            {r.thumbnail ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={r.thumbnail}
                                alt={`Tiger crop ${r.fileName}`}
                                className="h-12 w-12 shrink-0 rounded-md border border-edge object-cover"
                              />
                            ) : (
                              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-edge bg-surface">
                                <PawIcon size={18} className="text-ink-muted" />
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="data text-sm font-medium text-ink">{r.fileName}</span>
                                <span className="text-xs text-ink-muted">
                                  Tiger:{" "}
                                  <span className="data font-semibold text-ink">
                                    {r.identification?.bestMatch ?? "UNKNOWN"}
                                  </span>
                                </span>
                                {r.identification?.similarity !== undefined ? (
                                  <span className="text-xs text-ink-muted">
                                    Match: <span className="data">{Math.round(r.identification.similarity * 100)}%</span>
                                  </span>
                                ) : null}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink-muted">
                                <span>
                                  Detection:{" "}
                                  <span className="data">
                                    {r.tigerScore !== undefined
                                      ? `${Math.round(r.tigerScore * 100)}%`
                                      : "—"}
                                  </span>
                                </span>
                                {r.observationId ? (
                                  <span className="text-accent">observation {r.observationId}</span>
                                ) : null}
                                <span className="data text-ink-faint">{r.analyzedAt.slice(0, 16)}</span>
                              </div>
                            </div>
                            <span
                              className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                            >
                              {badge.icon}
                              {badge.label}
                            </span>
                          </div>
                        );
                      })}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-ink-faint">No tiger detections in this batch.</p>
                )}
              </div>

              {/* Verify detections — real crops from the pipeline */}
              {realCandidates.length > 0 ? (
                <VerifyGrid
                  candidates={realCandidates}
                  verdicts={verdicts}
                  onToggle={toggleVerdict}
                  footnote="Crops shown are the actual tiger boxes the real pipeline extracted (YOLO sidecar path). Verdicts are recorded for this run only."
                />
              ) : null}

              <div className="flex flex-wrap gap-2">
                <Link
                  href="/alerts"
                  className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-forest transition hover:bg-accent-dim"
                >
                  View Alerts
                </Link>
                <Link
                  href="/review"
                  className="rounded-lg border border-accent/50 px-4 py-2 text-sm font-medium text-accent transition hover:bg-accent/10"
                >
                  Open Review Queue
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setRealPhase("setup");
                    setDiscovery(null);
                    setSourceFiles(null);
                    setRealResults([]);
                    setRealFinished(false);
                    setResumable(null);
                    setResumeManifest(null);
                  }}
                  className="rounded-lg border border-edge px-4 py-2 text-sm font-medium text-ink-muted transition hover:text-ink"
                >
                  Start new run
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      {/* ==================== DEMO MODE ==================== */}
      {mode === "demo" ? (
        <>
          {phase === "setup" ? (
            <div className={surfaceClass("resting", "p-5")}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-[15px] font-semibold text-ink">New Processing Run</h2>
                <span className="rounded-full border border-warn/40 bg-warn/10 px-2.5 py-0.5 text-[11px] font-semibold text-warn">
                  SIMULATED DEMONSTRATION
                </span>
              </div>

              <div className="mt-4 flex flex-col items-center gap-3 rounded-xl border border-dashed border-edge bg-forest px-4 py-8">
                <span className="flex h-11 w-11 items-center justify-center rounded-lg border border-edge bg-surface text-ink-muted">
                  <CameraIcon size={20} />
                </span>
                <p className="text-sm font-medium text-ink">Pench Demo Camera-Trap Dataset</p>
                <p className="text-[11px] uppercase tracking-[0.14em] text-ink-faint">
                  SD card / camera-station directory · detected
                </p>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ["Camera folders", "4"],
                  ["Images", "100"],
                  ["Dataset size", "~46 MB"],
                  ["Expected tiger sightings", "~12"],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-lg border border-edge bg-forest px-3 py-2.5">
                    <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">{label}</p>
                    <p className="mt-1 text-sm font-semibold text-ink">{value}</p>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[11px] text-ink-faint">
                A concrete 100-frame demo batch — 85 blank, ~12 tiger sightings, 3 other-wildlife
                candidates. Every retained frame is shown in the results so you can double-check the
                tiger sightings yourself.
              </p>

              <button
                type="button"
                onClick={startRun}
                className="mt-4 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-forest transition hover:bg-accent-dim"
              >
                Start Processing Run
              </button>
            </div>
          ) : null}

          {error ? (
            <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
              {error}
            </p>
          ) : null}

          {runningDemo ? (
            <div className={surfaceClass("raised", "p-5")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                  Processing Run {runNo}
                </p>
                <p className="text-sm font-semibold tabular-nums text-accent">
                  <span className="anim-pulse inline-block h-2 w-2 rounded-full bg-accent align-middle" />{" "}
                  {processedValue.toLocaleString()} / {TOTAL_IMAGES.toLocaleString()} images
                </p>
              </div>

              <div className="mt-5 flex flex-col gap-4">
                {PIPELINE_STAGES.map((s, i) => (
                  <div key={s.label}>
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="font-medium text-ink">{s.label}</span>
                      <span className="data text-ink-muted">{stagePct[i]}%</span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-forest">
                      <div
                        className="h-full rounded-full bg-accent transition-[width] duration-200"
                        style={{ width: `${stagePct[i]}%` }}
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-ink-faint">{s.note}</p>
                  </div>
                ))}
              </div>

              <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {counters.map((c) => (
                  <div key={c.key} className="rounded-lg border border-edge bg-forest px-3 py-2.5">
                    <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">{c.label}</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                      {c.value.toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {phase === "triage" && summary ? (
            <div className="flex flex-col gap-5">
              <div className={surfaceClass("spotlight", "p-5")}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[15px] font-semibold text-ink">Blank Image Triage</h2>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      Nothing is deleted automatically — quarantined frames are reversible.
                    </p>
                  </div>
                  <span className="rounded-full border border-warn/40 bg-warn/10 px-2.5 py-0.5 text-[11px] font-semibold text-warn">
                    SIMULATED DEMONSTRATION
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-3">
                  <div className="rounded-lg border border-edge bg-forest px-3 py-2.5">
                    <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">Total images</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                      {TOTAL_IMAGES.toLocaleString()}
                    </p>
                  </div>
                  <div className="rounded-lg border border-edge bg-forest px-3 py-2.5">
                    <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">Retained</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-accent">
                      {retained.toLocaleString()}
                    </p>
                  </div>
                  <div className="rounded-lg border border-warn/30 bg-warn/8 px-3 py-2.5">
                    <p className="text-[10px] uppercase tracking-[0.14em] text-warn">Quarantined</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-warn">
                      {quarantined.toLocaleString()}
                    </p>
                  </div>
                </div>

                <p className="mt-4 text-[11px] text-ink-muted">
                  Quarantined: <span className="data">{quarantined.toLocaleString()} frames</span> ·{" "}
                  <span className="data">≈ {savedGb.toFixed(1)} GB</span> ·{" "}
                  <span className="data">≈ {savedHours.toFixed(0)} h</span> of manual review saved
                </p>

                <div className="mt-4 rounded-lg border border-edge bg-forest px-4 py-3">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="blank-threshold"
                      className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted"
                    >
                      Blank confidence threshold
                    </label>
                    <span className="data text-sm font-semibold text-ink">{threshold}%</span>
                  </div>
                  <input
                    id="blank-threshold"
                    type="range"
                    min={80}
                    max={99}
                    step={1}
                    value={threshold}
                    onChange={(e) => setThresholdWithUndo(Number(e.target.value))}
                    className="mt-2 w-full accent-[#3d7a48]"
                  />
                  <div className="mt-1 flex justify-between text-[10px] text-ink-faint">
                    <span>80% — more aggressive</span>
                    <span>99% — more cautious</span>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setShowQuarantine((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs font-medium text-ink-muted transition hover:text-ink"
                  >
                    <EyeIcon size={13} />
                    {showQuarantine ? "Hide quarantine" : "View quarantine"}
                  </button>
                  <button
                    type="button"
                    onClick={undoThreshold}
                    disabled={undoStack.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs font-medium text-ink-muted transition hover:text-ink disabled:opacity-40"
                  >
                    <RefreshIcon size={13} />
                    Undo last action{undoStack.length > 0 ? ` (${undoStack.length})` : ""}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPhase("results")}
                    className="ml-auto rounded-lg bg-accent px-4 py-1.5 text-xs font-medium text-forest transition hover:bg-accent-dim"
                  >
                    View Run Results
                  </button>
                </div>
              </div>

              {showQuarantine ? (
                <div className={surfaceClass("resting", "p-5")}>
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                      Quarantine samples
                    </p>
                    <p className="text-[11px] text-ink-muted">
                      2 near-threshold frames flagged for manual review before deletion
                    </p>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    {QUARANTINE_SAMPLES.map((s, i) => (
                      <div
                        key={i}
                        className={`rounded-lg border p-1.5 ${
                          s.label === "SUBJECT"
                            ? "border-warn/50 bg-warn/8"
                            : "border-edge bg-forest"
                        }`}
                      >
                        <div
                          className="relative aspect-video overflow-hidden rounded-md border border-edge"
                          style={{ background: s.gradient }}
                        >
                          <div className="absolute inset-x-0 top-1/2 h-px bg-white/8" />
                        </div>
                        <div className="mt-1.5 flex items-center justify-between px-0.5">
                          <span
                            className={`data text-[10px] font-semibold ${
                              s.label === "SUBJECT" ? "text-warn" : "text-ink-muted"
                            }`}
                          >
                            {s.label}
                          </span>
                          <span className="data text-[10px] text-ink-faint">{s.conf.toFixed(1)}%</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 text-[11px] text-ink-faint">
                    Low-confidence frames near the threshold are kept out of automatic deletion —
                    an operator reviews them before quarantine is final.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {phase === "results" && summary && demoResult ? (
            <div className="flex flex-col gap-5">
              <div className={surfaceClass("resting", "p-5")}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[15px] font-semibold text-ink">Run {runNo} Complete</h2>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      <span className="data">{demoResult.batchId}</span> · Demo dataset ·{" "}
                      <span className="data">{new Date(demoResult.completedAt).toLocaleString()}</span>
                    </p>
                  </div>
                  <span className="rounded-full border border-warn/40 bg-warn/10 px-2.5 py-0.5 text-[11px] font-semibold text-warn">
                    SIMULATED DEMONSTRATION RESULTS
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
                  {[
                    ["Images Processed", summary.imagesProcessed],
                    ["Blank Quarantined", summary.imagesFiltered],
                    ["Tiger Detected", summary.verifiedTigers],
                    ["Other Wildlife", summary.otherWildlife ?? 0],
                    ["Human Detected", summary.humanDetected ?? 0],
                    ["Needs Review", summary.reviewRequired],
                    ["Alerts", summary.alerts],
                  ].map(([label, value]) => (
                    <div key={String(label)} className="rounded-lg border border-edge bg-forest px-3 py-2.5">
                      <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">{label}</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums text-ink">
                        {typeof value === "number" ? value.toLocaleString() : value}
                      </p>
                    </div>
                  ))}
                </div>

                <p className="mt-5 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                  Processing Breakdown
                </p>
                <div className="mt-2 overflow-x-auto rounded-lg border border-edge bg-forest">
                  <table className="w-full min-w-[420px] text-left text-sm">
                    <tbody className="divide-y divide-edge/70">
                      {[
                        ["Images received", summary.imagesProcessed],
                        ["Blank / unusable quarantined", summary.imagesFiltered],
                        ["Quality accepted", summary.imagesAccepted],
                        ["Other wildlife", summary.otherWildlife ?? 0],
                        ["Human detected (privacy)", summary.humanDetected ?? 0],
                        ["Tiger candidates", summary.tigerCandidates],
                        ["Species check rejected", summary.candidatesRejected],
                        ["Verified tigers", summary.verifiedTigers],
                        ["Known matches", summary.knownMatches],
                        ["Possible matches", summary.possibleMatches],
                        ["Unknown individuals", summary.unknownIndividuals],
                        ["Alerts", summary.alerts],
                        ["Review required", summary.reviewRequired],
                        ["Failed images", summary.failures],
                      ].map(([label, value]) => (
                        <tr key={String(label)}>
                          <td className="px-4 py-2 text-ink-muted">{label}</td>
                          <td className="px-4 py-2 text-right font-semibold tabular-nums text-ink">
                            {typeof value === "number" ? value.toLocaleString() : value}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-[11px] text-ink-faint">
                  Successfully processed: {summary.successes.toLocaleString()} · Failed:{" "}
                  {summary.failures}
                </p>

                {demoResult.errors.length > 0 ? (
                  <div className="mt-4 rounded-lg border border-danger/30 bg-danger/8 px-3 py-2.5">
                    <p className="text-xs font-semibold text-danger">Failed images (batch continued)</p>
                    <div className="mt-1 flex flex-col gap-1">
                      {demoResult.errors.map((e, i) => (
                        <p key={i} className="text-[11px] text-danger/90">
                          {e.imageId}: {e.message}
                        </p>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              <div className={surfaceClass("resting", "p-5")}>
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                    Tiger Detections ({detections.length.toLocaleString()})
                  </p>
                  {detections.length > PAGE_SIZE ? (
                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        disabled={clampedPage === 0}
                        onClick={() => setPage((pg) => Math.max(0, pg - 1))}
                        className="rounded-md border border-edge px-2 py-1 text-ink-muted transition hover:text-ink disabled:opacity-40"
                      >
                        ← Prev
                      </button>
                      <span className="tabular-nums text-ink-faint">
                        {clampedPage + 1} / {pageCount}
                      </span>
                      <button
                        type="button"
                        disabled={clampedPage >= pageCount - 1}
                        onClick={() => setPage((pg) => Math.min(pageCount - 1, pg + 1))}
                        className="rounded-md border border-edge px-2 py-1 text-ink-muted transition hover:text-ink disabled:opacity-40"
                      >
                        Next →
                      </button>
                    </div>
                  ) : null}
                </div>

                {pageRows.length > 0 ? (
                  <div className="mt-3 flex flex-col gap-2">
                    {pageRows.map((d, i) => {
                      const badge = STATUS_BADGE[d.status];
                      return (
                        <div
                          key={`${d.imageId}-${d.index}-${i}`}
                          className="flex items-center gap-3 rounded-lg border border-edge bg-forest px-3 py-2.5"
                        >
                          {d.thumbnail ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={d.thumbnail}
                              alt={`Tiger crop ${d.imageId}`}
                              className="h-12 w-12 shrink-0 rounded-md border border-edge object-cover"
                            />
                          ) : (
                            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-edge bg-surface">
                              <PawIcon
                                size={18}
                                className={d.status === "rejected" ? "text-ink-faint" : "text-ink-muted"}
                              />
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="data text-sm font-medium text-ink">{d.imageId}</span>
                              {d.index > 1 ? (
                                <span className="data text-xs text-ink-faint">Tiger #{d.index}</span>
                              ) : null}
                              <span className="text-xs text-ink-muted">
                                {d.cameraId} · {d.stationName}
                              </span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink-muted">
                              <span>
                                Tiger:{" "}
                                <span className="data font-semibold text-ink">{d.tigerId ?? "UNKNOWN"}</span>
                              </span>
                              <span>
                                Detection: <span className="data">{(d.yoloConfidence * 100).toFixed(0)}%</span>
                              </span>
                              {d.dinoSimilarity !== null ? (
                                <span>
                                  Match: <span className="data">{(d.dinoSimilarity * 100).toFixed(0)}%</span>
                                </span>
                              ) : null}
                              <span className="data text-ink-faint">
                                {new Date(d.timestamp).toLocaleString()}
                              </span>
                            </div>
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                          >
                            {badge.icon}
                            {badge.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-ink-faint">No tiger detections in this batch.</p>
                )}
              </div>

              {candidates.length > 0 ? (
                <VerifyGrid
                  candidates={candidates}
                  verdicts={verdicts}
                  onToggle={toggleVerdict}
                  footnote="Photos are bundled demo frames (Wikimedia Commons stand-ins, attributed in data/gallery/README.md) — not the actual Pench individuals. Verdicts are recorded for this run only and are not written to the observation store."
                />
              ) : null}

              <div className={surfaceClass("resting", "p-5")}>
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                  Alerts Generated (simulated)
                </p>
                <div className="mt-3 flex flex-col gap-2">
                  {demoAlerts()
                    .slice(0, summary.alerts)
                    .map((a) => (
                      <div
                        key={a.tigerId + a.type}
                        className="flex items-start gap-3 rounded-lg border border-edge bg-forest px-3 py-2.5"
                      >
                        <SirenIcon size={16} className="mt-0.5 shrink-0 text-warn" />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-ink">
                            {a.type.toUpperCase()} · {a.tigerName} ({a.tigerId})
                          </p>
                          <p className="mt-0.5 text-xs text-ink-muted">
                            {a.cameraId} · {a.stationName}
                          </p>
                          <p className="mt-0.5 text-[11px] text-ink-faint">{a.detail}</p>
                        </div>
                        <span className="rounded-md border border-warn/40 bg-warn/10 px-2 py-0.5 text-[11px] font-semibold text-warn">
                          REVIEW REQUIRED
                        </span>
                      </div>
                    ))}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setPhase("triage")}
                  className="rounded-lg border border-edge px-4 py-2 text-sm font-medium text-ink-muted transition hover:text-ink"
                >
                  Back to triage
                </button>
                <Link
                  href="/alerts"
                  className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-forest transition hover:bg-accent-dim"
                >
                  View Alerts
                </Link>
                <Link
                  href="/review"
                  className="rounded-lg border border-accent/50 px-4 py-2 text-sm font-medium text-accent transition hover:bg-accent/10"
                >
                  Open Review Queue
                </Link>
                <button
                  type="button"
                  onClick={reset}
                  className="rounded-lg border border-edge px-4 py-2 text-sm font-medium text-ink-muted transition hover:text-ink"
                >
                  Start new run
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      {/* Recent batch runs — demo history + persisted REAL runs */}
      <div className="rounded-xl border border-edge bg-surface p-5">
        <div className="flex items-center justify-between">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
            Recent Processing Runs
          </p>
          <button
            type="button"
            onClick={() => getBatchHistory().then(setHistory)}
            className="text-xs text-ink-faint underline hover:text-ink-muted"
          >
            refresh
          </button>
        </div>
        <div className="mt-3 flex flex-col gap-2">
          {history.slice(0, 5).map((r) => (
            <div
              key={r.batchId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-edge bg-forest px-3 py-2.5 text-xs"
            >
              <span className="font-semibold text-ink">{r.batchId}</span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                  r.simulated
                    ? "border-warn/40 bg-warn/10 text-warn"
                    : "border-accent/40 bg-accent/10 text-accent"
                }`}
              >
                {r.simulated ? "simulated" : "REAL"}
              </span>
              <span className="text-ink-muted">{r.label}</span>
              <span className="text-ink-faint">{r.startedAt.slice(0, 10)}</span>
              <span className="ml-auto tabular-nums text-ink-muted">
                {r.images.toLocaleString()} images · {r.detections.toLocaleString()} detections ·{" "}
                {r.alerts} alerts · <span className="text-accent">{r.status}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
