import { beforeEach, describe, expect, it } from "vitest";
import {
  contentHash,
  imageIdFromHash,
  isProcessed,
  markProcessed,
  resetProcessedRegistry,
} from "./dedup";

describe("batch duplicate protection", () => {
  beforeEach(() => resetProcessedRegistry());

  it("hashes identical bytes identically and different bytes differently", () => {
    const a = Buffer.from("tiger-trap-frame-1");
    const b = Buffer.from("tiger-trap-frame-1");
    const c = Buffer.from("tiger-trap-frame-2");
    expect(contentHash(a)).toBe(contentHash(b));
    expect(contentHash(a)).not.toBe(contentHash(c));
  });

  it("builds a stable short image id from the hash", () => {
    const id = imageIdFromHash(contentHash(Buffer.from("same-bytes")));
    expect(id).toMatch(/^IMG-[0-9A-F]{12}$/);
    expect(id).toBe(imageIdFromHash(contentHash(Buffer.from("same-bytes"))));
  });

  it("marks the first image processed and reports later duplicates", () => {
    const hash = contentHash(Buffer.from("camera-001"));
    expect(markProcessed(hash, "IMG-AAAA")).toBeNull();
    expect(isProcessed(hash)).toBe(true);
    expect(markProcessed(hash, "IMG-BBBB")).toBe("IMG-AAAA");
  });

  it("does not confuse different images", () => {
    markProcessed(contentHash(Buffer.from("img-a")), "IMG-A");
    expect(markProcessed(contentHash(Buffer.from("img-b")), "IMG-B")).toBeNull();
  });

  it("resets the registry", () => {
    const hash = contentHash(Buffer.from("x"));
    markProcessed(hash, "IMG-X");
    resetProcessedRegistry();
    expect(isProcessed(hash)).toBe(false);
  });
});
