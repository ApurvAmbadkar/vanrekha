import { describe, expect, it } from "vitest";
import type { SidecarAnalyzeResult } from "@/lib/pipeline/sidecar";
import {
  PERSON_CONFIDENCE_FLOOR,
  PRIVACY_QUARANTINE_REASON,
  personInfoFromSidecar,
  privacyDecision,
  unscreenedPrivacy,
} from "./privacy";

describe("personInfoFromSidecar", () => {
  it("extracts a detected person from the sidecar result", () => {
    const info = personInfoFromSidecar({
      ok: true,
      verdict: "tiger",
      person_detected: true,
      person_count: 2,
      person_max_confidence: 0.87,
    } as SidecarAnalyzeResult);
    expect(info).toEqual({
      personDetected: true,
      personCount: 2,
      personMaxConfidence: 0.87,
    });
  });

  it("returns an empty summary when no person was detected", () => {
    const info = personInfoFromSidecar({
      ok: true,
      verdict: "no_tiger",
      person_detected: false,
    } as SidecarAnalyzeResult);
    expect(info.personDetected).toBe(false);
    expect(info.personCount).toBe(0);
    expect(info.personMaxConfidence).toBe(0);
  });

  it("handles an old sidecar that does not report person fields", () => {
    const info = personInfoFromSidecar({ ok: true, verdict: "tiger" } as SidecarAnalyzeResult);
    expect(info.personDetected).toBe(false);
  });
});

describe("privacyDecision", () => {
  it("quarantines a frame with a person above the confidence floor", () => {
    const d = privacyDecision({
      personDetected: true,
      personCount: 1,
      personMaxConfidence: 0.9,
    });
    expect(d.screened).toBe(true);
    expect(d.quarantine).toBe(true);
    expect(d.reason).toMatch(/privacy/i);
  });

  it("quarantines even a modest-confidence person (privacy favors recall)", () => {
    const d = privacyDecision({
      personDetected: true,
      personCount: 1,
      personMaxConfidence: PERSON_CONFIDENCE_FLOOR,
    });
    expect(d.quarantine).toBe(true);
  });

  it("allows a frame with no person", () => {
    const d = privacyDecision({ personDetected: false, personCount: 0, personMaxConfidence: 0 });
    expect(d.screened).toBe(true);
    expect(d.quarantine).toBe(false);
    expect(d.reason).toBeNull();
  });

  it("treats a missing person summary as unscreened, not clean", () => {
    const d = privacyDecision(undefined);
    expect(d.screened).toBe(false);
    expect(d.quarantine).toBe(false);
    expect(d.reason).toMatch(/not privacy-screened/i);
  });

  it("exposes the quarantine reason verbatim", () => {
    expect(PRIVACY_QUARANTINE_REASON).toMatch(/excluded from identification/i);
  });
});

describe("unscreenedPrivacy", () => {
  it("marks classifier-fallback frames as unscreened", () => {
    const d = unscreenedPrivacy();
    expect(d.screened).toBe(false);
    expect(d.quarantine).toBe(false);
    expect(d.reason).toMatch(/YOLO service offline/i);
  });
});
