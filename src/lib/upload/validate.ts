/**
 * Shared image-upload validation for every entry point (/analyze, batch,
 * demo). Enforced in layers so unsupported files are rejected BEFORE they
 * reach the AI service:
 *
 *   1. Metadata gate  — file extension + MIME type + size (client + server)
 *   2. Content gate   — magic-byte sniffing + dimension parsing (server)
 *
 * A file must pass both gates to be analyzed. Messages are user-safe:
 * they never include filesystem paths or uploaded contents.
 */

/** Allowed file extensions (lowercase, with leading dot). */
export const ALLOWED_IMAGE_EXT = [".jpg", ".jpeg", ".png"] as const;

/** Allowed MIME types (browsers sometimes report image/jpg). */
export const ALLOWED_IMAGE_MIME = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
]);

/**
 * Maximum upload size. Camera-trap JPEGs are typically 1–8 MB, and the
 * Next.js server-action transport caps bodies at 10 MB — keeping this
 * equal to the transport limit means a rejected file fails HERE with a
 * clear message instead of being silently truncated upstream.
 */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** Minimum bytes an image must have to be plausible (magic + dims). */
const MIN_IMAGE_BYTES = 24;

/**
 * Maximum pixel dimension (decompression-bomb guard). A legitimate
 * camera-trap frame is far smaller; anything larger is rejected before
 * any decoder touches it.
 */
export const MAX_IMAGE_DIMENSION = 12_000;

export interface ImageFileMeta {
  name: string;
  type: string;
  size: number;
}

export type ImageKind = "jpeg" | "png";

export interface ImageDimensions {
  width: number;
  height: number;
}

export type UploadValidation =
  | { ok: true; kind: ImageKind; width: number; height: number }
  | { ok: false; message: string };

function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

/**
 * Metadata gate — extension + MIME + size. Pure and dependency-free so
 * the client components can run it before anything is uploaded.
 */
export function validateImageFileMeta(file: ImageFileMeta): string | null {
  if (!file.name) return "No file selected.";
  const ext = extOf(file.name);
  if (!(ALLOWED_IMAGE_EXT as readonly string[]).includes(ext)) {
    return `Unsupported file type (${ext || "none"}) — only .jpg, .jpeg and .png are accepted.`;
  }
  if (file.type !== "" && !ALLOWED_IMAGE_MIME.has(file.type)) {
    return `Unsupported MIME type (${file.type || "unknown"}) — only JPEG and PNG images are accepted.`;
  }
  if (file.size === 0) return "The file is empty.";
  if (file.size > MAX_IMAGE_BYTES) {
    return `File too large (${(file.size / 1024 / 1024).toFixed(1)} MB) — the maximum is ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)} MB.`;
  }
  return null;
}

/** Sniff the image kind from the leading magic bytes, if any. */
export function imageKindFromBytes(buffer: Uint8Array): ImageKind | null {
  if (buffer.length < 3) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpeg";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (
    buffer.length >= 8 &&
    sig.every((b, i) => buffer[i] === b)
  ) {
    return "png";
  }
  return null;
}

const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/**
 * Parse image dimensions from a JPEG or PNG header WITHOUT decoding the
 * image (no dependency, no decompression). Returns null when the header
 * is too short, truncated or structurally invalid.
 *
 * JPEG: walk the segment markers until a SOFn frame header is found
 * (height/width live right after the precision byte).
 * PNG: width/height sit in the IHDR chunk, 16 bytes in.
 */
export function imageDimensionsFromBytes(
  buffer: Uint8Array,
  kind: ImageKind,
): ImageDimensions | null {
  if (buffer.length < MIN_IMAGE_BYTES) return null;

  if (kind === "png") {
    // 8-byte signature, 4-byte length, 4-byte "IHDR", then width/height.
    if (
      buffer.length < 24 ||
      buffer[12] !== 0x49 || // I
      buffer[13] !== 0x48 || // H
      buffer[14] !== 0x44 || // D
      buffer[15] !== 0x52 //   R
    ) {
      return null;
    }
    return {
      width: (buffer[16] << 24) | (buffer[17] << 16) | (buffer[18] << 8) | buffer[19],
      height: (buffer[20] << 24) | (buffer[21] << 16) | (buffer[22] << 8) | buffer[23],
    };
  }

  // JPEG: scan markers. Starts at FF D8, then segments of
  // [FF marker][length hi][length lo][payload...].
  let offset = 2;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) return null; // out of segment structure
    const marker = buffer[offset + 1];
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd9)) {
      // SOI / RSTn / EOI — no length field.
      offset += 2;
      continue;
    }
    const segLen = (buffer[offset + 2] << 8) | buffer[offset + 3];
    if (segLen < 2) return null;
    if (SOF_MARKERS.has(marker)) {
      // Segment payload: length(2) precision(1) height(2) width(2) …
      if (offset + 9 > buffer.length) return null;
      return {
        height: (buffer[offset + 5] << 8) | buffer[offset + 6],
        width: (buffer[offset + 7] << 8) | buffer[offset + 8],
      };
    }
    offset += 2 + segLen;
  }
  return null;
}

/**
 * Content gate — magic bytes + dimensions + decompression-bomb guard.
 * Runs server-side after the bytes are in hand, before any AI call.
 */
export function validateImageBuffer(buffer: Uint8Array): UploadValidation {
  if (buffer.length < MIN_IMAGE_BYTES) {
    return { ok: false, message: "The file is too small to be a valid image." };
  }
  const kind = imageKindFromBytes(buffer);
  if (!kind) {
    return {
      ok: false,
      message: "Corrupted or unsupported image — the file contents are not a JPEG or PNG.",
    };
  }
  const dims = imageDimensionsFromBytes(buffer, kind);
  if (!dims) {
    return { ok: false, message: "Corrupted or truncated image — the header could not be read." };
  }
  if (dims.width <= 0 || dims.height <= 0) {
    return { ok: false, message: "Corrupted image — invalid dimensions." };
  }
  if (dims.width > MAX_IMAGE_DIMENSION || dims.height > MAX_IMAGE_DIMENSION) {
    return {
      ok: false,
      message: `Image dimensions too large (${dims.width}×${dims.height}) — the maximum side is ${MAX_IMAGE_DIMENSION}px.`,
    };
  }
  return { ok: true, kind, width: dims.width, height: dims.height };
}
