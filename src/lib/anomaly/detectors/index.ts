import { detectNewStation } from "./new-station";
import { detectProlongedAbsence } from "./prolonged-absence";
import { detectRangeShift } from "./range-shift";
import { detectUnusualMovement } from "./unusual-movement";
import { detectVillageProximity } from "./village-proximity";
import type { DetectorContext, DetectorFinding } from "./types";

export type { Detector, DetectorContext, DetectorFinding } from "./types";
export { SEVERITY_RANK } from "./types";

export { detectNewStation } from "./new-station";
export { detectProlongedAbsence } from "./prolonged-absence";
export { detectRangeShift } from "./range-shift";
export { detectUnusualMovement } from "./unusual-movement";
export { detectVillageProximity } from "./village-proximity";

/**
 * Run every detector against one tiger's observation history.
 * Each detector answers one question; the engine combines their
 * findings into a score + severity.
 */
export function runDetectors(ctx: DetectorContext): DetectorFinding[] {
  return [
    detectRangeShift(ctx),
    detectNewStation(ctx),
    detectVillageProximity(ctx),
    detectProlongedAbsence(ctx),
    detectUnusualMovement(ctx),
  ];
}
