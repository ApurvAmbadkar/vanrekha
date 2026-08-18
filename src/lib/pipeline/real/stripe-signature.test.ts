import { describe, expect, it } from "vitest";
import { computeStripeSignature } from "./stripe-signature";

const W = 320;
const H = 240;

function uniform(value: number): Uint8Array {
  return new Uint8Array(W * H).fill(value);
}

/** Vertical dark bands on a mid-gray flank — the tiger-stripe signature. */
function verticalStripes(bandWidth: number, gap: number, dark = 30, light = 150): Uint8Array {
  const out = new Uint8Array(W * H);
  const period = bandWidth + gap;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      out[y * W + x] = x % period < bandWidth ? dark : light;
    }
  }
  return out;
}

/** Horizontal dark bands — strong edges, but NOT tiger stripes. */
function horizontalStripes(bandHeight: number, gap: number): Uint8Array {
  const out = new Uint8Array(W * H);
  const period = bandHeight + gap;
  for (let y = 0; y < H; y++) {
    const v = y % period < bandHeight ? 30 : 150;
    for (let x = 0; x < W; x++) out[y * W + x] = v;
  }
  return out;
}

/** Deterministic uniform noise (mid-gray around 128). */
function noise(): Uint8Array {
  const out = new Uint8Array(W * H);
  let seed = 42;
  for (let i = 0; i < out.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    out[i] = 128 + ((seed >> 16) % 61) - 30; // 98..158
  }
  return out;
}

describe("computeStripeSignature", () => {
  it("reports no stripe pattern for a uniform frame", () => {
    const s = computeStripeSignature(uniform(128), W, H);
    expect(s.present).toBe(false);
    expect(s.score).toBe(0);
    expect(s.density).toBe(0);
    expect(s.coverage).toBe(0);
    expect(s.regularity).toBe(0);
  });

  it("detects vertical tiger-style stripes as a clear pattern", () => {
    const s = computeStripeSignature(verticalStripes(6, 10), W, H);
    expect(s.present).toBe(true);
    expect(s.density).toBeGreaterThan(0.3);
    expect(s.coverage).toBeGreaterThan(0.15);
    expect(s.regularity).toBeGreaterThan(0.4);
    expect(s.score).toBeGreaterThan(0.4);
  });

  it("scores horizontal stripes below vertical ones (tiger stripes are vertical)", () => {
    const vertical = computeStripeSignature(verticalStripes(6, 10), W, H);
    const horizontal = computeStripeSignature(horizontalStripes(6, 10), W, H);
    expect(vertical.density).toBeGreaterThan(horizontal.density * 2);
    expect(vertical.score).toBeGreaterThan(horizontal.score);
  });

  it("does not treat pure noise as a stripe pattern", () => {
    const s = computeStripeSignature(noise(), W, H);
    // Noise has plenty of edges but no dark-band layout or periodicity.
    expect(s.regularity).toBeLessThan(0.3);
    expect(s.present).toBe(false);
  });

  it("isolates the flank as the central band of the crop", () => {
    const s = computeStripeSignature(verticalStripes(6, 10), W, H);
    expect(s.flankBox.x).toBeGreaterThan(0);
    expect(s.flankBox.y).toBeCloseTo(0.2, 5);
    expect(s.flankBox.width).toBeLessThan(1);
    expect(s.flankBox.height).toBeCloseTo(0.6, 5);
  });

  it("produces a fixed-length queryable signature", () => {
    const s = computeStripeSignature(verticalStripes(6, 10), W, H);
    expect(s.signature).toHaveLength(32);
    const norm = Math.sqrt(s.signature.reduce((sum, v) => sum + v * v, 0));
    expect(norm).toBeCloseTo(1, 5); // L2-normalized
  });

  it("throws when the pixel count does not match", () => {
    expect(() => computeStripeSignature(new Uint8Array(10), 64, 48)).toThrow();
  });
});
