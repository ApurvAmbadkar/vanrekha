import { describe, expect, it } from "vitest";
import {
  classifyTigerPresence,
  TIGER_CLASS,
  type Prediction,
} from "./presence";

/**
 * Real model outputs (onnx-community/animal_151_types_image_detection-ONNX,
 * top-3, measured on real photos — see probe):
 *   tiger photos      → panthera-tigris top-1 (0.08–0.20), runner-up 0.01–0.03
 *   deer photo        → rusa-unicolor top-1, tiger 0.000
 *   leopard photo     → panthera-pardus top-1, tiger 0.000
 */
const TIGER_PHOTO: Prediction[] = [
  { label: TIGER_CLASS, score: 0.203 },
  { label: "panthera-onca", score: 0.013 },
  { label: "panthera-leo", score: 0.009 },
];

const TIGER_PHOTO_LOW_SCORE: Prediction[] = [
  { label: TIGER_CLASS, score: 0.082 },
  { label: "smilodon-populator", score: 0.015 },
  { label: "panthera-onca", score: 0.009 },
];

const DEER_PHOTO: Prediction[] = [
  { label: "rusa-unicolor", score: 0.08 },
  { label: "alces-alces", score: 0.043 },
  { label: "cervus-elaphus", score: 0.031 },
];

const LEOPARD_PHOTO: Prediction[] = [
  { label: "panthera-pardus", score: 0.233 },
  { label: "acinonyx-jubatus", score: 0.048 },
  { label: "panthera-tigris", score: 0.0 },
];

describe("classifyTigerPresence", () => {
  it("calls a real tiger photo 'tiger'", () => {
    const r = classifyTigerPresence(TIGER_PHOTO);
    expect(r.verdict).toBe("tiger");
    expect(r.tigerRank).toBe(1);
    expect(r.tigerScore).toBeCloseTo(0.203, 3);
    expect(r.margin).toBeGreaterThan(10); // 0.203 / 0.013 ≈ 15.6
  });

  it("still calls a low-score-but-top-1 tiger photo 'tiger'", () => {
    // Absolute score is low (0.082) but the rank signal is decisive —
    // the whole point of the rank-based rule.
    const r = classifyTigerPresence(TIGER_PHOTO_LOW_SCORE);
    expect(r.verdict).toBe("tiger");
    expect(r.tigerRank).toBe(1);
  });

  it("says 'none' for a deer photo (tiger score 0.000)", () => {
    const r = classifyTigerPresence(DEER_PHOTO);
    expect(r.verdict).toBe("none");
    expect(r.tigerRank).toBeNull();
    expect(r.tigerScore).toBe(0);
  });

  it("says 'none' for a leopard photo even when it beats everything", () => {
    const r = classifyTigerPresence(LEOPARD_PHOTO);
    expect(r.verdict).toBe("none");
    expect(r.tigerScore).toBe(0);
  });

  it("flags a tiger in top-3 but not top-1 as 'possible'", () => {
    const r = classifyTigerPresence([
      { label: "panthera-pardus", score: 0.15 },
      { label: TIGER_CLASS, score: 0.05 },
      { label: "panthera-leo", score: 0.02 },
    ]);
    expect(r.verdict).toBe("possible");
    expect(r.tigerRank).toBe(2);
  });

  it("respects custom thresholds", () => {
    const r = classifyTigerPresence(TIGER_PHOTO_LOW_SCORE, {
      tigerFloor: 0.2, // stricter than the observed 0.082
      possibleFloor: 0.02,
      possibleTopK: 3,
    });
    expect(r.verdict).toBe("possible"); // top-1 but below floor
  });

  it("handles an empty prediction list", () => {
    const r = classifyTigerPresence([]);
    expect(r.verdict).toBe("none");
    expect(r.tigerRank).toBeNull();
    expect(r.margin).toBeNull();
  });
});
