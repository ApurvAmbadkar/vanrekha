/**
 * Anomaly scoring — combines detector findings into a single
 * monitoring-priority score.
 *
 * The score is an "anomaly / monitoring priority" metric (0–100), NOT a
 * probability of harm. Bands: 0–29 NORMAL · 30–49 LOW · 50–69 MEDIUM ·
 * 70–84 HIGH · 85–100 CRITICAL. These are prototype scoring rules, not
 * scientifically validated risk probabilities.
 */
import type { AlertSeverity } from "@/lib/types";
import type { DetectorFinding } from "./detectors";
import { SEVERITY_RANK } from "./detectors";

/** Sum of fired detector weights, capped at 100. */
export function scoreFor(findings: DetectorFinding[]): number {
  const fired = findings.filter((f) => f.detected);
  return Math.min(
    100,
    fired.reduce((sum, f) => sum + f.weight, 0),
  );
}

/** Score band label (includes NORMAL below the alert threshold). */
export function severityBand(score: number): AlertSeverity | "normal" {
  if (score >= 85) return "critical";
  if (score >= 70) return "high";
  if (score >= 50) return "medium";
  if (score >= 30) return "low";
  return "normal";
}

function escalate(sev: AlertSeverity): AlertSeverity {
  switch (sev) {
    case "low":
      return "medium";
    case "medium":
      return "high";
    case "high":
      return "critical";
    case "critical":
      return "critical";
  }
}

/**
 * Combined severity: the strongest fired signal wins; three or more
 * independent signals escalate one step (weak signals combine into a
 * stronger alert). Village proximity alone stays at its own severity.
 */
export function combinedSeverity(findings: DetectorFinding[]): AlertSeverity {
  const fired = findings.filter((f) => f.detected);
  const strongest = fired.reduce<AlertSeverity>(
    (max, f) => (SEVERITY_RANK[f.baseSeverity] > SEVERITY_RANK[max] ? f.baseSeverity : max),
    "low",
  );
  if (fired.length >= 3) return escalate(strongest);
  return strongest;
}

/** True when ≥2 distinct signals fired for the same tiger (combined alert). */
export function hasMultipleSignals(findings: DetectorFinding[]): boolean {
  return findings.filter((f) => f.detected).length >= 2;
}
