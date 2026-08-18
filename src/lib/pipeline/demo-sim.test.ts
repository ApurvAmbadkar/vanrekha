import { describe, expect, it } from "vitest";
import { simulateDemoAnalysis, type DemoAnalysisResult } from "./demo-sim";

/** The deterministic content of a result — excludes wall-clock + input name. */
function deterministicOf(
  r: DemoAnalysisResult,
): Omit<DemoAnalysisResult, "analyzedAt" | "fileName"> {
  const { analyzedAt, fileName, ...rest } = r;
  void analyzedAt;
  void fileName;
  return rest;
}

describe("simulateDemoAnalysis (P1 deterministic demo)", () => {
  it("produces IDENTICAL results for identical bytes (determinism)", () => {
    const buffer = Buffer.from("camera-trap-frame-0421");
    const a = simulateDemoAnalysis(buffer, "frame.jpg");
    const b = simulateDemoAnalysis(buffer, "renamed.jpg"); // name must not matter
    // Everything except the wall-clock analyzedAt and the input fileName is
    // deterministic — the same bytes always produce the same simulated
    // inference, regardless of what the file is called.
    expect(a.analyzedAt).toBeDefined();
    expect(deterministicOf(a)).toEqual(deterministicOf(b));
    expect(a.imageHash).toBe(b.imageHash);
    expect(a.identification.bestMatch).toBe(b.identification.bestMatch);
    expect(a.tigerScore).toBe(b.tigerScore);
    expect(a.verdict).toBe(b.verdict);
  });

  it("produces different results for different bytes", () => {
    const a = simulateDemoAnalysis(Buffer.from("frame-1"), "a.jpg");
    const b = simulateDemoAnalysis(Buffer.from("frame-2"), "b.jpg");
    // Not guaranteed to differ in every field, but the hash key must differ
    // and the two results must never be the identical object.
    expect(a.imageHash).not.toBe(b.imageHash);
  });

  it("is ALWAYS labeled as simulated with the demo engine — never real AI", () => {
    const res = simulateDemoAnalysis(Buffer.from("anything"), "x.jpg");
    expect(res.engine).toBe("demo");
    expect(res.simulated).toBe(true);
    expect(res.model).toMatch(/SIMULATED DEMO/);
  });

  it("returns a well-formed no-tiger result", () => {
    // Find a hash whose deterministic roll is "no tiger".
    let res = simulateDemoAnalysis(Buffer.from("probe-0"), "p.jpg");
    let i = 0;
    while (res.verdict !== "none" && i < 200) {
      res = simulateDemoAnalysis(Buffer.from(`probe-${++i}`), "p.jpg");
    }
    expect(res.verdict).toBe("none");
    expect(res.tigerCount).toBe(0);
    expect(res.identification.bestMatch).toBeNull();
    expect(res.identification.status).toBe("unknown");
    expect(res.detections).toEqual([]);
  });

  it("returns a well-formed tiger result with plausible fields", () => {
    // Find a hash whose deterministic roll is "tiger".
    let res = simulateDemoAnalysis(Buffer.from("probe-0"), "p.jpg");
    let i = 0;
    while (res.verdict !== "tiger" && i < 200) {
      res = simulateDemoAnalysis(Buffer.from(`probe-${++i}`), "p.jpg");
    }
    expect(res.verdict).toBe("tiger");
    expect(res.tigerCount).toBeGreaterThanOrEqual(1);
    expect(res.identification.bestMatch).toMatch(/^T-00[1-4]$/);
    expect(res.identification.similarity).toBeGreaterThanOrEqual(0.78);
    expect(res.identification.similarity).toBeLessThanOrEqual(0.98);
    expect(res.identification.candidates.length).toBeGreaterThanOrEqual(2);
    // The best candidate is ranked first.
    expect(res.identification.candidates[0].tigerId).toBe(res.identification.bestMatch);
  });

  it("never exceeds the demo tiger gallery", () => {
    const res = simulateDemoAnalysis(Buffer.from("any"), "x.jpg");
    if (res.identification.bestMatch) {
      expect(res.identification.bestMatch).toMatch(/^T-00[1-4]$/);
    }
  });
});
