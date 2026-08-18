/**
 * Human-review application core (P1 audit trail).
 *
 * Pure of any UI: given a store and a decision, it (1) snapshots the AI's
 * ORIGINAL prediction, (2) applies the human's action to the observation,
 * (3) refreshes the affected tiger profile ONLY for a valid tiger
 * assignment, (4) resolves linked low-confidence alerts, and (5) appends
 * an immutable ReviewRecord to the decision history. The AI prediction is
 * never overwritten — it lives on (`Observation.aiBestMatch`) and in the
 * record (`originalAi*`) no matter what the human chooses.
 *
 * The server action (src/app/actions.ts) is a thin wrapper adding cache
 * revalidation; everything testable lives here.
 */
import { withPersistence } from "@/lib/data/persist";
import type { DataStore } from "@/lib/data/types";
import { nextTigerId } from "@/lib/pipeline/real/enrollment";
import type { Observation, Tiger } from "@/lib/types";
import type {
  HumanReviewAction,
  ReviewFinalStatus,
  ReviewRecord,
} from "@/lib/types/review";

/** Simulated reviewer identity used in Demo Mode. */
export const DEMO_REVIEWER = "demo-reviewer";

export interface ApplyReviewInput {
  observationId: string;
  action: HumanReviewAction;
  /**
   * The tiger the human chose. REQUIRED for CONFIRM and
   * ASSIGN_DIFFERENT_TIGER (a "valid review action" must name an
   * individual); ignored for the other actions.
   */
  tigerId?: string | null;
  /** Optional staff note. */
  reason?: string;
  /** Defaults to the simulated demo reviewer. */
  reviewerId?: string;
}

export interface ApplyReviewResult {
  /** The appended, immutable decision record. */
  review: ReviewRecord;
  /** How many linked low-confidence alerts were resolved. */
  resolvedAlerts: number;
  /**
   * The T-XXX allocated when MARK_NEW_INDIVIDUAL enrolled a new
   * individual (null otherwise). The Tiger record is already persisted;
   * the server action uses this id to enroll the gallery reference.
   */
  newTigerId: string | null;
}

const ACTIONS_WITH_TIGER: ReadonlySet<HumanReviewAction> = new Set([
  "CONFIRM",
  "ASSIGN_DIFFERENT_TIGER",
]);

const VALID_ACTIONS: ReadonlySet<string> = new Set([
  "CONFIRM",
  "ASSIGN_DIFFERENT_TIGER",
  "MARK_NEW_INDIVIDUAL",
  "NOT_A_TIGER",
  "DISMISS",
]);

function finalStatusFor(action: HumanReviewAction): ReviewFinalStatus {
  switch (action) {
    case "CONFIRM":
      return "confirmed";
    case "ASSIGN_DIFFERENT_TIGER":
      return "reassigned";
    case "MARK_NEW_INDIVIDUAL":
      return "new_individual";
    case "NOT_A_TIGER":
      return "not_a_tiger";
    case "DISMISS":
      return "dismissed";
  }
}

/**
 * Apply one human review decision. Throws when the action is invalid or
 * a tiger assignment is missing — the observation and tiger profiles are
 * only touched on a valid action.
 */
export async function applyReview(
  store: DataStore,
  input: ApplyReviewInput,
): Promise<ApplyReviewResult> {
  if (!VALID_ACTIONS.has(input.action)) {
    throw new Error(`Invalid review action: ${String(input.action)}`);
  }
  if (ACTIONS_WITH_TIGER.has(input.action) && !input.tigerId) {
    throw new Error(
      `${input.action} requires a tiger — a valid review must name an individual.`,
    );
  }

  const observation = (await withPersistence(() => store.observations.list())).find(
    (o) => o.id === input.observationId,
  );
  if (!observation) throw new Error(`Observation not found: ${input.observationId}`);

  // -------- 1. Snapshot the AI's ORIGINAL prediction (never modified) --------
  const originalAiTigerId = observation.aiBestMatch ?? null;
  const originalAiSimilarity = observation.visualSimilarity ?? null;
  const originalAiStatus = observation.aiStatus ?? null;

  // -------- 2. The human decision --------
  // "Create new individual" ENROLLS: a persistent Tiger record is created
  // with the next catalogue id and the observation is attached to it —
  // never left as tigerId=null. The observation is never silently
  // guessed either: only an explicit human decision creates the record.
  let newTigerId: string | null = null;
  if (input.action === "MARK_NEW_INDIVIDUAL") {
    const known = (await withPersistence(() => store.tigers.list())).map((t) => t.id);
    newTigerId = nextTigerId(known);
    const now = observation.timestamp;
    const tiger: Tiger = {
      id: newTigerId,
      name: newTigerId, // staff can rename; the id is the stable identity
      confidence: observation.visualSimilarity ?? observation.confidence,
      firstSeen: now,
      lastSeen: now,
      sex: "unknown",
      status: "active",
      notes: `Enrolled by human review of ${observation.id} (${observation.cameraId}).`,
      referenceImageHash: observation.imageHash,
      referenceImageUrl: observation.imageUrl,
      humanEnrolled: true,
    };
    await withPersistence(() => store.tigers.upsert(tiger));
  }
  const humanSelectedTigerId =
    input.action === "CONFIRM" || input.action === "ASSIGN_DIFFERENT_TIGER"
      ? (input.tigerId ?? null)
      : newTigerId; // MARK_NEW_INDIVIDUAL attaches the freshly enrolled id
  const finalStatus = finalStatusFor(input.action);
  const reviewTimestamp = new Date().toISOString();
  const reviewerId = input.reviewerId ?? DEMO_REVIEWER;

  // -------- 3. Observation update (only after a valid action) --------
  const patch: Partial<Observation> = {
    reviewed: true,
    reviewRequired: false,
    humanReviewed: true,
  };
  if (input.action === "NOT_A_TIGER") {
    // The human declared the animal is not a tiger — it stops counting as
    // a tiger observation.
    patch.tigerId = null;
    patch.species = "other";
  } else if (input.action === "DISMISS") {
    // Dismissal leaves the recorded identity untouched (it only leaves
    // the queue); no tiger profile is refreshed for a dismissal.
  } else {
    // CONFIRM / ASSIGN_DIFFERENT_TIGER / MARK_NEW_INDIVIDUAL
    patch.tigerId = humanSelectedTigerId; // null for MARK_NEW_INDIVIDUAL
  }
  await withPersistence(() => store.observations.update(observation.id, patch));

  // -------- 4. Tiger profile: only a valid tiger assignment touches it --------
  if (humanSelectedTigerId) {
    const tiger = await withPersistence(() => store.tigers.getById(humanSelectedTigerId));
    if (tiger && observation.timestamp > tiger.lastSeen) {
      await withPersistence(() =>
        store.tigers.upsert({ ...tiger, lastSeen: observation.timestamp }),
      );
    }
  }

  // -------- 5. Resolve linked low-confidence alerts --------
  let resolvedAlerts = 0;
  const alerts = await withPersistence(() => store.alerts.list());
  for (const alert of alerts) {
    if (
      alert.type === "low_confidence_match" &&
      alert.relatedObservationId === observation.id &&
      alert.status !== "resolved"
    ) {
      await withPersistence(() => store.alerts.updateStatus(alert.id, "resolved"));
      resolvedAlerts += 1;
    }
  }

  // -------- 6. Append the immutable decision record --------
  const review: ReviewRecord = {
    id: `REV-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    observationId: observation.id,
    detectionId: observation.detectionId ?? null,
    originalAiTigerId,
    originalAiSimilarity,
    originalAiStatus,
    humanAction: input.action,
    humanSelectedTigerId,
    finalStatus,
    reviewTimestamp,
    reviewerId,
    reason: input.reason ?? null,
  };
  await withPersistence(() => store.reviews.create(review));

  return { review, resolvedAlerts, newTigerId };
}
