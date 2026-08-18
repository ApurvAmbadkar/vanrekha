/**
 * Human-privacy guard (P1).
 *
 * Camera traps regularly photograph people — forest staff checking
 * cameras, villagers, poachers. Faces and identifiable people are not
 * wildlife data, and they must not flow into the identification /
 * catalogue pipeline or be published with station/timestamp metadata.
 *
 * The guard works on the YOLO-World person-detection pass the sidecar
 * runs alongside its tiger pass (scripts/tiger_detect_server.py →
 * tiger_detector.py). A frame containing a person above the confidence
 * floor is QUARANTINED:
 *   - no observation is created (batch),
 *   - no DINOv2 identification / gallery enrollment runs (it cannot
 *     reach the catalogue),
 *   - the UI says why (a person was detected; the frame is not wildlife
 *     data).
 *
 * Honest limits: person screening requires the Python sidecar. When the
 * sidecar is unavailable and the ViT classifier runs instead, the frame
 * is NOT privacy-screened — the result says so explicitly rather than
 * pretending a screen happened.
 */
import type { SidecarAnalyzeResult } from "@/lib/pipeline/sidecar";

/** Person-detection confidence floor, mirroring the sidecar's PERSON_CONF. */
export const PERSON_CONFIDENCE_FLOOR = 0.2;

export const PRIVACY_QUARANTINE_REASON =
  "Person detected in this frame — quarantined for privacy. It is not wildlife data and is excluded from identification and the tiger catalogue.";

export const PRIVACY_UNSCREENED_REASON =
  "Person screening unavailable (YOLO service offline) — this frame was not privacy-screened. Review before publishing.";

export interface PersonInfo {
  /** True when at least one person box cleared the confidence floor. */
  personDetected: boolean;
  /** Number of person boxes. */
  personCount: number;
  /** Strongest person-box confidence (0–1). */
  personMaxConfidence: number;
}

export interface PrivacyDecision {
  /** True when a person-detection pass actually ran on this frame. */
  screened: boolean;
  /** True when the frame must be quarantined (a person was detected). */
  quarantine: boolean;
  /** Human-readable reason; null when nothing to act on. */
  reason: string | null;
}

/** Extract the person-detection summary from a sidecar analyze result. */
export function personInfoFromSidecar(
  data: SidecarAnalyzeResult | undefined,
): PersonInfo {
  const detected = data?.person_detected === true;
  return {
    personDetected: detected,
    personCount: detected ? (data?.person_count ?? 0) : 0,
    personMaxConfidence: detected ? (data?.person_max_confidence ?? 0) : 0,
  };
}

/** The privacy decision for a screened frame (sidecar path). */
export function privacyDecision(person: PersonInfo | undefined): PrivacyDecision {
  if (!person) {
    // No person information at all (older sidecar) — the frame was not
    // screened; say so instead of silently assuming it was.
    return {
      screened: false,
      quarantine: false,
      reason: PRIVACY_UNSCREENED_REASON,
    };
  }
  const detected =
    person.personDetected &&
    person.personMaxConfidence >= PERSON_CONFIDENCE_FLOOR;
  return detected
    ? { screened: true, quarantine: true, reason: PRIVACY_QUARANTINE_REASON }
    : { screened: true, quarantine: false, reason: null };
}

/** Decision when the sidecar never ran (classifier fallback / unavailable). */
export function unscreenedPrivacy(): PrivacyDecision {
  return { screened: false, quarantine: false, reason: PRIVACY_UNSCREENED_REASON };
}
