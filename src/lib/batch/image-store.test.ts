import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fileNameForHash,
  isSafeStoredFileName,
  loadImageBytes,
  saveImageBytes,
  storedImageUrl,
} from "./image-store";

/** Isolate tests: point the images root at a throwaway temp directory. */
let tmp: string;
function withTmp(): string {
  tmp = mkdtempSync(join(tmpdir(), "vanrekha-images-"));
  process.env.DATA_IMAGES = tmp;
  return tmp;
}

afterEach(() => {
  if (tmp) {
    rmSync(tmp, { recursive: true, force: true });
    tmp = "";
  }
  delete process.env.DATA_IMAGES;
});

describe("image-store — persistence", () => {
  it("writes bytes under the images root keyed by the content-hash id", async () => {
    withTmp();
    const bytes = Buffer.from("fake-jpeg-bytes");
    const hash = "deadbeefdeadbeefdeadbeefdeadbeef";
    const path = await saveImageBytes(hash, bytes, "CAM-07_20260815T040000.jpg");

    expect(path).toBe("IMG-DEADBEEFDEAD.jpg");
    const loaded = await loadImageBytes(path!);
    expect(loaded?.toString()).toBe("fake-jpeg-bytes");
  });

  it("derives the extension from the original file name", async () => {
    withTmp();
    const hash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const path = await saveImageBytes(hash, Buffer.from("x"), "frame.png");
    expect(path).toBe("IMG-AAAAAAAAAAAA.png");
  });

  it("falls back to .jpg for unknown extensions", async () => {
    withTmp();
    const hash = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const path = await saveImageBytes(hash, Buffer.from("x"), "frame.bin");
    expect(path).toBe("IMG-BBBBBBBBBBBB.jpg");
  });

  it("returns the same file for identical bytes (content-hash keying)", async () => {
    withTmp();
    const hash = "cafecafecafecafecafecafecafecafe";
    const a = await saveImageBytes(hash, Buffer.from("same"), "a.jpg");
    const b = await saveImageBytes(hash, Buffer.from("same"), "b.jpg");
    expect(a).toBe(b);
  });

  it("returns null and never throws when the root is unwritable", async () => {
    process.env.DATA_IMAGES = "/dev/null/not-a-dir";
    const hash = "dddddddddddddddddddddddddddddddd";
    const path = await saveImageBytes(hash, Buffer.from("x"), "a.jpg");
    expect(path).toBeNull();
  });
});

describe("image-store — safe addressing", () => {
  it("serves a stable same-origin URL for a hash", () => {
    expect(storedImageUrl("abc123abc123")).toBe("/stored/IMG-ABC123ABC123.jpg");
  });

  it("only accepts the IMG-<12 HEX>.<ext> pattern", () => {
    expect(isSafeStoredFileName("IMG-DEADBEEFDEAD.jpg")).toBe(true);
    expect(isSafeStoredFileName("IMG-deadbeefdead.png")).toBe(true);
    expect(isSafeStoredFileName("../IMG-DEADBEEFDEAD.jpg")).toBe(false);
    expect(isSafeStoredFileName("IMG-DEADBEEFDEAD")).toBe(false);
    expect(isSafeStoredFileName("IMG-DEADBEEFDEAD.gif")).toBe(false);
    expect(isSafeStoredFileName("IMG-NOTHEXDEAD.jpg")).toBe(false);
    expect(isSafeStoredFileName("raj.jpg")).toBe(false);
  });

  it("loadImageBytes refuses traversal attempts", async () => {
    withTmp();
    await expect(loadImageBytes("../../etc/passwd")).resolves.toBeNull();
  });
});

describe("image-store — fileNameForHash", () => {
  it("formats the short content-hash id", () => {
    expect(fileNameForHash("0123456789abcdef", ".jpg")).toBe("IMG-0123456789AB.jpg");
  });
});
