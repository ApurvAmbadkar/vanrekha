/**
 * Batch pipeline logging — structured, low-noise, crash-safe.
 *
 * Real batch runs write a per-run log file under data/logs/ (offline
 * field deployments keep the audit trail locally, exactly like the
 * DATA_STORE=file backend). File writes are best-effort: a read-only
 * filesystem or missing directory must never break processing — the
 * console line is the source of truth for the live UI.
 *
 * Log lines are deliberately compact: timestamp, batch id, level, and a
 * single message. Image-level detail goes to the persisted run record's
 * error list, not the log.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

export type BatchLogLevel = "info" | "warn" | "error";

const LOG_DIR = resolve(process.cwd(), "data", "logs");

/** True when we are inside a Next.js server process (not a test/client). */
function serverContext(): boolean {
  return typeof process !== "undefined" && !!process.versions?.node;
}

/**
 * Append one structured line to the run's log file (best-effort).
 * Never throws — logging is auxiliary.
 */
function writeFileLine(batchId: string, level: BatchLogLevel, message: string): void {
  if (!serverContext()) return;
  try {
    mkdirSync(LOG_DIR, { recursive: true });
    const file = join(LOG_DIR, `batch-${batchId}.log`);
    const line = `${new Date().toISOString()} [${level}] ${message}\n`;
    appendFileSync(file, line, "utf8");
  } catch {
    // Best-effort only — console remains the live source of truth.
  }
}

/** Structured console + file log line for a batch run. */
export function logBatch(
  batchId: string,
  level: BatchLogLevel,
  message: string,
): void {
  const line = `[batch ${batchId}] ${message}`;
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
  writeFileLine(batchId, level, message);
}

/** Test helper: where per-run logs land (used by tests to clean up). */
export function batchLogDir(): string {
  return LOG_DIR;
}
