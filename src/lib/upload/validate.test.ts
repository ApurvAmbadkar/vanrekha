import { describe, expect, it } from "vitest";
import {
  imageDimensionsFromBytes,
  imageKindFromBytes,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_DIMENSION,
  validateImageBuffer,
  validateImageFileMeta,
} from "./validate";

/** Minimal structurally-valid JPEG: SOI + APP0 + SOF0(height,width) + EOI. */
function jpegBytes(width: number, height: number): Uint8Array {
  // Standard 14-byte JFIF APP0 payload: id(5) version(2) units(1)
  // Xdensity(2) Ydensity(2) thumb(2).
  const app0 = Array.from(
    "JFIF\u0000\u0001\u0002\u0000\u0000\u0001\u0000\u0001\u0000\u0000",
    (c) => c.charCodeAt(0),
  );
  const out = [
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, ...app0, // APP0 (len 16)
    0xff, 0xc0, 0x00, 0x11, // SOF0 (len 17)
    0x08, // precision
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, // 3 components
    0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xd9, // EOI
  ];
  return Uint8Array.from(out);
}

/** Minimal structurally-valid PNG: signature + IHDR(width,height). */
function pngBytes(width: number, height: number): Uint8Array {
  const w = [(width >>> 24) & 0xff, (width >>> 16) & 0xff, (width >>> 8) & 0xff, width & 0xff];
  const h = [(height >>> 24) & 0xff, (height >>> 16) & 0xff, (height >>> 8) & 0xff, height & 0xff];
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // signature
    0x00, 0x00, 0x00, 0x0d, // IHDR length
    0x49, 0x48, 0x44, 0x52, // "IHDR"
    ...w, ...h,
    0x08, 0x02, 0x00, 0x00, 0x00, // bit depth / color / compression / filter / interlace
  ]);
}

describe("validateImageFileMeta — metadata gate (extension / MIME / size)", () => {
  it("accepts a valid JPEG with the correct metadata", () => {
    expect(
      validateImageFileMeta({ name: "cam-01.jpg", type: "image/jpeg", size: 2048 }),
    ).toBeNull();
  });

  it("accepts a valid PNG", () => {
    expect(
      validateImageFileMeta({ name: "cam-02.PNG", type: "image/png", size: 1024 }),
    ).toBeNull();
  });

  it("rejects an unsupported extension", () => {
    expect(
      validateImageFileMeta({ name: "cam-03.gif", type: "image/gif", size: 1024 }),
    ).toMatch(/unsupported file type/i);
    expect(
      validateImageFileMeta({ name: "notes.txt", type: "text/plain", size: 1024 }),
    ).toMatch(/unsupported file type/i);
  });

  it("rejects an invalid MIME type", () => {
    expect(
      validateImageFileMeta({ name: "cam-04.jpg", type: "image/gif", size: 1024 }),
    ).toMatch(/mime type/i);
    expect(
      validateImageFileMeta({ name: "cam-05.jpg", type: "text/html", size: 1024 }),
    ).toMatch(/mime type/i);
  });

  it("accepts an empty MIME type (some tools strip it — content gate decides)", () => {
    expect(
      validateImageFileMeta({ name: "cam-06.jpg", type: "", size: 1024 }),
    ).toBeNull();
  });

  it("rejects an empty file", () => {
    expect(
      validateImageFileMeta({ name: "cam-07.jpg", type: "image/jpeg", size: 0 }),
    ).toMatch(/empty/i);
  });

  it("rejects an oversized file at the metadata gate", () => {
    expect(
      validateImageFileMeta({
        name: "cam-08.jpg",
        type: "image/jpeg",
        size: MAX_IMAGE_BYTES + 1,
      }),
    ).toMatch(/too large/i);
  });

  it("accepts a file exactly at the size limit", () => {
    expect(
      validateImageFileMeta({ name: "cam-09.jpg", type: "image/jpeg", size: MAX_IMAGE_BYTES }),
    ).toBeNull();
  });
});

describe("imageKindFromBytes — magic-byte sniffing", () => {
  it("detects JPEG and PNG signatures", () => {
    expect(imageKindFromBytes(jpegBytes(120, 100))).toBe("jpeg");
    expect(imageKindFromBytes(pngBytes(640, 480))).toBe("png");
  });

  it("returns null for unknown / non-image bytes", () => {
    expect(imageKindFromBytes(Uint8Array.from([0x47, 0x49, 0x46]) /* GIF */)).toBeNull();
    expect(imageKindFromBytes(Uint8Array.from([0x25, 0x50, 0x44, 0x46]) /* PDF */)).toBeNull();
  });
});

describe("validateImageBuffer — content gate (magic / dimensions / bombs)", () => {
  it("accepts a valid JPEG and reads its dimensions", () => {
    const res = validateImageBuffer(jpegBytes(120, 100));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.kind).toBe("jpeg");
      expect(res.width).toBe(120);
      expect(res.height).toBe(100);
    }
  });

  it("accepts a valid PNG and reads its dimensions", () => {
    const res = validateImageBuffer(pngBytes(640, 480));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.kind).toBe("png");
      expect(res.width).toBe(640);
      expect(res.height).toBe(480);
    }
  });

  it("rejects corrupted bytes that are not an image", () => {
    const garbage = new Uint8Array(32).fill(0x00);
    const res = validateImageBuffer(garbage);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/corrupted|unsupported/i);
  });

  it("rejects a truncated image (magic present but no readable header)", () => {
    // JPEG magic + an APP0 segment that dangles off the end — the SOF
    // frame never appears, so the header cannot be read.
    const truncated = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...new Array(26).fill(0x4a)]);
    const res = validateImageBuffer(truncated);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/corrupted|truncated/i);
  });

  it("rejects a PNG with a garbage IHDR", () => {
    const bad = pngBytes(640, 480);
    bad[12] = 0x00; // "IHDR" → "IHDR" mangled
    bad[13] = 0x00;
    const res = validateImageBuffer(bad);
    expect(res.ok).toBe(false);
  });

  it("rejects a decompression-bomb image with huge dimensions", () => {
    const res = validateImageBuffer(jpegBytes(MAX_IMAGE_DIMENSION + 1, 100));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/too large/i);
  });

  it("rejects an image with zero dimensions", () => {
    const res = validateImageBuffer(pngBytes(0, 480));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/invalid dimensions/i);
  });

  it("accepts a content-valid image even if its extension/MIME label differs (content is the gate)", () => {
    // A JPEG renamed .png still has valid JPEG bytes — the content gate is
    // authoritative and the AI service receives a decodable image.
    const res = validateImageBuffer(jpegBytes(200, 150));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.kind).toBe("jpeg");
  });
});

describe("imageDimensionsFromBytes — parser sanity", () => {
  it("handles JPEG EXIF-style leading segments before SOF", () => {
    // Insert an APP1-style segment (length 30) before SOF0.
    const base = jpegBytes(300, 200);
    const app1 = Uint8Array.from([0xff, 0xe1, 0x00, 0x1e, ...new Array(28).fill(0x42)]);
    const withExif = Uint8Array.from([base[0], base[1], ...app1, ...base.slice(2)]);
    expect(imageKindFromBytes(withExif)).toBe("jpeg");
    expect(imageDimensionsFromBytes(withExif, "jpeg")).toEqual({ width: 300, height: 200 });
  });
});
