/**
 * Real batch intake discovery — the browser-side twin of the CLI's
 * intake hygiene check.
 *
 * When staff pick a raw camera-trap folder (or a set of images), the
 * client inspects every file BEFORE anything is uploaded or analyzed:
 *
 *   - image count + dataset size
 *   - camera stations discovered (from <CAMERA-ID>_<ISO-TS> file names)
 *   - malformed files (bad extension / MIME, or magic bytes that are not
 *     a real JPEG/PNG — caught before they reach the AI service)
 *   - missing metadata (file names that carry no camera / timestamp)
 *   - duplicate images (identical sha-256 content — the same card
 *     dumped twice, or a copy)
 *   - SD-card mixups (one folder containing files from several cameras)
 *
 * Pure and dependency-free (no node imports): the browser computes the
 * head bytes and content hash, this module does the analysis. The same
 * capture-name convention is shared with the server CLI via
 * parseCaptureName (src/lib/pipeline/real/intake-hygiene.ts).
 */

import { parseCaptureName } from "@/lib/pipeline/real/intake-hygiene";
import { imageKindFromBytes, validateImageFileMeta } from "@/lib/upload/validate";

/** Browser File fields the intake scan needs (kept minimal for tests). */
export interface IntakeSourceFile {
  /** Full relative path (webkitdirectory) or the plain file name. */
  path: string;
  name: string;
  size: number;
  /** MIME type as reported by the browser (may be empty). */
  type: string;
  /** First bytes of the file (client reads slice(0, 16)). */
  head: Uint8Array | null;
  /** sha-256 hex (client computes via crypto.subtle). Null when unreadable. */
  hash: string | null;
}

export interface StationLike {
  id: string;
  name: string;
}

export interface IntakeFileScan {
  path: string;
  name: string;
  size: number;
  /** Resolved camera id from the capture name, or null. */
  cameraId: string | null;
  /** Parsed ISO capture timestamp, or null (missing metadata). */
  timestamp: string | null;
  /** Station when the camera id matched the station list. */
  stationId: string | null;
  /** Human-readable reason this file is malformed, or null when OK. */
  malformed: string | null;
  /** True when the capture name carries no camera/timestamp provenance. */
  missingMetadata: boolean;
  /** sha-256 hex (dedup key). */
  hash: string | null;
}

export interface IntakeDuplicate {
  hash: string;
  /** Full paths of every file sharing these exact bytes. */
  paths: string[];
}

export interface IntakeDiscovery {
  /** Files that pass the extension gate (the runnable dataset). */
  images: number;
  totalBytes: number;
  /** Station ids found in file names (matched against the station list). */
  stationsFound: string[];
  /** Camera ids in file names that are NOT in the station list. */
  unknownCameras: string[];
  malformed: IntakeFileScan[];
  missingMetadata: IntakeFileScan[];
  duplicates: IntakeDuplicate[];
  /** Directory → camera ids seen inside it (cards mixed together). */
  sdMixups: Array<{ dir: string; cameras: string[] }>;
  files: IntakeFileScan[];
}

/** Parent directory of a relative path (browser + Node safe). */
export function parentDir(path: string): string {
  const slash = path.lastIndexOf("/");
  const backslash = path.lastIndexOf("\\");
  const i = Math.max(slash, backslash);
  return i >= 0 ? path.slice(0, i) : "(root)";
}

/**
 * Resolve a file's station: a parsed camera id that matches a known
 * station wins; otherwise the caller-provided fallback (the station the
 * operator says this SD card came from) applies. Files with no parseable
 * camera always use the fallback.
 */
export function stationIdForFile(
  file: Pick<IntakeFileScan, "cameraId" | "stationId">,
  fallbackStationId: string | null,
): string | null {
  return file.stationId ?? fallbackStationId;
}

/**
 * Scan the picked files and produce the intake report. Pure — the
 * caller (BatchPanel) provides head bytes + content hashes.
 */
export function discoverIntake(
  files: IntakeSourceFile[],
  stations: StationLike[],
): IntakeDiscovery {
  const knownIds = new Set(stations.map((s) => s.id));
  const scans: IntakeFileScan[] = [];
  const malformed: IntakeFileScan[] = [];
  const missingMetadata: IntakeFileScan[] = [];
  const cameraIds = new Set<string>();
  const unknownCameras = new Set<string>();
  const stationsFound = new Set<string>();
  const dirCameras = new Map<string, Set<string>>();

  for (const f of files) {
    const scan: IntakeFileScan = {
      path: f.path,
      name: f.name,
      size: f.size,
      cameraId: null,
      timestamp: null,
      stationId: null,
      malformed: null,
      missingMetadata: false,
      hash: f.hash,
    };

    // Metadata gate (extension + MIME + size) — the same gate the server
    // re-applies before any AI call.
    const metaError = validateImageFileMeta({ name: f.name, type: f.type, size: f.size });
    if (metaError) {
      scan.malformed = metaError;
      malformed.push(scan);
      scans.push(scan);
      continue;
    }

    // Content gate (magic bytes) — a .jpg that is not a JPEG is caught
    // here, before upload, instead of failing mid-run.
    if (!f.head || imageKindFromBytes(f.head) === null) {
      scan.malformed =
        !f.head
          ? "File could not be read for inspection."
          : "Corrupted or unsupported image — the file contents are not a JPEG or PNG.";
      malformed.push(scan);
      scans.push(scan);
      continue;
    }

    // Capture-name provenance (camera + timestamp).
    const cap = parseCaptureName(f.name);
    if (cap) {
      scan.cameraId = cap.cameraId;
      scan.timestamp = cap.timestamp;
      cameraIds.add(cap.cameraId);
      if (knownIds.has(cap.cameraId)) {
        scan.stationId = cap.cameraId;
        stationsFound.add(cap.cameraId);
      } else {
        unknownCameras.add(cap.cameraId);
      }
      const dir = parentDir(f.path);
      const set = dirCameras.get(dir) ?? new Set<string>();
      set.add(cap.cameraId);
      dirCameras.set(dir, set);
    } else {
      scan.missingMetadata = true;
      missingMetadata.push(scan);
    }

    scans.push(scan);
  }

  // Duplicate content: identical sha-256 → same bytes dumped twice.
  const byHash = new Map<string, string[]>();
  for (const s of scans) {
    if (!s.hash) continue;
    const list = byHash.get(s.hash) ?? [];
    list.push(s.path);
    byHash.set(s.hash, list);
  }
  const duplicates: IntakeDuplicate[] = [...byHash.entries()]
    .filter(([, paths]) => paths.length > 1)
    .map(([hash, paths]) => ({ hash, paths }));

  const sdMixups: Array<{ dir: string; cameras: string[] }> = [];
  for (const [dir, cameras] of dirCameras) {
    if (cameras.size >= 2) {
      sdMixups.push({ dir, cameras: [...cameras].sort() });
    }
  }

  return {
    images: scans.filter((s) => !s.malformed).length,
    totalBytes: files.reduce((sum, f) => sum + f.size, 0),
    stationsFound: [...stationsFound].sort(),
    unknownCameras: [...unknownCameras].sort(),
    malformed,
    missingMetadata,
    duplicates,
    sdMixups,
    files: scans,
  };
}

/* ------------------------------------------------------------------ */
/* Browser helpers — compute the head bytes + sha-256 a file needs    */
/* ------------------------------------------------------------------ */

const HEAD_BYTES = 16;

/** Read the magic-byte prefix of a browser File. */
export async function readFileHead(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
}

/** sha-256 hex of a File's bytes (Web Crypto — works offline). */
export async function sha256OfFile(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Full scan entry the client feeds discoverIntake. */
export async function scanSourceFile(file: File): Promise<IntakeSourceFile> {
  const head = await readFileHead(file);
  let hash: string | null = null;
  try {
    hash = await sha256OfFile(file);
  } catch {
    hash = null; // unreadable → excluded from duplicate grouping
  }
  return {
    path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    name: file.name,
    size: file.size,
    type: file.type,
    head,
    hash,
  };
}
