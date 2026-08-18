import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FileGalleryStore } from "./gallery-store";
import type { Gallery } from "./gallery";

const GALLERY: Gallery = [
  {
    tigerId: "T-001",
    embedding: [0.1, 0.2, 0.3],
    sources: ["a.jpg"],
    createdAt: "2026-01-01T00:00:00Z",
  },
  {
    tigerId: "T-002",
    embedding: [-0.4, 0.5, 0.6],
    sources: ["b.jpg", "c.jpg"],
    createdAt: "2026-02-01T00:00:00Z",
  },
];

describe("FileGalleryStore", () => {
  it("round-trips a gallery through JSON", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gallery-store-"));
    try {
      const path = join(dir, "gallery.json");
      const store = new FileGalleryStore(path);
      await store.save(GALLERY);
      expect(await store.load()).toEqual(GALLERY);
      expect(await store.listIds()).toEqual(["T-001", "T-002"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("returns an empty gallery when the file does not exist yet", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gallery-store-"));
    try {
      const store = new FileGalleryStore(join(dir, "missing.json"));
      expect(await store.load()).toEqual([]);
      expect(await store.listIds()).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("writes the existing version-controllable format", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gallery-store-"));
    try {
      const path = join(dir, "gallery.json");
      await new FileGalleryStore(path).save(GALLERY);
      const raw = JSON.parse(await readFile(path, "utf8")) as Gallery;
      expect(raw).toEqual(GALLERY);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
