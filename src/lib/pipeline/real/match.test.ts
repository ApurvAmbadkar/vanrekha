import { describe, expect, it } from "vitest";
import { galleryToMap, type GalleryEntry } from "./gallery";
import { matchEmbedding } from "./match";

/** Standard-basis unit vector (exactly orthonormal, exact cosine math). */
function basis(dim: number, axis: number): number[] {
  const v = new Array<number>(dim).fill(0);
  v[axis] = 1;
  return v;
}

function gallery(entries: [string, number[]][]): Map<string, number[]> {
  const list: GalleryEntry[] = entries.map(([tigerId, embedding]) => ({
    tigerId,
    embedding,
    sources: [],
    createdAt: "2026-01-01T00:00:00.000Z",
  }));
  return galleryToMap(list);
}

describe("matchEmbedding", () => {
  it("matches an identical vector confidently", () => {
    const v = basis(8, 0);
    const decision = matchEmbedding(v, gallery([["T-001", v]]));
    expect(decision.tigerId).toBe("T-001");
    expect(decision.confidence).toBe(1);
    expect(decision.reviewRequired).toBe(false);
  });

  it("returns a new individual for an orthogonal vector", () => {
    const decision = matchEmbedding(
      basis(8, 1),
      gallery([["T-001", basis(8, 0)]]),
    );
    expect(decision.tigerId).toBeNull();
    expect(decision.confidence).toBe(0);
    expect(decision.reviewRequired).toBe(false);
  });

  it("flags a 0.60-cosine best match for human review", () => {
    // query = 0.6·e1 + 0.8·e2 → unit length, cosine 0.60 with e1.
    const query = basis(8, 0).map((x, i) =>
      i === 0 ? 0.6 : i === 1 ? 0.8 : x,
    );
    const decision = matchEmbedding(query, gallery([["T-001", basis(8, 0)]]));
    expect(decision.tigerId).toBe("T-001");
    expect(decision.reviewRequired).toBe(true);
    expect(decision.confidence).toBeCloseTo(0.6, 2);
  });

  /** Unit vector with exactly cosine `cos` against basis(8, 0). */
  function unitWithCos(cos: number): number[] {
    const v = new Array<number>(8).fill(0);
    v[0] = cos;
    v[1] = Math.sqrt(1 - cos * cos);
    return v;
  }

  it("treats a 0.85-cosine best match as confident under the defaults", () => {
    const decision = matchEmbedding(unitWithCos(0.85), gallery([["T-001", basis(8, 0)]]));
    expect(decision.tigerId).toBe("T-001");
    expect(decision.reviewRequired).toBe(false);
  });

  it("treats a 0.55-cosine best match as a new individual under the defaults", () => {
    const decision = matchEmbedding(unitWithCos(0.55), gallery([["T-001", basis(8, 0)]]));
    expect(decision.tigerId).toBeNull();
    expect(decision.confidence).toBeCloseTo(0.55, 2);
    expect(decision.reviewRequired).toBe(false);
  });

  it("respects custom thresholds", () => {
    const decision = matchEmbedding(basis(8, 0), gallery([["T-001", basis(8, 0)]]), {
      match: 0.5,
      review: 0.4,
    });
    expect(decision.tigerId).toBe("T-001");
    expect(decision.reviewRequired).toBe(false);
  });

  it("handles an empty gallery", () => {
    const decision = matchEmbedding(basis(8, 0), new Map());
    expect(decision.tigerId).toBeNull();
    expect(decision.confidence).toBe(0);
    expect(decision.ranked).toEqual([]);
  });

  it("ranks candidates best-first and picks the top scorer", () => {
    // query closer to e2 (0.99) than e1 (0.10).
    const query = basis(8, 1).map((x, i) =>
      i === 1 ? 0.9 : i === 0 ? 0.1 : x,
    );
    const decision = matchEmbedding(
      query,
      gallery([
        ["T-001", basis(8, 0)],
        ["T-002", basis(8, 1)],
      ]),
    );
    expect(decision.tigerId).toBe("T-002");
    expect(decision.ranked[0].tigerId).toBe("T-002");
    expect(decision.ranked[0].score).toBeGreaterThanOrEqual(decision.ranked[1].score);
  });
});
