/**
 * Batch duplicate protection.
 *
 * The same bytes (sha-256 content hash) are never processed twice: the
 * registry maps hash → first image id, so re-uploading a processed file
 * (or restarting a batch that already ingested it) reports
 * "already processed" instead of creating a second observation.
 *
 * The registry is in-memory (per server process), matching the demo
 * store — a database-backed deployment moves this to a table keyed by
 * the hash.
 */
import { createHash } from "node:crypto";

export function contentHash(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Short, human-friendly image id derived from the content hash. */
export function imageIdFromHash(hash: string): string {
  return `IMG-${hash.slice(0, 12).toUpperCase()}`;
}

const processed = new Map<string, string>(); // hash → first image id

/** Record a processed image; returns the prior id when already seen. */
export function markProcessed(hash: string, imageId: string): string | null {
  const prior = processed.get(hash);
  if (prior !== undefined) return prior;
  processed.set(hash, imageId);
  return null;
}

/** True when these exact bytes were already ingested in this process. */
export function isProcessed(hash: string): boolean {
  return processed.has(hash);
}

/** Reset the registry (tests / fresh deployment). */
export function resetProcessedRegistry(): void {
  processed.clear();
}
