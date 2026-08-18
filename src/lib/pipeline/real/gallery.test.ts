import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  galleryFromMap,
  galleryToMap,
  loadGalleryFromFile,
  meanNormalizedEmbedding,
  normalizeVector,
  saveGalleryToFile,
} from "./gallery";

const tmpDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tmpDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function tmpDir(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "gallery-test-"));
  tmpDirs.push(d);
  return d;
}

describe("normalizeVector", () => {
  it("returns unit length", () => {
    const v = normalizeVector([3, 4]);
    expect(Math.hypot(v[0], v[1])).toBeCloseTo(1, 10);
  });

  it("returns the vector unchanged when norm is zero", () => {
    expect(normalizeVector([0, 0])).toEqual([0, 0]);
  });
});

describe("meanNormalizedEmbedding", () => {
  it("averages and renormalizes unit vectors", () => {
    // e1 and e2 → mean (0.5, 0.5) → unit (0.7071, 0.7071).
    const mean = meanNormalizedEmbedding([
      [1, 0, 0],
      [0, 1, 0],
    ]);
    expect(mean[0]).toBeCloseTo(Math.SQRT1_2, 10);
    expect(mean[1]).toBeCloseTo(Math.SQRT1_2, 10);
    expect(mean[2]).toBeCloseTo(0, 10);
  });

  it("throws on empty input", () => {
    expect(() => meanNormalizedEmbedding([])).toThrow(/zero vectors/);
  });

  it("throws on dimension mismatch", () => {
    expect(() =>
      meanNormalizedEmbedding([
        [1, 0, 0],
        [1, 0],
      ]),
    ).toThrow(/dimension mismatch/);
  });

  it("is invariant to an identical vector repeated", () => {
    const a = normalizeVector([3, 4, 0]);
    const mean = meanNormalizedEmbedding([a, a]);
    expect(mean[0]).toBeCloseTo(a[0], 10);
    expect(mean[1]).toBeCloseTo(a[1], 10);
  });
});

describe("gallery JSON round-trip", () => {
  it("persists and reloads entries exactly", async () => {
    const dir = await tmpDir();
    const path = join(dir, "gallery.json");
    const gallery = [
      {
        tigerId: "T-001",
        embedding: normalizeVector([1, 2, 3]),
        sources: ["data/gallery/T-001/raj.jpg"],
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    await saveGalleryToFile(path, gallery);
    const loaded = await loadGalleryFromFile(path);
    expect(loaded).toEqual(gallery);
    expect(galleryToMap(loaded).get("T-001")).toEqual(gallery[0].embedding);
  });

  it("rejects a non-array file", async () => {
    const dir = await tmpDir();
    const path = join(dir, "gallery.json");
    await writeFile(path, "{}", "utf8");
    await expect(loadGalleryFromFile(path)).rejects.toThrow(/not a JSON array/);
  });

  it("galleryFromMap builds entries with sources", () => {
    const map = new Map([["T-001", [1, 0]]]);
    const g = galleryFromMap(map, { "T-001": ["a.jpg"] });
    expect(g[0].tigerId).toBe("T-001");
    expect(g[0].sources).toEqual(["a.jpg"]);
    expect(g[0].createdAt).toBeTruthy();
  });
});

describe("integration with match", () => {
  it("builds a Map usable by matchEmbedding", async () => {
    const dir = await tmpDir();
    const path = join(dir, "gallery.json");
    await saveGalleryToFile(path, [
      {
        tigerId: "T-001",
        embedding: [1, 0],
        sources: [],
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ]);
    const loaded = await loadGalleryFromFile(path);
    const map = galleryToMap(loaded);
    expect(map.get("T-001")).toEqual([1, 0]);
  });
});
