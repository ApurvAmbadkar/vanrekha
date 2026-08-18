import { describe, expect, it } from "vitest";
import { cosineSimilarity } from "./similarity";

describe("cosineSimilarity", () => {
  it("returns 1 for identical unit vectors", () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1);
  });

  it("returns -1 for opposite vectors", () => {
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1);
  });

  it("returns ~0 for orthogonal vectors", () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
  });

  it("scores positive-aligned vectors above orthogonal ones", () => {
    const aligned = cosineSimilarity([1, 0, 0], [0.9, 0.1, 0]);
    const orthogonal = cosineSimilarity([1, 0, 0], [0, 1, 0]);
    expect(aligned).toBeGreaterThan(orthogonal);
  });

  it("throws on dimension mismatch", () => {
    expect(() => cosineSimilarity([1, 0], [1, 0, 0])).toThrow(
      /dimension mismatch/i,
    );
  });

  it("returns 0 when a vector has zero length", () => {
    expect(cosineSimilarity([0, 0], [1, 0])).toBe(0);
  });
});
