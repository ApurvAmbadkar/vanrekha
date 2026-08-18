import type { DetectorContext } from "./types";

const DAY_MS = 86_400_000;

/**
 * Survey-effort discrimination.
 *
 * The core honesty rule of the movement engine: a tiger appearing at a
 * station because a NEW camera was installed there is NOT a movement
 * deviation — the survey moved, not the tiger. Station freshness is
 * inferred from the observation log itself (the station's first-ever
 * observation across ALL tigers): a station whose first observation is
 * within `stationActivationGraceDays` of the sighting is treated as
 * newly activated, and signals fired purely on sightings at such
 * stations are suppressed (or annotated) rather than reported as
 * behavioral change.
 */
export function stationIsNewlyInstalled(
  stationId: string,
  sightingTimestamp: string,
  ctx: Pick<DetectorContext, "stationFirstSeen" | "cfg">,
): boolean {
  const first = ctx.stationFirstSeen.get(stationId);
  if (!first) {
    // Never recorded in the survey log at all — brand new to the network.
    return true;
  }
  const ageDays =
    (new Date(sightingTimestamp).getTime() - new Date(first).getTime()) / DAY_MS;
  return ageDays <= ctx.cfg.stationActivationGraceDays;
}

/** Human-readable reason for evidence/explanation strings. */
export function surveyEffortNote(stationId: string, ctx: DetectorContext): string {
  return `Station ${stationId} was newly activated within ${ctx.cfg.stationActivationGraceDays} days of this capture — likely survey coverage, not tiger movement`;
}
