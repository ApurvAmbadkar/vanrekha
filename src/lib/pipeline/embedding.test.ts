import { describe, expect, it } from "vitest";
import { mulberry32 } from "@/lib/utils/rng";
import { EMBEDDING_DIM } from "./config";
import { hashStringToSeed, normalize, randomUnitVector } from "./embedding";

const BASE_SEED = 1234;

describe("embedding helpers", () => {
  it("hashStringToSeed is deterministic", () => {
    expect(hashStringToSeed("T-001")).toBe(hashStringToSeed("T-001"));
  });

  it("randomUnitVector returns a unit-length vector", () => {
    const v = randomUnitVector(mulberry32(BASE_SEED), EMBEDDING_DIM);
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
    expect(norm).toBeCloseTo(1, 5);
  });

  it("normalize produces a unit vector", () => {
    const v = normalize([3, 4]);
    expect(Math.sqrt(v[0] * v[0] + v[1] * v[1])).toBeCloseTo(1);
  });
});
