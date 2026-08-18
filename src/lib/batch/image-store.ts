/**
 * Real-image persistence — the bytes, not just the filename.
 *
 * Real uploads are written to `data/images/<IMAGE-ID>.<ext>` after the
 * pipeline succeeds (never before: an image whose processing failed is
 * not marked stored). The observation and processed-image record keep
 * the storage path, so the review screen can reopen the ORIGINAL frame
 * long after the run finished. Files are addressed by the content-hash
 * image id, so identical bytes collapse to one file.
 *
 * Same-origin serving happens through /stored/<file> (strictly
 * allowlisted by the file-name pattern — no arbitrary path access).
 * Everything is local disk: offline by design.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { imageIdFromHash } from "./dedup";

/**
 * Root the images live under (relative to process.cwd()). Read at call
 * time so deployments/tests can point it elsewhere via DATA_IMAGES.
 */
export function imagesRoot(): string {
  return process.env.DATA_IMAGES ?? "data/images";
}

/** Browser URL for a stored image (same-origin, works offline). */
export function storedImageUrl(hash: string): string {
  return `/stored/${fileNameForHash(hash)}`;
}

/** Storage file name for a content hash: IMG-<12-hex>.<ext>. */
export function fileNameForHash(hash: string, ext = ".jpg"): string {
  return `${imageIdFromHash(hash)}${ext}`;
}

/**
 * Persist image bytes under the images root. Returns the relative
 * storage path (e.g. "IMG-ABC….jpg"), or null when the write failed.
 * The extension is derived from the original file name (jpg/png/webp);
 * anything else falls back to .jpg — the bytes are what matter.
 */
export async function saveImageBytes(
  hash: string,
  bytes: Uint8Array,
  originalName: string,
): Promise<string | null> {
  const ext = /\.(jpe?g|png|webp)$/i.exec(originalName)?.[1]?.toLowerCase() ?? "jpg";
  const name = fileNameForHash(hash, ext === "jpeg" ? ".jpg" : "." + ext);
  try {
    const root = resolve(process.cwd(), imagesRoot());
    await mkdir(root, { recursive: true });
    await writeFile(join(root, name), bytes);
    return name;
  } catch {
    return null; // read-only filesystem / disk full — never fatal to the run
  }
}

/** True when a relative storage path is a safe image id (no traversal). */
export function isSafeStoredFileName(name: string): boolean {
  if (!/^IMG-[0-9A-F]{12}\.(jpg|png|webp)$/i.test(name)) return false;
  if (name.includes(sep) || name.includes("..")) return false;
  return true;
}

/** Read the bytes of a stored image by its relative path. */
export async function loadImageBytes(name: string): Promise<Buffer | null> {
  if (!isSafeStoredFileName(name)) return null;
  try {
    return await readFile(join(resolve(process.cwd(), imagesRoot()), name));
  } catch {
    return null;
  }
}
