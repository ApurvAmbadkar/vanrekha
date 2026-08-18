/**
 * Real-mode batch outcome mapping.
 *
 * Takes ONE single-image analysis result (exactly what /analyze produces)
 * and derives the batch decision: which tiger (if any) gets assigned,
 * whether the observation needs human review, and whether an observation
 * should be created at all. Pure and unit-testable; the server action
 * (processBatchImage) feeds it the real analysis and persists the result
 * through the SAME observation + anomaly code used by /analyze.
 */

import type { DetectionStatus } from "./types";

/** Structural subset of PhotoAnalysisResult the mapper needs. */
export interface BatchAnalysisInput {
  verdict: "tiger" | "possible" | "none";
  engine: "yolo-vit-ensemble" | "vit-classifier" | "demo" | "unavailable";
  quality?: { usable: boolean } | null;
  detections?: {
    verification: { status: "tiger" | "rejected" };
  }[];
  identification?: {
    bestMatch: string | null;
    similarity: number;
    status: "confident" | "possible" | "unknown" | "unavailable";
  };
  /** Human-privacy screening result (P1 guard). */
  privacy?: { quarantine: boolean; reason?: string | null };
}

export interface BatchOutcome {
  verdict: "tiger" | "no_tiger" | "quality_filtered";
  qualityUsable: boolean;
  /** Number of ViT-verified tiger boxes (ensemble path). */
  tigerCount: number;
  /**
   * Tiger to assign: confident → bestMatch; possible → bestMatch
   * (tentative, reviewRequired); unknown/unavailable → null.
   */
  tigerId: string | null;
  /** DINOv2 similarity to record (only when the assigned tiger is the best match). */
  similarity: number | null;
  outcomeStatus: DetectionStatus;
  /** True when the observation must land in the human review queue. */
  reviewRequired: boolean;
  /** True when an observation should be created for this image. */
  createObservation: boolean;
  /**
   * True when the frame contained a person and was quarantined for
   * privacy — never an observation, never an identification.
   */
  privacyQuarantined?: boolean;
}

export function deriveBatchOutcome(analysis: BatchAnalysisInput): BatchOutcome {
  // Privacy guard: a frame with a person is quarantined — it is not
  // wildlife data. No observation, no identification, no review row.
  if (analysis.privacy?.quarantine) {
    return {
      verdict: "no_tiger",
      qualityUsable: analysis.quality?.usable !== false,
      tigerCount: 0,
      tigerId: null,
      similarity: null,
      outcomeStatus: "none",
      reviewRequired: false,
      createObservation: false,
      privacyQuarantined: true,
    };
  }
  // Every real model failed — never create an observation from nothing.
  if (analysis.engine === "unavailable") {
    return {
      verdict: "no_tiger",
      qualityUsable: analysis.quality?.usable !== false,
      tigerCount: 0,
      tigerId: null,
      similarity: null,
      outcomeStatus: "none",
      reviewRequired: false,
      createObservation: false,
    };
  }
  const usable = analysis.quality?.usable !== false;
  if (!usable) {
    return {
      verdict: "quality_filtered",
      qualityUsable: false,
      tigerCount: 0,
      tigerId: null,
      similarity: null,
      outcomeStatus: "none",
      reviewRequired: false,
      createObservation: false,
    };
  }

  const ensemble = analysis.engine === "yolo-vit-ensemble";
  const verified =
    (analysis.detections ?? []).filter((d) => d.verification.status === "tiger").length;

  if (ensemble) {
    if (verified === 0) {
      return {
        verdict: "no_tiger",
        qualityUsable: true,
        tigerCount: 0,
        tigerId: null,
        similarity: null,
        outcomeStatus: "none",
        reviewRequired: false,
        createObservation: false,
      };
    }
    const id = analysis.identification;
    // Ensemble path: identity comes from DINOv2 on the verified crop.
    if (id?.status === "confident" && id.bestMatch) {
      return {
        verdict: "tiger",
        qualityUsable: true,
        tigerCount: verified,
        tigerId: id.bestMatch,
        similarity: id.similarity,
        outcomeStatus: "confident",
        reviewRequired: false,
        createObservation: true,
      };
    }
    if (id?.status === "possible" && id.bestMatch) {
      return {
        verdict: "tiger",
        qualityUsable: true,
        tigerCount: verified,
        tigerId: id.bestMatch, // tentative — never auto-confirmed
        similarity: id.similarity,
        outcomeStatus: "possible",
        reviewRequired: true,
        createObservation: true,
      };
    }
    if (id?.status === "unknown") {
      return {
        verdict: "tiger",
        qualityUsable: true,
        tigerCount: verified,
        tigerId: null, // UNKNOWN individual — never auto-assigned
        similarity: null,
        outcomeStatus: "unknown",
        reviewRequired: true,
        createObservation: true,
      };
    }
    // Identification unavailable (embedder/gallery failure): the tiger is
    // verified but its identity is unknown — human review.
    return {
      verdict: "tiger",
      qualityUsable: true,
      tigerCount: verified,
      tigerId: null,
      similarity: null,
      outcomeStatus: "unavailable",
      reviewRequired: true,
      createObservation: true,
    };
  }

  // Fallback path (ViT classifier, no boxes/crops): presence only.
  if (analysis.verdict === "tiger" || analysis.verdict === "possible") {
    return {
      verdict: "tiger",
      qualityUsable: true,
      tigerCount: 1,
      tigerId: null,
      similarity: null,
      outcomeStatus: "unavailable",
      reviewRequired: true,
      createObservation: true,
    };
  }
  return {
    verdict: "no_tiger",
    qualityUsable: true,
    tigerCount: 0,
    tigerId: null,
    similarity: null,
    outcomeStatus: "none",
    reviewRequired: false,
    createObservation: false,
  };
}
