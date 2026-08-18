/**
 * Structured errors for the AI inference service boundary.
 *
 * Every request to the Python sidecar (and the DINOv2 embedder) resolves
 * through these shapes so the UI can show a precise, retryable state
 * instead of a raw exception. A structured error is NEVER a simulated
 * result — it always means the real service did not answer.
 */

export type AiServiceStage =
  | "detection" // YOLO-World box detection
  | "verification" // ViT species verification
  | "identification"; // DINOv2 individual identification

export type AiServiceErrorCode =
  | "AI_SERVICE_UNAVAILABLE" // connection refused / service down
  | "TIMEOUT" // request exceeded its deadline
  | "INVALID_RESPONSE" // malformed JSON or unexpected shape
  | "PYTHON_ERROR" // inference raised an exception inside the sidecar
  | "MODEL_LOAD_FAILED" // the model weights could not be loaded
  | "CORRUPTED_IMAGE" // the image bytes could not be read/decoded
  | "PAYLOAD_TOO_LARGE"; // the sidecar rejected an oversized body (413)

export interface AiServiceError {
  status: "error";
  stage: AiServiceStage;
  code: AiServiceErrorCode;
  message: string;
}

export function aiServiceError(
  stage: AiServiceStage,
  code: AiServiceErrorCode,
  message: string,
): AiServiceError {
  return { status: "error", stage, code, message };
}

export function isAiServiceError(value: unknown): value is AiServiceError {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as AiServiceError).status === "error" &&
    typeof (value as AiServiceError).code === "string" &&
    typeof (value as AiServiceError).message === "string"
  );
}

/**
 * Map a fetch-level failure to a structured error. The union covers the
 * cases a real deployment hits: the process is down (connection refused),
 * the request overran its deadline (AbortError), or the HTTP layer itself
 * failed unexpectedly.
 */
export function classifyFetchError(
  err: unknown,
  stage: AiServiceStage,
): AiServiceError {
  if (err instanceof Error && err.name === "AbortError") {
    return aiServiceError(
      stage,
      "TIMEOUT",
      `The ${stage} request timed out and was aborted.`,
    );
  }
  return aiServiceError(
    stage,
    "AI_SERVICE_UNAVAILABLE",
    "The AI inference service could not be reached (connection refused or unreachable).",
  );
}

/** Human-readable label for a code (UI banners). */
export const AI_SERVICE_ERROR_LABELS: Record<AiServiceErrorCode, string> = {
  AI_SERVICE_UNAVAILABLE: "AI service unavailable",
  TIMEOUT: "AI service timed out",
  INVALID_RESPONSE: "AI service returned an invalid response",
  PYTHON_ERROR: "AI service inference error",
  MODEL_LOAD_FAILED: "AI model failed to load",
  CORRUPTED_IMAGE: "Image could not be read",
  PAYLOAD_TOO_LARGE: "Image too large for the AI service",
};
