import { describe, expect, it } from "vitest";
import type { Gallery } from "./gallery";
import {
  applyEnrollment,
  meanPoolWith,
  nextTigerId,
  planEnrollment,
  type EnrollmentAction,
} from "./enrollment";
import type { StripeSignature } from "./stripe-signature";

/* ------------------------------------------------------------------ */
/* nextTigerId                                                         */
/* ------------------------------------------------------------------ */

describe("nextTigerId", () => {
  it("allocates the first free ID in sequence", () => {
    expect(nextTigerId([])).toBe("T-001");
    expect(nextTigerId(["T-001"])).toBe("T-002");
    expect(nextTigerId(["T-001", "T-002", "T-003"])).toBe("T-004");
  });

  it("grows monotonically past gaps — never reissues an ID", () => {
    expect(nextTigerId(["T-001", "T-003"])).toBe("T-004");
    expect(nextTigerId(["T-001", "T-002", "T-004"])).toBe("T-005");
  });

  it("pads to three digits then grows naturally", () => {
    expect(nextTigerId(["T-009"])).toBe("T-010");
    expect(nextTigerId(["T-099"])).toBe("T-100");
    expect(nextTigerId(["T-999"])).toBe("T-1000");
  });

  it("ignores non-conforming IDs", () => {
    expect(nextTigerId(["UNKNOWN", "T-002"])).toBe("T-003");
  });
});

/* ------------------------------------------------------------------ */
/* planEnrollment                                                      */
/* ------------------------------------------------------------------ */

const STRIPED: StripeSignature = {
  present: true,
  score: 0.7,
  density: 0.8,
  coverage: 0.3,
  regularity: 0.5,
  flankBox: { x: 0.05, y: 0.2, width: 0.9, height: 0.6 },
  signature: [],
};
const BLURRY: StripeSignature = { ...STRIPED, present: false, score: 0.2 };

function plan(partial: {
  tigerId?: string | null;
  confidence?: number;
  reviewRequired?: boolean;
  stripe?: StripeSignature | null;
  qualityUsable?: boolean;
}): EnrollmentAction {
  return planEnrollment({
    tigerId: partial.tigerId ?? null,
    confidence: partial.confidence ?? 0,
    reviewRequired: partial.reviewRequired ?? false,
    stripe: partial.stripe ?? null,
    qualityUsable: partial.qualityUsable,
    knownTigerIds: ["T-001", "T-002"],
  });
}

describe("planEnrollment", () => {
  it("strengthens the reference on a confident match", () => {
    const a = plan({ tigerId: "T-001", confidence: 0.87 });
    expect(a.type).toBe("update");
    if (a.type === "update") expect(a.tigerId).toBe("T-001");
  });

  it("defers ambiguous matches to human review — never guesses", () => {
    const a = plan({ tigerId: "T-001", confidence: 0.66, reviewRequired: true });
    expect(a.type).toBe("defer");
    if (a.type === "defer") expect(a.reason).toMatch(/review/i);
  });

  it("enrolls a confident new individual with the next free ID", () => {
    const a = plan({ stripe: STRIPED });
    expect(a.type).toBe("enroll");
    if (a.type === "enroll") expect(a.newTigerId).toBe("T-003"); // skips T-001/T-002
  });

  it("never enrolls an unknown without a detectable stripe pattern", () => {
    const a = plan({ stripe: BLURRY });
    expect(a.type).toBe("defer");
    if (a.type === "defer") expect(a.reason).toMatch(/stripe/i);
  });

  it("never enrolls an unknown when no stripe info is available", () => {
    expect(plan({ stripe: null }).type).toBe("defer");
  });

  it("defers quality-rejected crops regardless of matches", () => {
    const a = plan({ tigerId: "T-001", confidence: 0.95, qualityUsable: false });
    expect(a.type).toBe("defer");
  });
});

/* ------------------------------------------------------------------ */
/* applyEnrollment / meanPoolWith                                      */
/* ------------------------------------------------------------------ */

const GALLERY: Gallery = [
  { tigerId: "T-001", embedding: [1, 0, 0], sources: ["a.jpg"], createdAt: "2026-01-01" },
  { tigerId: "T-002", embedding: [0, 1, 0], sources: ["b.jpg"], createdAt: "2026-01-01" },
];

describe("applyEnrollment", () => {
  it("mean-pools the new view into an existing reference and keeps sources", () => {
    const { gallery, entry } = applyEnrollment(GALLERY, {
      action: { type: "update", tigerId: "T-001", reason: "match" },
      embedding: [0, 1, 0], // orthogonal view of T-001
      source: "c.jpg",
      now: "2026-08-17",
    });
    expect(gallery).toHaveLength(2);
    expect(entry?.sources).toEqual(["a.jpg", "c.jpg"]);
    expect(entry?.createdAt).toBe("2026-01-01"); // keep original creation
    // Mean of [1,0,0] and [0,1,0], renormalized.
    const norm = Math.sqrt(0.5);
    expect(entry?.embedding[0]).toBeCloseTo(norm, 6);
    expect(entry?.embedding[1]).toBeCloseTo(norm, 6);
  });

  it("appends a new entry when enrolling a new individual", () => {
    const { gallery, entry } = applyEnrollment(GALLERY, {
      action: { type: "enroll", newTigerId: "T-003", reason: "new" },
      embedding: [0, 0, 1],
      source: "d.jpg",
      now: "2026-08-17",
    });
    expect(gallery).toHaveLength(3);
    expect(entry?.tigerId).toBe("T-003");
    expect(entry?.sources).toEqual(["d.jpg"]);
  });

  it("creates a missing entry for an update (gallery out of sync)", () => {
    const { gallery, entry } = applyEnrollment(GALLERY, {
      action: { type: "update", tigerId: "T-099", reason: "match" },
      embedding: [0, 0, 1],
      source: "e.jpg",
    });
    expect(gallery).toHaveLength(3);
    expect(entry?.tigerId).toBe("T-099");
  });

  it("leaves the gallery untouched on defer", () => {
    const { gallery, entry } = applyEnrollment(GALLERY, {
      action: { type: "defer", reason: "review" },
      embedding: [0, 0, 1],
      source: "f.jpg",
    });
    expect(gallery).toBe(GALLERY); // same reference — not mutated
    expect(entry).toBeNull();
  });

  it("is pure — the input gallery is not mutated", () => {
    applyEnrollment(GALLERY, {
      action: { type: "enroll", newTigerId: "T-003", reason: "new" },
      embedding: [0, 0, 1],
      source: "d.jpg",
    });
    expect(GALLERY).toHaveLength(2);
  });
});

describe("meanPoolWith", () => {
  it("re-normalizes the pooled vector to unit length", () => {
    const pooled = meanPoolWith([1, 0, 0], [0, 1, 0]);
    const norm = Math.sqrt(pooled.reduce((s, x) => s + x * x, 0));
    expect(norm).toBeCloseTo(1, 6);
  });

  it("returns the new view when dimensions mismatch", () => {
    expect(meanPoolWith([1, 0], [0, 1, 0])).toEqual([0, 1, 0]);
  });
});
