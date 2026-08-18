import type { AnomalyConfig } from "@/lib/anomaly/config";
import type {
  Alert,
  AlertSeverity,
  AlertType,
  CameraStation,
  Observation,
  Tiger,
} from "@/lib/types";

/** Everything a detector needs to evaluate one tiger. */
export interface DetectorContext {
  tiger: Tiger;
  /** This tiger's observations, chronological. */
  mine: Observation[];
  stationById: Map<string, CameraStation>;
  /** Earliest observation timestamp per station, across ALL tigers — the
   *  survey-effort record used to tell newly installed cameras apart from
   *  genuine movement. */
  stationFirstSeen: Map<string, string>;
  /**
   * Latest observation timestamp across ALL captures (any species, any
   * station) — whether the camera network kept recording. A tiger's
   * absence while the WHOLE network went quiet is a survey artefact
   * ("insufficient data"), not a behavioral deviation.
   */
  surveyLastActive: string | null;
  now: Date;
  cfg: AnomalyConfig;
}

/**
 * One detector's result. Every fired finding carries an explanation
 * (WHY) and evidence (WHAT triggered it) — explainable alerts.
 */
export interface DetectorFinding {
  detected: boolean;
  type: AlertType;
  /** Base severity per the anomaly rules (engine may escalate when combined). */
  baseSeverity: AlertSeverity;
  /** Score contribution (0–100 weight) — monitoring priority, not risk. */
  weight: number;
  explanation: string;
  evidence: string[];
  /** Alert payload WITHOUT id/status/severity/score/explanation/evidence. */
  payload: Omit<
    Alert,
    "id" | "status" | "severity" | "score" | "explanation" | "evidence"
  > | null;
}

export type Detector = (ctx: DetectorContext) => DetectorFinding;

export const SEVERITY_RANK: Record<AlertSeverity, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};
