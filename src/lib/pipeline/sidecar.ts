/**
 * Hardened client for the Python inference sidecar
 * (scripts/tiger_detect_server.py).
 *
 * Every request carries a timeout; every failure is normalized into a
 * structured {@link AiServiceError} (never a raw exception, never a
 * silently-emptied result). The sidecar answers plain JSON, so the main
 * failure modes to guard are: connection refused, timeout, malformed
 * JSON, HTTP errors carrying Python exceptions, and model-load failures.
 *
 * `fetchImpl` is injectable so unit tests can exercise every branch.
 */
import {
  aiServiceError,
  classifyFetchError,
  type AiServiceError,
  type AiServiceStage,
} from "./errors";

/** Base URL of the Python sidecar (TIGER_DETECT_URL env override). */
export const DETECT_SERVICE_URL =
  process.env.TIGER_DETECT_URL ?? "http://127.0.0.1:8791";

/** Analysis timeout: the first call loads both models, so it's generous. */
export const ANALYZE_TIMEOUT_MS = 60_000;
/** Health probes are cheap and must never block a page. */
export const HEALTH_TIMEOUT_MS = 4_000;

export interface SidecarBBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SidecarVerification {
  status: "tiger" | "rejected";
  confidence: number;
  topLabel: string;
  topScore: number;
}

export interface SidecarDetection {
  bbox: SidecarBBox;
  /** This box's OWN confidence — never a global max. */
  confidence: number;
  verification: SidecarVerification;
  crop: string | null;
}

export interface SidecarAnalyzeResult {
  ok: boolean;
  verdict?: "tiger" | "no_tiger" | "quality_filtered";
  quality?: {
    usable: boolean;
    qualityScore: number;
    reason: string;
  };
  detections?: SidecarDetection[];
  count?: number;
  boxes?: Array<SidecarBBox & { confidence: number }>;
  annotated?: string | null;
  yolo_best?: number;
  model?: string;
  /** Privacy pass: a person was detected in this frame (P1 guard). */
  person_detected?: boolean;
  /** Number of person boxes found by the privacy pass. */
  person_count?: number;
  /** Strongest person-box confidence (0–1). */
  person_max_confidence?: number;
  error?: string;
  code?: string;
}

export type AnalyzeResponse =
  | { ok: true; data: SidecarAnalyzeResult }
  | { ok: false; error: AiServiceError };

export interface SidecarHealth {
  online: boolean;
  /** True when the models have loaded (sidecar reports readiness). */
  ready: boolean;
  model: string | null;
  error?: AiServiceError;
}

interface FetchLike {
  (input: string, init?: RequestInit): Promise<Response>;
}

function defaultFetch(input: string, init?: RequestInit): Promise<Response> {
  return fetch(input, init);
}

/**
 * POST raw image bytes to the sidecar /analyze endpoint. Returns a
 * discriminated union: `{ ok: true, data }` for a valid response
 * (including a legitimate "no tiger / no detections" verdict — an empty
 * detection list is NOT an error), or `{ ok: false, error }` with a
 * structured error for every failure mode.
 */
export async function requestAnalyze(
  buffer: Buffer,
  opts: { timeoutMs?: number; fetchImpl?: FetchLike; stage?: AiServiceStage } = {},
): Promise<AnalyzeResponse> {
  const fetchImpl = opts.fetchImpl ?? defaultFetch;
  const timeoutMs = opts.timeoutMs ?? ANALYZE_TIMEOUT_MS;
  const stage: AiServiceStage = opts.stage ?? "detection";

  let res: Response;
  try {
    res = await fetchImpl(`${DETECT_SERVICE_URL}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: new Uint8Array(buffer),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    return { ok: false, error: classifyFetchError(err, stage) };
  }

  // The sidecar answers JSON even on error; parse defensively.
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    return {
      ok: false,
      error: aiServiceError(
        stage,
        "INVALID_RESPONSE",
        `The AI service answered with malformed JSON (HTTP ${res.status}).`,
      ),
    };
  }

  if (!res.ok) {
    return { ok: false, error: errorFromPayload(payload, stage, res.status) };
  }

  const data = payload as SidecarAnalyzeResult;
  if (data?.ok === false) {
    // Sidecar caught an exception internally (Python error / model load).
    return { ok: false, error: errorFromPayload(payload, stage, res.status) };
  }
  if (typeof data?.verdict !== "string") {
    return {
      ok: false,
      error: aiServiceError(
        stage,
        "INVALID_RESPONSE",
        "The AI service returned an unexpected response shape (missing verdict).",
      ),
    };
  }
  return { ok: true, data };
}

/** Classify a non-OK sidecar payload (Python exception / model failure). */
function errorFromPayload(
  payload: unknown,
  stage: AiServiceStage,
  status: number,
): AiServiceError {
  const message =
    typeof payload === "object" &&
    payload !== null &&
    typeof (payload as { error?: unknown }).error === "string"
      ? (payload as { error: string }).error
      : `AI service error (HTTP ${status}).`;
  const code =
    typeof payload === "object" &&
    payload !== null &&
    typeof (payload as { code?: unknown }).code === "string"
      ? (payload as { code: string }).code
      : "";

  if (code === "MODEL_LOAD_FAILED" || /model|weights|download|allocate/i.test(message)) {
    return aiServiceError(stage, "MODEL_LOAD_FAILED", `Model load failed: ${message}`);
  }
  if (code === "CORRUPTED_IMAGE") {
    return aiServiceError(stage, "CORRUPTED_IMAGE", `Image could not be read: ${message}`);
  }
  if (code === "PAYLOAD_TOO_LARGE") {
    return aiServiceError(stage, "PAYLOAD_TOO_LARGE", `Image rejected: ${message}`);
  }
  return aiServiceError(stage, "PYTHON_ERROR", message);
}

/**
 * Probe the sidecar /health endpoint. Never throws; always returns a
 * structured {@link SidecarHealth}. The `ready` flag reflects whether the
 * models have actually loaded (false until the first successful run).
 */
export async function checkSidecarHealth(
  opts: { timeoutMs?: number; fetchImpl?: FetchLike } = {},
): Promise<SidecarHealth> {
  const fetchImpl = opts.fetchImpl ?? defaultFetch;
  const timeoutMs = opts.timeoutMs ?? HEALTH_TIMEOUT_MS;

  let res: Response;
  try {
    res = await fetchImpl(`${DETECT_SERVICE_URL}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const error = classifyFetchError(err, "detection");
    return { online: false, ready: false, model: null, error };
  }

  if (!res.ok) {
    return {
      online: false,
      ready: false,
      model: null,
      error: aiServiceError(
        "detection",
        "PYTHON_ERROR",
        `AI service health answered HTTP ${res.status}.`,
      ),
    };
  }

  try {
    const payload = (await res.json()) as {
      ok?: boolean;
      ready?: boolean;
      model?: string;
    };
    return {
      online: payload?.ok === true,
      ready: payload?.ready === true,
      model: payload?.model ?? null,
    };
  } catch {
    return {
      online: false,
      ready: false,
      model: null,
      error: aiServiceError(
        "detection",
        "INVALID_RESPONSE",
        "AI service health answered with malformed JSON.",
      ),
    };
  }
}
