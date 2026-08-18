import { describe, expect, it } from "vitest";
import {
  DEFAULT_BLANK_THRESHOLDS,
  blankConfidenceFromStats,
  classifyBlank,
  computeBlankStats,
  summarizeFilterRun,
  type BlankStats,
  type FilterRunDecision,
} from "./blank-filter";

/* ------------------------------------------------------------------ */
/* computeBlankStats                                                    */
/* ------------------------------------------------------------------ */

function makeGray(width: number, height: number, value: number): Uint8Array {
  return new Uint8Array(width * height).fill(value);
}

function makeCheckered(
  width: number,
  height: number,
  a: number,
  b: number,
): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out[y * width + x] = (x + y) % 2 === 0 ? a : b;
    }
  }
  return out;
}

describe("computeBlankStats", () => {
  it("reports zero spread/entropy/edges for a uniform frame", () => {
    const stats = computeBlankStats(makeGray(64, 48, 128), 64, 48);
    expect(stats.mean).toBeCloseTo(128, 6);
    expect(stats.stdDev).toBe(0);
    expect(stats.entropy).toBe(0);
    expect(stats.edgeDensity).toBe(0);
  });

  it("measures a high-contrast checkered frame as high entropy + edges", () => {
    const stats = computeBlankStats(makeCheckered(64, 48, 10, 240), 64, 48);
    expect(stats.stdDev).toBeGreaterThan(100);
    // Checkered: two equally likely values → ~1 bit of entropy.
    expect(stats.entropy).toBeCloseTo(1, 2);
    expect(stats.edgeDensity).toBeGreaterThan(0.4);
  });

  it("computes mean and std for a noisy frame", () => {
    const width = 32;
    const height = 32;
    const data = new Uint8Array(width * height);
    for (let i = 0; i < data.length; i++) data[i] = (i * 7) % 256; // ramp
    const stats = computeBlankStats(data, width, height);
    expect(stats.mean).toBeGreaterThan(100);
    expect(stats.mean).toBeLessThan(156);
    expect(stats.stdDev).toBeGreaterThan(70);
  });

  it("throws when the pixel count does not match", () => {
    expect(() => computeBlankStats(new Uint8Array(10), 64, 48)).toThrow();
  });
});

/* ------------------------------------------------------------------ */
/* classifyBlank                                                        */
/* ------------------------------------------------------------------ */

const UNIFORM_BLACK: BlankStats = { width: 64, height: 48, mean: 2, stdDev: 1, entropy: 0.2, edgeDensity: 0 };
const UNIFORM_WHITE: BlankStats = { width: 64, height: 48, mean: 250, stdDev: 1, entropy: 0.1, edgeDensity: 0 };
const BUSY_FOREST: BlankStats = { width: 640, height: 480, mean: 90, stdDev: 42, entropy: 7.2, edgeDensity: 0.18 };
const DARK_NIGHT_TIGER: BlankStats = { width: 640, height: 480, mean: 12, stdDev: 9, entropy: 4.6, edgeDensity: 0.02 };
const BLURRED_GRASS: BlankStats = { width: 640, height: 480, mean: 60, stdDev: 14, entropy: 4.1, edgeDensity: 0.005 };

const TIGER_TOP1 = [{ label: "panthera-tigris", score: 0.18 }];
const FLAT_NOISE = [{ label: "panthera-pardus", score: 0.012 }];

describe("classifyBlank", () => {
  it("quarantines a statistically uniform black frame at high confidence", () => {
    const d = classifyBlank(UNIFORM_BLACK);
    expect(d.blank).toBe(true);
    expect(d.band).toBe("quarantine");
    expect(d.blankConfidence).toBeGreaterThanOrEqual(0.9);
    expect(d.tier).toBe("stats");
  });

  it("quarantines a uniform white frame", () => {
    const d = classifyBlank(UNIFORM_WHITE);
    expect(d.band).toBe("quarantine");
    expect(d.blank).toBe(true);
  });

  it("keeps a busy forest scene as a clear subject", () => {
    const d = classifyBlank(BUSY_FOREST);
    expect(d.blank).toBe(false);
    expect(d.band).toBe("subject");
    expect(d.blankConfidence).toBeLessThan(0.75);
  });

  it("does NOT quarantine a dark night frame with structure (stats only)", () => {
    // The critical safety case: a dark tiger photo must never be
    // auto-quarantined on stats alone. It lands in the review band —
    // above the decisive-subject ceiling, below the quarantine line —
    // where a human (or the tier-2 classifier) decides.
    const d = classifyBlank(DARK_NIGHT_TIGER);
    expect(d.blank).toBe(false);
    expect(d.band).toBe("review");
    expect(d.blankConfidence).toBeGreaterThan(
      DEFAULT_BLANK_THRESHOLDS.subjectCeiling,
    );
    expect(d.blankConfidence).toBeLessThan(DEFAULT_BLANK_THRESHOLDS.quarantine);
  });

  it("leaves blurred-grass frames in the review band without a classifier", () => {
    const d = classifyBlank(BLURRED_GRASS);
    expect(d.band).toBe("review");
    expect(d.blank).toBe(false); // stats-only → never auto-quarantine
  });

  it("classifier rescues a dark frame with a decisive animal top-1", () => {
    const d = classifyBlank(DARK_NIGHT_TIGER, { predictions: TIGER_TOP1 });
    expect(d.blank).toBe(false);
    expect(d.band).toBe("subject");
    expect(d.tier).toBe("classifier");
    expect(d.blankConfidence).toBeLessThan(0.5);
  });

  it("classifier confirms a flat-distribution frame as blank", () => {
    const d = classifyBlank(BLURRED_GRASS, { predictions: FLAT_NOISE });
    expect(d.blank).toBe(true);
    expect(d.band).toBe("quarantine");
    expect(d.tier).toBe("classifier");
    expect(d.blankConfidence).toBeGreaterThanOrEqual(0.9);
  });

  it("classifier with an indecisive score leaves the review band unchanged", () => {
    const d = classifyBlank(BLURRED_GRASS, {
      predictions: [{ label: "rusa-unicolor", score: 0.03 }],
    });
    expect(d.band).toBe("review");
    expect(d.blank).toBe(false);
  });

  it("subject band never consults the classifier", () => {
    const d = classifyBlank(BUSY_FOREST, { predictions: [] });
    expect(d.tier).toBe("stats");
    expect(d.band).toBe("subject");
  });

  it("respects custom thresholds", () => {
    // Defaults: a blurred-grass frame is ambiguous → review, never moved.
    expect(classifyBlank(BLURRED_GRASS).band).toBe("review");
    // An operator who lowers the quarantine line opts into moving
    // otherwise-ambiguous frames — the override actually takes effect.
    const aggressive = classifyBlank(BLURRED_GRASS, {
      thresholds: {
        quarantine: 0.6,
        subjectCeiling: 0.3,
        animalFloor: 0.05,
        noiseFloor: 0.02,
      },
    });
    expect(aggressive.band).toBe("quarantine");
    expect(aggressive.blank).toBe(true);
  });

  it("blankConfidenceFromStats is monotonic in each signal", () => {
    const flat: BlankStats = { width: 10, height: 10, mean: 50, stdDev: 0, entropy: 0, edgeDensity: 0 };
    const busy: BlankStats = { width: 10, height: 10, mean: 50, stdDev: 50, entropy: 7, edgeDensity: 0.2 };
    expect(blankConfidenceFromStats(flat)).toBeGreaterThan(
      blankConfidenceFromStats(busy),
    );
  });
});

/* ------------------------------------------------------------------ */
/* summarizeFilterRun                                                   */
/* ------------------------------------------------------------------ */

function decision(partial: Partial<FilterRunDecision>): FilterRunDecision {
  return {
    file: `/raw/${partial.relativePath ?? "x.jpg"}`,
    relativePath: partial.relativePath ?? "x.jpg",
    bytes: partial.bytes ?? 1000,
    blank: partial.blank ?? false,
    blankConfidence: partial.blankConfidence ?? 0,
    band: partial.band ?? "subject",
    tier: partial.tier ?? "stats",
    ...(partial.error !== undefined ? { error: partial.error } : {}),
  };
}

describe("summarizeFilterRun", () => {
  it("counts bands, bytes and estimated time saved", () => {
    const summary = summarizeFilterRun(
      [
        decision({ band: "quarantine", blank: true, bytes: 2_000_000 }),
        decision({ band: "quarantine", blank: true, bytes: 3_000_000 }),
        decision({ band: "review" }),
        decision({ band: "subject" }),
        decision({ error: "corrupt" }),
      ],
      { frameInferenceMs: 3000 },
    );
    expect(summary.scanned).toBe(5);
    expect(summary.subject).toBe(1);
    expect(summary.review).toBe(1);
    expect(summary.quarantined).toBe(2);
    expect(summary.errors).toBe(1);
    expect(summary.bytesQuarantined).toBe(5_000_000);
    expect(summary.timeSavedMs).toBe(6000);
  });

  it("reports zero time saved when nothing is quarantined", () => {
    const summary = summarizeFilterRun([decision({ band: "subject" })]);
    expect(summary.quarantined).toBe(0);
    expect(summary.bytesQuarantined).toBe(0);
    expect(summary.timeSavedMs).toBe(0);
  });
});
