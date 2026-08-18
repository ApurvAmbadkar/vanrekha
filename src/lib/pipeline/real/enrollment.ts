/**
 * Catalogue growth — turning a growing stream of tiger captures into a
 * growing catalogue of known individuals.
 *
 * Rules (the requirement, made precise):
 *   - CONFIDENT match    → the identity is applied automatically AND the
 *                          tiger's reference embedding is strengthened
 *                          with this new view (mean-pooled) — the
 *                          catalogue grows with every reliable sighting.
 *   - AMBIGUOUS (possible match / no confident match without strong
 *     stripe evidence) → NEVER silently guessed. Surfaced to a human
 *     reviewer instead (the app's /review queue / apply-review.ts).
 *   - Confident NEW individual → auto-enrolled with a fresh identifier
 *     (next T-0NN). Auto-enrollment requires the stripe gate: the crop
 *     must actually carry a detectable stripe pattern (see
 *     stripe-signature.ts), so a blurry/distant frame is never enrolled
 *     as a new identity.
 *
 * Everything here is pure and unit-testable; persistence is the caller's
 * job (gallery-store.ts / the CLI).
 */

import type { Gallery, GalleryEntry } from "./gallery";
import type { StripeSignature } from "./stripe-signature";

/* ------------------------------------------------------------------ */
/* Identifier allocation                                               */
/* ------------------------------------------------------------------ */

/**
 * Allocate the next tiger identifier from the set of known IDs.
 * Sequence: T-001 … T-009, T-010 … T-099, T-100 … T-999, T-1000 …
 *
 * Grows MONOTONICALLY past any gaps (max + 1): an ID, once issued, is
 * never reissued — reusing a retired ID would silently merge two
 * different tigers' histories.
 */
export function nextTigerId(known: string[]): string {
  let max = 0;
  for (const id of known) {
    const m = /^T-(\d+)$/.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `T-${String(max + 1).padStart(3, "0")}`;
}

/* ------------------------------------------------------------------ */
/* Enrollment planning                                                 */
/* ------------------------------------------------------------------ */

export type EnrollmentAction =
  | { type: "update"; tigerId: string; reason: string }
  | { type: "enroll"; newTigerId: string; reason: string }
  | { type: "defer"; reason: string };

export interface EnrollmentInput {
  /** Best gallery match from the identification stage, or null. */
  tigerId: string | null;
  /** Cosine similarity of the best match (0–1). */
  confidence: number;
  /** True when the match was below the confident-match band. */
  reviewRequired: boolean;
  /** Stripe signature of the crop, or null when unavailable. */
  stripe: StripeSignature | null;
  /** Whether the crop passed the upstream quality gate. Default true. */
  qualityUsable?: boolean;
  /** All currently enrolled tiger IDs (for the next-id allocation). */
  knownTigerIds: string[];
}

/**
 * Decide what to do with one identified tiger capture.
 *
 *   confident match        → update the reference embedding
 *   possible match         → defer (human review — never silently guess)
 *   unknown + stripe gate  → enroll a NEW individual with the next ID
 *   unknown, weak/no stripe→ defer (human review — too risky to enroll)
 *   quality-rejected       → defer (nothing to identify)
 */
export function planEnrollment(input: EnrollmentInput): EnrollmentAction {
  if (input.qualityUsable === false) {
    return { type: "defer", reason: "Quality gate rejected the crop — nothing to identify." };
  }
  if (input.tigerId !== null) {
    if (!input.reviewRequired) {
      return {
        type: "update",
        tigerId: input.tigerId,
        reason: `Confident match (${(input.confidence * 100).toFixed(0)}%) — identity applied and reference strengthened.`,
      };
    }
    return {
      type: "defer",
      reason: `Ambiguous match (${(input.confidence * 100).toFixed(0)}%) — surfaced to a human reviewer, never guessed.`,
    };
  }
  if (input.stripe?.present) {
    const id = nextTigerId(input.knownTigerIds);
    return {
      type: "enroll",
      newTigerId: id,
      reason: `No gallery match and a clear stripe pattern — auto-enrolled as new individual ${id}.`,
    };
  }
  return {
    type: "defer",
    reason:
      "No gallery match and no detectable stripe pattern — a distant or blurry frame must not be enrolled as a new identity; human review.",
  };
}

/* ------------------------------------------------------------------ */
/* Gallery mutation                                                    */
/* ------------------------------------------------------------------ */

export interface EnrollmentApply {
  action: EnrollmentAction;
  /** The DINOv2 embedding of this capture (reference for update/enroll). */
  embedding: number[];
  /** Source reference for this capture (path/URL). */
  source: string;
  /** Optional explicit timestamp (defaults to now). */
  now?: string;
}

/**
 * Apply an enrollment action to a gallery, returning the new gallery and
 * the entry that was created or strengthened (null for defer).
 * Pure — the input gallery is not mutated.
 */
export function applyEnrollment(
  gallery: Gallery,
  apply: EnrollmentApply,
): { gallery: Gallery; entry: GalleryEntry | null } {
  const now = apply.now ?? new Date().toISOString();
  const embedding = apply.embedding;

  if (apply.action.type === "defer") {
    return { gallery, entry: null };
  }

  if (apply.action.type === "update") {
    const target = apply.action.tigerId;
    const existing = gallery.find((e) => e.tigerId === target);
    if (!existing) {
      // The reference isn't in the gallery (e.g. a gallery file out of
      // sync with the DB) — create it so the update is not lost.
      const entry: GalleryEntry = {
        tigerId: target,
        embedding,
        sources: [apply.source],
        createdAt: now,
      };
      return { gallery: [...gallery, entry], entry };
    }
    const entry: GalleryEntry = {
      ...existing,
      embedding: meanPoolWith(existing.embedding, embedding),
      sources: [...existing.sources, apply.source],
      createdAt: existing.createdAt,
    };
    return {
      gallery: gallery.map((e) => (e.tigerId === target ? entry : e)),
      entry,
    };
  }

  // enroll
  const entry: GalleryEntry = {
    tigerId: apply.action.newTigerId,
    embedding,
    sources: [apply.source],
    createdAt: now,
  };
  return { gallery: [...gallery, entry], entry };
}

/**
 * Mean-pool a new unit-norm view into an existing unit-norm reference
 * (re-normalized), so every reliable sighting strengthens the catalogue
 * entry instead of replacing it.
 */
export function meanPoolWith(existing: number[], view: number[]): number[] {
  if (existing.length !== view.length || existing.length === 0) {
    return view;
  }
  const mean = existing.map((v, i) => v + view[i]);
  let norm = 0;
  for (const x of mean) norm += x * x;
  norm = Math.sqrt(norm);
  return norm === 0 ? mean : mean.map((x) => x / norm);
}
