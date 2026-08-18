"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  analyzePhoto,
  recordDetections,
  type PhotoAnalysisResult,
} from "@/app/actions";
import {
  AlertTriangleIcon,
  BoltIcon,
  CheckCircleIcon,
  CheckIcon,
  PawIcon,
  SparkleIcon,
  SquareIcon,
} from "@/components/ui/icons";
import type { Identification } from "@/lib/pipeline/real/pipeline";
import type { CameraStation, Tiger } from "@/lib/types";
import { validateImageFileMeta } from "@/lib/upload/validate";

const VERDICT_STYLE: Record<
  PhotoAnalysisResult["verdict"],
  { dot: string; label: string; tone: string }
> = {
  tiger: {
    dot: "#6faf7b",
    label: "Tiger detected",
    tone: "text-accent",
  },
  possible: {
    dot: "#d9a441",
    label: "Possible tiger — inspect manually",
    tone: "text-warn",
  },
  none: {
    dot: "#9ca8a0",
    label: "No tiger detected",
    tone: "text-ink-muted",
  },
};

const ZONES = ["Core", "Buffer", "Village-adjacent"] as const;

/** The real pipeline, in order — the live step tracker mirrors it. */
const ANALYZE_STAGES = [
  "Image quality check",
  "YOLO-World detection",
  "ViT species verification",
  "Tiger crop extraction",
  "DINOv2 individual identification",
  "Gallery match",
] as const;

/** Stable per-detection key (1-based, matches the UI numbering). */
function detectionKey(index: number): string {
  return `det-${index + 1}`;
}

interface TigerPresencePanelProps {
  stations: CameraStation[];
  tigers: Tiger[];
}

interface RecordState {
  saving: boolean;
  done: {
    observationId: string;
    alertsCreated: number;
    duplicate: boolean;
  } | null;
  error: string | null;
}

/** P0: one save state per detection — each tiger is saved independently. */
type RecordsByDetection = Record<string, RecordState>;

type TigerByDetection = Record<string, string>;

function IdentificationChip({ id }: { id: Identification }) {
  if (id.status === "confident") {
    return (
      <span
        title={`Best visual match: ${id.bestMatch} · visual similarity ${(id.similarity * 100).toFixed(0)}%`}
        className="inline-flex items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent"
      >
        <CheckIcon size={13} className="shrink-0" />
        <span>
          CONFIDENT MATCH · {id.bestMatch} · {(id.similarity * 100).toFixed(0)}%
        </span>
      </span>
    );
  }
  if (id.status === "possible") {
    return (
      <span
        title={`Best visual match: ${id.bestMatch} · visual similarity ${(id.similarity * 100).toFixed(0)}%`}
        className="inline-flex items-center gap-1.5 rounded-md border border-warn/40 bg-warn/10 px-2.5 py-1 text-xs font-semibold text-warn"
      >
        <AlertTriangleIcon size={13} className="shrink-0" />
        <span>
          POSSIBLE MATCH · {id.bestMatch} · {(id.similarity * 100).toFixed(0)}%
        </span>
      </span>
    );
  }
  if (id.status === "unknown") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-forest px-2.5 py-1 text-xs font-semibold text-ink-muted">
        <SparkleIcon size={13} className="shrink-0" />
        <span>UNKNOWN INDIVIDUAL</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-forest px-2.5 py-1 text-xs font-medium text-ink-faint">
      identification unavailable
    </span>
  );
}

export default function TigerPresencePanel({
  stations,
  tigers,
}: TigerPresencePanelProps) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [result, setResult] = useState<PhotoAnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stationId, setStationId] = useState("");
  const [records, setRecords] = useState<RecordsByDetection>({});
  const [tigerByDetection, setTigerByDetection] = useState<TigerByDetection>({});
  const [stageIdx, setStageIdx] = useState(-1);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  /** Last analysis invocation — Retry re-runs exactly that. */
  const lastRun = useRef<(() => void) | null>(null);

  /**
   * Live pipeline step tracker — advances stage-by-stage while a run is
   * in flight, then the result panel takes over. The cadence is a UI
   * affordance; the real stage outputs arrive with the result.
   */
  useEffect(() => {
    if (!analyzing) {
      setStageIdx(-1);
      return;
    }
    let i = 0;
    const id = setInterval(() => {
      setStageIdx(i);
      i += 1;
      if (i >= ANALYZE_STAGES.length) clearInterval(id);
    }, 450);
    return () => clearInterval(id);
  }, [analyzing]);

  function onFile(next: File | null) {
    // Client-side gate: reject unsupported / oversized files before they
    // are sent anywhere (the server re-validates on arrival).
    if (next) {
      const metaError = validateImageFileMeta({
        name: next.name,
        type: next.type,
        size: next.size,
      });
      if (metaError) {
        setFile(null);
        setPreviewUrl(null);
        setResult(null);
        setRecords({});
        setTigerByDetection({});
        setError(metaError);
        return;
      }
    }
    setFile(next);
    setResult(null);
    setError(null);
    setRecords({});
    setTigerByDetection({});
    if (next) {
      setPreviewUrl(URL.createObjectURL(next));
    } else {
      setPreviewUrl(null);
    }
  }

  async function run(formData: FormData, label: string) {
    setAnalyzing(true);
    setError(null);
    setResult(null);
    setRecords({});
    setTigerByDetection({});
    try {
      const res = await analyzePhoto(formData);
      setResult({ ...res, fileName: label });
      // P0: pre-fill each detection from ITS OWN confident match. Anything
      // below the confident threshold stays unassigned → human review.
      const prefill: TigerByDetection = {};
      (res.identificationByDetection ?? []).forEach((id, i) => {
        const det = res.detections?.[i];
        if (!det) return;
        const detectionId = detectionKey(i);
        if (id?.status === "confident" && id.bestMatch) {
          prefill[detectionId] = id.bestMatch;
        }
      });
      setTigerByDetection(prefill);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analysis failed");
    } finally {
      setAnalyzing(false);
    }
  }

  function analyzeUpload() {
    if (!file) return;
    const fd = new FormData();
    fd.append("photo", file);
    lastRun.current = analyzeUpload;
    run(fd, file.name);
  }

  /**
   * Save ONE detection independently (P0): its own tiger choice, its own
   * confidence, its own identification. Saving unidentified sends that
   * single detection to the review queue.
   */
  async function saveDetection(index: number) {
    if (!result || result.verdict !== "tiger") return;
    if (!stationId) {
      setRecords((prev) => ({
        ...prev,
        [detectionKey(index)]: {
          saving: false,
          done: null,
          error: "Pick the camera station first.",
        },
      }));
      return;
    }
    const det = result.detections?.[index];
    if (!det) return;
    const key = detectionKey(index);
    setRecords((prev) => ({ ...prev, [key]: { saving: true, done: null, error: null } }));
    try {
      const res = await recordDetections({
        stationId,
        analyzedAt: result.analyzedAt,
        fileName: result.fileName,
        imageHash: result.imageHash,
        detections: [
          {
            detectionId: key,
            tigerId: tigerByDetection[key] || null,
            tigerScore: det.confidence,
            identification: result.identificationByDetection?.[index] ?? undefined,
            bbox: det.bbox,
          },
        ],
      });
      const saved = res.saved[0];
      setRecords((prev) => ({
        ...prev,
        [key]: {
          saving: false,
          done: {
            observationId: saved?.observationId ?? "",
            alertsCreated: res.alertsCreated,
            duplicate: saved?.duplicate ?? false,
          },
          error: null,
        },
      }));
      router.refresh();
    } catch (err) {
      setRecords((prev) => ({
        ...prev,
        [key]: {
          saving: false,
          done: null,
          error: err instanceof Error ? err.message : "Failed to save the detection.",
        },
      }));
    }
  }

  const verdict = result ? VERDICT_STYLE[result.verdict] : null;
  const top = result?.top ?? [];
  const qualityFiltered = result?.quality?.usable === false;
  const verifiedDetections = (result?.detections ?? []).filter(
    (d) => d.verification.status === "tiger",
  );
  const rejectedDetections = (result?.detections ?? []).filter(
    (d) => d.verification.status === "rejected",
  );
  const identification = result?.identification ?? null;
  const identificationByDetection = result?.identificationByDetection ?? [];
  const verifiedIndices = (result?.detections ?? [])
    .map((d, i) => (d.verification.status === "tiger" ? i : -1))
    .filter((i) => i >= 0);
  const multiTiger = verifiedDetections.length > 1;
  const sortedStations = [...stations].sort((a, b) =>
    a.zone === b.zone ? a.id.localeCompare(b.id) : a.zone.localeCompare(b.zone),
  );
  const sortedTigers = [...tigers].sort((a, b) => a.id.localeCompare(b.id));

  return (
    <div className="rounded-xl border border-edge bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Camera Trap Analysis</h2>
        </div>
      </div>

      {/* Upload area */}
      <div
        onClick={() => inputRef.current?.click()}
        onDragEnter={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setDragging(false);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          onFile(e.dataTransfer.files?.[0] ?? null);
        }}
        className={`mt-5 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-forest px-6 py-12 text-center transition-all duration-base ${
          dragging
            ? "border-accent/70 bg-accent/5 shadow-spotlight motion-safe:scale-[1.01]"
            : "border-edge hover:border-accent/60 hover:bg-surface-2/40"
        }`}
      >
        {previewUrl ? (
          <div className="rounded-lg border border-edge bg-surface p-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt="Selected photo"
              className="max-h-60 rounded-md object-contain"
            />
          </div>
        ) : (
          <>
            <svg
              viewBox="0 0 24 24"
              className="h-9 w-9 text-ink-faint"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.4}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <circle cx="9" cy="10" r="1.6" />
              <path d="m5 18 5-5 3.5 3.5 3-3 2.5 2.5" />
            </svg>
            <p className="mt-1 text-sm font-medium text-ink-muted">Upload Image</p>
            <p className="text-xs text-ink-faint">
              Drag &amp; drop your camera image here or browse
            </p>
            <p className="mt-1 text-[10px] uppercase tracking-[0.16em] text-ink-faint">
              JPG • JPEG • PNG
            </p>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          accept=".jpg,.jpeg,.png,image/jpeg,image/png"
          className="hidden"
          onChange={(e) => onFile(e.target.files?.[0] ?? null)}
        />
      </div>

      {file ? (
        <div className="mt-4 flex items-center justify-between gap-3">
          <p className="truncate text-sm text-ink-muted">{file.name}</p>
          <button
            disabled={analyzing}
            onClick={analyzeUpload}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-forest transition hover:bg-accent-dim disabled:opacity-50"
          >
            {analyzing ? "Analyzing…" : "Analyze photo"}
          </button>
        </div>
      ) : null}

      {analyzing ? (
        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-edge bg-forest p-4">
          <div className="flex items-center justify-between">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
              Pipeline
            </p>
            <span className="text-[11px] text-ink-faint">
              stage{" "}
              <span className="data">{Math.min(stageIdx + 1, ANALYZE_STAGES.length)}</span>{" "}
              / <span className="data">{ANALYZE_STAGES.length}</span>
            </span>
          </div>
          <ol className="flex flex-col gap-1.5">
            {ANALYZE_STAGES.map((label, i) => {
              const state =
                i < stageIdx ? "done" : i === stageIdx ? "active" : "pending";
              return (
                <li
                  key={label}
                  className={`flex items-center gap-2 text-xs transition-colors ${
                    state === "done"
                      ? "text-accent"
                      : state === "active"
                        ? "text-ink"
                        : "text-ink-faint"
                  }`}
                >
                  {state === "done" ? (
                    <CheckIcon size={12} className="shrink-0" />
                  ) : state === "active" ? (
                    <span className="anim-pulse h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                  ) : (
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink-faint/40" />
                  )}
                  <span className="font-medium">{label}</span>
                </li>
              );
            })}
          </ol>
          <p className="text-[11px] text-ink-faint">
            First call loads the models — YOLO, ViT and DINOv2 — and may take a
            minute. Stage order mirrors the real pipeline.
          </p>
        </div>
      ) : null}

      {error ? (
        <p className="mt-4 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      ) : null}

      {result && verdict ? (
        <div className="mt-5 flex flex-col gap-5">
          {/* Final verdict + identification banner */}
          <div className="flex flex-wrap items-center gap-3">
            <div
              className={`flex items-center gap-2.5 rounded-lg border px-4 py-3 ${
                qualityFiltered
                  ? "border-danger/40 bg-danger/10"
                  : result.verdict === "tiger"
                    ? "border-accent/40 bg-accent/8"
                    : result.verdict === "possible"
                      ? "border-warn/40 bg-warn/8"
                      : "border-edge bg-forest"
              }`}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ background: qualityFiltered ? "#e05d4a" : verdict.dot }}
                aria-hidden
              />
              <span
                className={`text-sm font-semibold ${
                  qualityFiltered
                    ? "text-danger"
                    : result.verdict === "tiger"
                      ? "text-accent"
                      : verdict.tone
                }`}
              >
                {qualityFiltered ? (
                  <>
                    <AlertTriangleIcon size={14} className="shrink-0" />
                    IMAGE FILTERED — NOT ANALYZED
                  </>
                ) : result.verdict === "tiger" ? (
                  <>
                    <PawIcon size={14} className="shrink-0" />
                    {multiTiger
                      ? `${verifiedDetections.length} TIGERS DETECTED`
                      : "TIGER DETECTED"}
                  </>
                ) : (
                  verdict.label
                )}
              </span>
            </div>
            {identification ? <IdentificationChip id={identification} /> : null}
          </div>

          {qualityFiltered && result.quality ? (
            <p className="flex items-start gap-1.5 rounded-lg border border-danger/30 bg-danger/8 px-3 py-2.5 text-xs text-danger">
              <AlertTriangleIcon size={12} className="mt-0.5 shrink-0" />
              <span>
                IMAGE FILTERED — Reason: {result.quality.reason}. The expensive
                detection models were not run.
              </span>
            </p>
          ) : null}

          {result.cached ? (
            <p className="flex items-start gap-1.5 rounded-lg border border-accent/30 bg-accent/8 px-3 py-2.5 text-xs text-accent">
              <BoltIcon size={12} className="mt-0.5 shrink-0" />
              <span>
                Returned from the processed-image cache — these exact bytes were
                already analyzed, so YOLO, ViT and DINOv2 were not re-run.
              </span>
            </p>
          ) : null}

          {result.engine === "unavailable" && result.aiError ? (
            <div className="rounded-xl border border-danger/40 bg-danger/10 p-4">
              <p className="text-sm font-semibold text-danger">
                AI SERVICE UNAVAILABLE
              </p>
              <p className="mt-1 text-xs text-danger/90">
                {result.aiError.message}
              </p>
              <button
                type="button"
                disabled={analyzing}
                onClick={() => lastRun.current?.()}
                className="mt-3 rounded-lg border border-danger/50 px-3 py-1.5 text-xs font-medium text-danger transition hover:bg-danger/10 disabled:opacity-50"
              >
                Retry
              </button>
            </div>
          ) : null}

          {/* Ensemble path — full pipeline stages */}
          {result.engine === "yolo-vit-ensemble" ? (
            <div className="flex flex-col gap-4">
              {/* Camera image + annotated result */}
              {result.annotatedDataUrl ? (
                <div className="overflow-hidden rounded-xl border border-edge bg-forest">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={result.annotatedDataUrl}
                    alt="Detection result with bounding boxes"
                    className="max-h-[420px] w-full object-contain"
                  />
                </div>
              ) : null}

              {/* Stage list */}
              <div className="rounded-xl border border-edge bg-forest p-4">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                  AI processing pipeline
                </p>

                <ol className="mt-3 space-y-3">
                  {/* 1 · Image quality */}
                  <li className="flex items-start gap-3">
                    <span className="mt-0.5 text-ink-faint">1</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-ink">Image Quality</p>
                      {result.quality ? (
                        result.quality.usable ? (
                          <p className="text-xs text-accent">
                            ✓ Acceptable · quality score{" "}
                            <span className="data">{(result.quality.qualityScore * 100).toFixed(0)}%</span>
                          </p>
                        ) : (
                          <p className="flex items-start gap-1.5 text-xs text-danger">
                            <AlertTriangleIcon size={12} className="mt-0.5 shrink-0" />
                            <span>Filtered — {result.quality.reason}</span>
                          </p>
                        )
                      ) : (
                        <p className="text-xs text-ink-faint">not checked</p>
                      )}
                    </div>
                  </li>

                  {/* 2 · YOLO-World detection (per box, own confidence) */}
                  <li className="flex items-start gap-3">
                    <span className="mt-0.5 text-ink-faint">2</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-ink">
                        YOLO-World Detection
                      </p>
                      {result.detections && result.detections.length > 0 ? (
                        <div className="mt-1 space-y-1">
                          {result.detections.map((d, i) => (
                            <p key={i} className="text-xs text-ink-muted">
                              Box {i + 1}:{" "}
                              {d.verification.status === "tiger" ? (
                                <PawIcon
                                  size={12}
                                  className="inline-block shrink-0 align-[-2px] text-accent"
                                />
                              ) : (
                                <SquareIcon
                                  size={12}
                                  className="inline-block shrink-0 align-[-2px] text-ink-faint"
                                />
                              )}{" "}
                              Detection confidence{" "}
                              <span className="data font-medium text-ink">
                                {(d.confidence * 100).toFixed(0)}%
                              </span>{" "}
                              <span className="data text-ink-faint">
                                [({Math.round(d.bbox.x1)},{Math.round(d.bbox.y1)})–
                                ({Math.round(d.bbox.x2)},{Math.round(d.bbox.y2)})]
                              </span>
                            </p>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-ink-muted">
                          No tiger candidate detected.
                        </p>
                      )}
                    </div>
                  </li>

                  {/* 3 · ViT verification */}
                  <li className="flex items-start gap-3">
                    <span className="mt-0.5 text-ink-faint">3</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-ink">
                        ViT Verification
                      </p>
                      {verifiedDetections.length > 0 ? (
                        <div className="mt-1 space-y-1">
                          {verifiedDetections.map((d, i) => (
                            <p key={i} className="text-xs text-accent">
                              ✓ Tiger confirmed (box {i + 1}) —{" "}
                              {d.verification.topLabel} · species verification
                              confidence{" "}
                              <span className="data">{(d.verification.confidence * 100).toFixed(1)}%</span>
                            </p>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-ink-muted">
                          No box passed species verification.
                        </p>
                      )}
                      {rejectedDetections.length > 0 ? (
                        <p className="mt-1 text-xs text-ink-faint">
                          {rejectedDetections.length} box
                          {rejectedDetections.length === 1 ? "" : "es"} rejected —{" "}
                          {rejectedDetections
                            .map((d) => `${d.verification.topLabel} ${(d.verification.topScore * 100).toFixed(0)}%`)
                            .join(", ")}
                        </p>
                      ) : null}
                    </div>
                  </li>

                  {/* 4 · Tiger crop */}
                  <li className="flex items-start gap-3">
                    <span className="mt-0.5 text-ink-faint">4</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-ink">Tiger Crop</p>
                      {verifiedDetections.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-3">
                          {verifiedDetections.map((d, i) =>
                            d.crop ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                key={i}
                                src={d.crop}
                                alt={`Tiger crop ${i + 1}`}
                                className="h-24 w-24 rounded-lg border border-edge object-cover"
                              />
                            ) : null,
                          )}
                          <p className="self-center text-xs text-ink-faint">
                            padded crop of each verified box, fed to DINOv2
                          </p>
                        </div>
                      ) : (
                        <p className="text-xs text-ink-faint">no crop available</p>
                      )}
                    </div>
                  </li>

                  {/* 5 · DINOv2 individual identification (per detection) */}
                  <li className="flex items-start gap-3">
                    <span className="mt-0.5 text-ink-faint">5</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-ink">
                        Individual Identification (DINOv2 + gallery match)
                      </p>
                      {verifiedDetections.length > 0 ? (
                        <div className="mt-1 flex flex-col gap-2">
                          {verifiedDetections.map((d, i) => {
                            const id = identificationByDetection[verifiedIndices[i]] ?? null;
                            return (
                              <div key={i} className="flex flex-wrap items-center gap-2">
                                <span className="text-xs text-ink-faint">
                                  Detection #{verifiedIndices[i] + 1}:
                                </span>
                                {id ? (
                                  <>
                                    <IdentificationChip id={id} />
                                    <span className="data text-[11px] text-ink-faint">
                                      Match confidence {(id.similarity * 100).toFixed(0)}%
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-xs text-ink-faint">
                                    identification unavailable
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-xs text-ink-faint">
                          No verified tiger crop — identification skipped.
                        </p>
                      )}
                    </div>
                  </li>
                </ol>

                <p className="mt-3 text-[11px] leading-relaxed text-ink-faint">
                </p>

                {/* AI Processing Details (expandable raw evidence) */}
                <details className="mt-4 border-t border-edge pt-3">
                  <summary className="cursor-pointer text-xs font-semibold text-ink-muted transition hover:text-ink">
                    AI Processing Details
                  </summary>
                  <div className="mt-3 space-y-2.5 text-[11px] leading-relaxed text-ink-muted">
                    <p>
                      <span className="font-medium text-ink">1. Image Quality:</span>{" "}
                      {result.quality
                        ? result.quality.usable
                          ? `✓ Passed (score ${result.quality.qualityScore})`
                          : `✗ Filtered — ${result.quality.reason}`
                        : "not checked"}
                    </p>
                    <p>
                      <span className="font-medium text-ink">2. YOLO-World:</span>{" "}
                      {result.detections && result.detections.length > 0
                        ? `${result.detections.length} candidate box(es) at conf=0.15 (YOLO-World open-vocabulary, prompt "tiger")`
                        : "no candidates"}
                    </p>
                    <p>
                      <span className="font-medium text-ink">3. ViT Verification:</span>{" "}
                      {verifiedDetections.length > 0
                        ? `✓ ${verifiedDetections.length} box(es) confirmed as ${verifiedDetections[0].verification.topLabel}`
                        : "✗ no box verified"}
                    </p>
                    <p>
                      <span className="font-medium text-ink">4. Tiger Crop:</span>{" "}
                      {verifiedDetections.length > 0
                        ? `✓ ${verifiedDetections.length} padded crop(s) extracted`
                        : "—"}
                    </p>
                    <p>
                      <span className="font-medium text-ink">5. DINOv2:</span>{" "}
                      {identification
                        ? identification.status === "unavailable"
                          ? `✗ ${identification.note ?? "embedding unavailable"}`
                          : "✓ embedding generated from the crop"
                        : "—"}
                    </p>
                    <p>
                      <span className="font-medium text-ink">6. Gallery Matching:</span>{" "}
                      {identification
                        ? identification.bestMatch
                          ? `Best visual match: ${identification.bestMatch} · Match confidence: ${(identification.similarity * 100).toFixed(0)}%`
                          : "no individual above threshold"
                        : "—"}
                    </p>
                    {identification && identification.candidates.length > 0 ? (
                      <div className="pl-2">
                        <p className="mb-1 text-ink-faint">
                          Ranked candidates (thresholds: match ≥ 0.80, review ≥ 0.60):
                        </p>
                        {identification.candidates.slice(0, 4).map((c) => (
                          <div key={c.tigerId} className="flex items-center gap-2">
                            <span className="w-12 shrink-0">{c.tigerId}</span>
                            <div className="h-1 flex-1 overflow-hidden rounded-full bg-forest">
                              <div
                                className={`h-full rounded-full ${
                                  c.tigerId === identification.bestMatch
                                    ? "bg-accent"
                                    : "bg-ink-faint/40"
                                }`}
                                style={{ width: `${Math.max(2, c.similarity * 100)}%` }}
                              />
                            </div>
                            <span className="w-12 text-right tabular-nums">
                              {(c.similarity * 100).toFixed(1)}%
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                    <p>
                      <span className="font-medium text-ink">7. Anomaly Engine:</span>{" "}
                      runs when the detection is saved — village-proximity,
                      new-station and range-shift checks over the observation history.
                    </p>
                    <p className="text-ink-faint">
                      Terminology is honest: YOLO-World tiger detection · ViT-based
                      verification · DINOv2 visual embedding / re-identification
                      prototype · similarity-based matching. Thresholds are prototype
                      values, not scientifically validated re-identification cutoffs.
                    </p>
                  </div>
                </details>
              </div>
            </div>
          ) : (
            /* Fallback (ViT classifier) path — species predictions */
            <div className="grid gap-5 lg:grid-cols-3">
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-edge bg-forest px-3 py-2.5">
                    <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">
                      Species verification confidence
                    </p>
                    <p className="data mt-1 text-lg font-semibold text-ink">
                      {(result.tigerScore * 100).toFixed(1)}%
                    </p>
                  </div>
                  <div className="rounded-lg border border-edge bg-forest px-3 py-2.5">
                    <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">
                      Tiger rank
                    </p>
                    <p className="data mt-1 text-lg font-semibold text-ink">
                      {result.tigerRank ? `#${result.tigerRank}` : "—"}
                    </p>
                  </div>
                  <div className="rounded-lg border border-edge bg-forest px-3 py-2.5">
                    <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">
                      Margin vs runner-up
                    </p>
                    <p className="data mt-1 text-lg font-semibold text-ink">
                      {result.margin ? `${result.margin.toFixed(1)}×` : "—"}
                    </p>
                  </div>
                  <div className="rounded-lg border border-edge bg-forest px-3 py-2.5">
                    <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">
                      Top species
                    </p>
                    <p className="mt-1 truncate text-sm font-medium text-ink">
                      {top[0]?.label ?? "—"}
                    </p>
                  </div>
                </div>

                <p className="text-[11px] leading-relaxed text-ink-faint">
                  {result.fileName} · <span className="data">{Math.round(result.sizeBytes / 1024)} KB</span> ·{" "}
                  <span className="data">{new Date(result.analyzedAt).toLocaleTimeString()}</span> · engine{" "}
                  <span className="font-medium text-ink-muted">ViT classifier</span>
                </p>
                {result.fallbackNote ? (
                  <div className="rounded-lg border border-warn/30 bg-warn/8 px-3 py-2 text-[11px] leading-relaxed text-warn">
                    <p>{result.fallbackNote}</p>
                    <button
                      type="button"
                      disabled={analyzing}
                      onClick={() => lastRun.current?.()}
                      className="mt-2 rounded-md border border-warn/50 px-2.5 py-1 text-[11px] font-medium text-warn transition hover:bg-warn/10 disabled:opacity-50"
                    >
                      Retry
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="flex flex-col gap-2 lg:col-span-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                  Species predictions
                </p>
                {top.length > 0 ? (
                  top.map((p) => (
                    <div key={p.label} className="flex items-center gap-3">
                      <span className="w-52 truncate text-xs text-ink-muted">
                        {p.label}
                      </span>
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-forest">
                        <div
                          className={`h-full rounded-full ${
                            p.label === "panthera-tigris"
                              ? "bg-accent"
                              : "bg-ink-faint/50"
                          }`}
                          style={{ width: `${Math.max(2, p.score * 100)}%` }}
                        />
                      </div>
                      <span className="w-12 text-right text-xs tabular-nums text-ink-faint">
                        {(p.score * 100).toFixed(1)}%
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-ink-faint">
                    The ViT classifier fallback path has no per-box verification.
                  </p>
                )}
                <p className="mt-3 text-[11px] leading-relaxed text-ink-faint">
                  Verdict rule: tiger is top-1 above 3% raw score (ViT) — or a confirmed
                  YOLO box verified by the ViT (ensemble).
                </p>
              </div>
            </div>
          )}

          {/* Record the detections — ONE per detected tiger (P0). Hidden
              for simulated demo results: a simulation must never become a
              real observation. */}
          {result && result.verdict === "tiger" && !result.simulated ? (
            <div className="rounded-xl border border-accent/30 bg-forest p-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                Save detections
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                The photo itself has no location — pick the camera station, then
                save each tiger independently. Identity is a human decision:
                confident matches are pre-filled; saving a detection unidentified
                sends that single detection to the review queue (never
                auto-assigned).
              </p>

              <label className="mt-3 flex flex-col gap-1 text-xs font-medium text-ink-muted">
                Camera station
                <select
                  value={stationId}
                  onChange={(e) => setStationId(e.target.value)}
                  className="max-w-md rounded-lg border border-edge bg-surface-2 px-3 py-2 text-sm text-ink"
                >
                  <option value="">— select station —</option>
                  {ZONES.map((zone) => (
                    <optgroup key={zone} label={zone}>
                      {sortedStations
                        .filter((s) => s.zone === zone)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.id} · {s.name}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </label>

              <div className="mt-4 flex flex-col gap-3">
                {verifiedDetections.map((det, i) => {
                  const idx = verifiedIndices[i];
                  const key = detectionKey(idx);
                  const id = identificationByDetection[idx] ?? null;
                  const rec = records[key] ?? { saving: false, done: null, error: null };
                  return (
                    <div
                      key={key}
                      className="rounded-lg border border-edge bg-surface p-3"
                    >
                      <div className="flex flex-wrap items-center gap-3">
                        {det.crop ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={det.crop}
                            alt={`Tiger crop for detection ${idx + 1}`}
                            className="h-16 w-16 rounded-lg border border-edge object-cover"
                          />
                        ) : null}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-ink">
                            Detection #{idx + 1}
                          </p>
                          {id ? (
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              <IdentificationChip id={id} />
                            </div>
                          ) : (
                            <p className="mt-1 text-xs text-ink-faint">
                              identification unavailable
                            </p>
                          )}
                          <p className="data mt-1 text-[11px] text-ink-faint">
                            Detection confidence {(det.confidence * 100).toFixed(0)}% ·
                            box [({Math.round(det.bbox.x1)},{Math.round(det.bbox.y1)})–
                            ({Math.round(det.bbox.x2)},{Math.round(det.bbox.y2)})]
                          </p>
                        </div>
                        {id?.status === "confident" && id.bestMatch ? (
                          <p className="text-xs text-ink-muted">
                            Match confidence:{" "}
                            <span className="data font-semibold text-ink">
                              {(id.similarity * 100).toFixed(0)}%
                            </span>
                          </p>
                        ) : null}
                      </div>

                      <div className="mt-2 flex flex-wrap items-end gap-2">
                        <label className="flex flex-col gap-1 text-xs font-medium text-ink-muted">
                          Individual tiger
                          <select
                            value={tigerByDetection[key] ?? ""}
                            onChange={(e) =>
                              setTigerByDetection((prev) => ({
                                ...prev,
                                [key]: e.target.value,
                              }))
                            }
                            className="rounded-lg border border-edge bg-forest px-3 py-2 text-sm text-ink"
                          >
                            <option value="">— not identified —</option>
                            {sortedTigers.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.id} · {t.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="button"
                          disabled={rec.saving}
                          onClick={() => saveDetection(idx)}
                          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-forest transition hover:bg-accent-dim disabled:opacity-50"
                        >
                          {rec.saving ? "Saving…" : "Save detection"}
                        </button>
                      </div>

                      {rec.error ? (
                        <p className="mt-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                          {rec.error}
                        </p>
                      ) : null}

                      {rec.done ? (
                        <div className="mt-2 flex items-start gap-2 rounded-lg border border-accent/40 bg-accent/8 px-3 py-2 text-xs text-accent">
                          <CheckCircleIcon
                            size={14}
                            className="anim-pop mt-px shrink-0"
                          />
                          <span>
                            {rec.done.duplicate
                              ? `Already recorded (${rec.done.observationId}) — no duplicate created.`
                              : `Saved ${rec.done.observationId}`}
                            {!rec.done.duplicate && rec.done.alertsCreated > 0
                              ? ` — ${rec.done.alertsCreated} alert${rec.done.alertsCreated === 1 ? "" : "s"} raised by the anomaly engine`
                              : ""}
                            .{" "}
                            <Link
                              href="/overview"
                              className="font-medium underline hover:text-accent-dim"
                            >
                              View on map
                            </Link>{" "}
                            ·{" "}
                            <Link
                              href="/alerts"
                              className="font-medium underline hover:text-accent-dim"
                            >
                              alerts
                            </Link>
                            {tigerByDetection[key]
                              ? ""
                              : " · goes to the review queue"}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
