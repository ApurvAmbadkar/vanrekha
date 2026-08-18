/**
 * Intake hygiene — field-reality screening for raw camera-trap media.
 *
 * Camera clock drift, reset timestamps (SD card batteries die and the
 * clock restarts from epoch), inconsistent folder naming, and mixed-up
 * SD cards are normal field realities. The pipeline must FLAG them, not
 * fail on them and not silently trust them.
 *
 * This module is pure and read-only: it scans a file list and returns an
 * {@link IntakeReport} of flags. It never moves, deletes or rewrites a
 * file — remediation is always a human decision (the CLI prints the
 * report; operators correct clocks / sort cards in the field).
 *
 * Signals:
 *   naming       file name does not follow the capture convention
 *                `<CAMERA-ID>_<ISO-TIMESTAMP>_...` (inconsistent naming)
 *   clock_reset  per camera, a timestamp goes backwards or repeats the
 *                previous one — the classic signature of a camera clock
 *                that restarted (often from 1970/2000 epoch) or a burst
 *                after a card swap
 *   clock_drift  per camera, a gap far beyond the deployment's expected
 *                cadence — possible clock drift or camera downtime
 *                (informational: legitimately quiet periods exist)
 *   sd_mixup     one directory contains files from several cameras —
 *                the signature of cards from different stations being
 *                dumped into the same folder
 *
 * Pure Node + browser-safe (no node imports): the capture-name regex
 * below is shared with the web batch intake so the browser discovers
 * the same issues the CLI does.
 */

export interface IntakeFile {
  /** Full path (reported to the operator). */
  path: string;
  /** The directory this file sits in (SD card / folder identity). */
  dir: string;
  /** File name only. */
  name: string;
}

export interface IntakeOptions {
  /**
   * A per-camera gap (ms) at or above this size is flagged as possible
   * clock drift / camera downtime. Generous by default: quiet periods in
   * the forest are normal, and the drift flag is informational — it asks
   * the operator to verify against field notes, it never blocks.
   */
  maxGapMs?: number;
  /** Flag two files from the same camera with the identical timestamp. */
  flagDuplicateTimestamps?: boolean;
  /**
   * Timestamps before this instant (ms) are flagged as a camera clock
   * reset to epoch (dead SD battery / replaced card clock). Defaults to
   * nothing — pass the deployment's start date when known.
   */
  minTimestampMs?: number;
}

export type IntakeFlagCategory =
  | "naming"
  | "clock_reset"
  | "clock_drift"
  | "sd_mixup";

export interface IntakeFlag {
  category: IntakeFlagCategory;
  /** The file or directory the flag refers to. */
  subject: string;
  /** What an operator should understand / verify. */
  message: string;
  /** The file(s) involved (pairs for reset/drift, all for naming). */
  files: string[];
}

export interface IntakeReport {
  filesScanned: number;
  /** Files whose name matched the capture convention. */
  parsed: number;
  /** Files with no parseable capture name (inconsistent naming). */
  unparsed: number;
  flags: IntakeFlag[];
  counts: Record<IntakeFlagCategory, number>;
}

export const DEFAULT_MAX_GAP_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface ParsedCapture {
  cameraId: string;
  /** ISO timestamp with colons (the file-safe dash form normalized). */
  timestamp: string;
}

/** Regex mirrors the pipeline's provenance convention (identify-catalogue). */
const CAPTURE_NAME_RE =
  /^([A-Za-z0-9_-]+?)_(\d{4}-\d{2}-\d{2}T\d{2}[-:]\d{2}(?:[-:]\d{2})?(?:Z|[+-]\d{2}:\d{2})?)/;

/**
 * Parse `<CAMERA>_<ISO-TIMESTAMP>_...` from a file name. Returns null
 * when the name does not follow the convention (reported as a naming
 * flag — the file is still processed, just not auto-provenanced).
 */
/** Last path segment (works in browser + Node — no node:path import). */
export function baseName(fileName: string): string {
  const slash = fileName.lastIndexOf("/");
  const backslash = fileName.lastIndexOf("\\");
  const i = Math.max(slash, backslash);
  return i >= 0 ? fileName.slice(i + 1) : fileName;
}

export function parseCaptureName(fileName: string): ParsedCapture | null {
  const m = CAPTURE_NAME_RE.exec(baseName(fileName));
  if (!m) return null;
  // Normalize only the TIME part (after T): file-safe dashes → colons.
  const [date, time] = m[2].split("T");
  const timestamp = `${date}T${time.replace(/-/g, ":")}`;
  if (Number.isNaN(new Date(timestamp).getTime())) return null;
  return { cameraId: m[1], timestamp };
}

const HOUR_MS = 60 * 60 * 1000;

/** Human-readable "2d 4h 12m" style duration for flag messages. */
export function formatDuration(ms: number): string {
  const d = Math.floor(ms / (24 * HOUR_MS));
  const h = Math.floor((ms % (24 * HOUR_MS)) / HOUR_MS);
  const m = Math.round((ms % HOUR_MS) / (60 * 1000));
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  if (m > 0 || parts.length === 0) parts.push(`${m}m`);
  return parts.join(" ");
}

interface DatedEntry {
  file: IntakeFile;
  ts: number;
}

/**
 * Scan a file list and flag field-reality issues. Pure and read-only —
 * the caller decides what to do with the flags.
 */
export function scanIntake(
  files: IntakeFile[],
  options: IntakeOptions = {},
): IntakeReport {
  const maxGapMs = options.maxGapMs ?? DEFAULT_MAX_GAP_MS;
  const flagDuplicates = options.flagDuplicateTimestamps ?? true;
  const minTimestampMs = options.minTimestampMs;

  const flags: IntakeFlag[] = [];
  const counts: Record<IntakeFlagCategory, number> = {
    naming: 0,
    clock_reset: 0,
    clock_drift: 0,
    sd_mixup: 0,
  };
  const push = (flag: IntakeFlag) => {
    counts[flag.category]++;
    flags.push(flag);
  };

  let parsed = 0;
  // cameraId → its entries (chronologically unsorted until below).
  const byCamera = new Map<string, DatedEntry[]>();
  // dir → set of camera ids seen inside it.
  const camerasByDir = new Map<string, Set<string>>();

  for (const file of files) {
    const cap = parseCaptureName(file.name);
    if (!cap) {
      push({
        category: "naming",
        subject: file.path,
        message:
          `File name does not follow the capture convention ` +
          `(<CAMERA-ID>_<ISO-TIMESTAMP>_...). It will be processed without ` +
          `camera/timestamp provenance — rename it or record the camera in field notes.`,
        files: [file.path],
      });
      continue;
    }
    parsed++;
    const ts = new Date(cap.timestamp).getTime();
    const list = byCamera.get(cap.cameraId) ?? [];
    list.push({ file, ts });
    byCamera.set(cap.cameraId, list);

    let dirCameras = camerasByDir.get(file.dir);
    if (!dirCameras) {
      dirCameras = new Set();
      camerasByDir.set(file.dir, dirCameras);
    }
    dirCameras.add(cap.cameraId);
  }

  // Clock consistency, per camera, in the ORDER THE FILES WERE PROVIDED
  // (the card's capture sequence). Sorting by timestamp would hide a
  // reset — the whole point is that the sequence is broken.
  for (const [, entries] of byCamera) {
    let last: DatedEntry | null = null;
    for (const cur of entries) {
      if (minTimestampMs !== undefined && cur.ts < minTimestampMs) {
        push({
          category: "clock_reset",
          subject: cur.file.path,
          message:
            `Timestamp (${iso(cur.ts)}) predates the survey window ` +
            `(${iso(minTimestampMs)}) — the camera clock reset to epoch (dead SD ` +
            `battery / replaced card). The capture time is not trustworthy.`,
          files: [cur.file.path],
        });
        continue;
      }
      if (last !== null && cur.ts < last.ts) {
        push({
          category: "clock_reset",
          subject: cur.file.path,
          message:
            `Timestamp (${iso(cur.ts)}) goes BACKWARDS from the previous capture in the ` +
            `card sequence (${iso(last.ts)}) — the camera clock likely reset (dead SD ` +
            `battery / card swap). Verify the capture time before trusting this file's chronology.`,
          files: [last.file.path, cur.file.path],
        });
        last = cur;
        continue;
      }
      if (last !== null && cur.ts === last.ts && flagDuplicates) {
        push({
          category: "clock_reset",
          subject: cur.file.path,
          message:
            `Timestamp (${iso(cur.ts)}) is IDENTICAL to the previous capture from the ` +
            `same camera — a stopped/restarted clock or a burst after a card swap. ` +
            `Verify before treating them as one event.`,
          files: [last.file.path, cur.file.path],
        });
      }
      last = cur;
    }
  }

  // Gap/drift analysis runs on the CHRONOLOGICAL order (independent of
  // the card sequence): how far apart were the captures really?
  for (const [cameraId, entries] of byCamera) {
    const sorted = [...entries].sort((a, b) => a.ts - b.ts || a.file.path.localeCompare(b.file.path));
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      const gap = cur.ts - prev.ts;
      if (gap >= maxGapMs) {
        push({
          category: "clock_drift",
          subject: cur.file.path,
          message:
            `Gap of ${formatDuration(gap)} between two captures from ${cameraId} — far ` +
            `beyond the expected cadence. Possible clock drift or camera downtime; ` +
            `verify against field notes before treating the interval as real absence.`,
          files: [prev.file.path, cur.file.path],
        });
      }
    }
  }

  // SD-card mixups: a folder containing several cameras' files means a
  // card (or a dump) mixed stations together.
  for (const [dir, cameras] of camerasByDir) {
    if (cameras.size >= 2) {
      const ordered = [...cameras].sort();
      push({
        category: "sd_mixup",
        subject: dir,
        message:
          `Directory contains files from ${cameras.size} cameras (${ordered.join(", ")}) — ` +
          `cards from different stations appear to have been mixed. Sights will be ` +
          `attributed by file name; confirm each file's true station before analysis.`,
        files: [...ordered],
      });
    }
  }

  return {
    filesScanned: files.length,
    parsed,
    unparsed: files.length - parsed,
    flags,
    counts,
  };
}

function iso(ts: number): string {
  return new Date(ts).toISOString();
}

/** One-line human-readable report for the CLI / logs. */
export function formatIntakeReport(report: IntakeReport): string {
  const lines: string[] = [];
  lines.push(`Files scanned: ${report.filesScanned} (parsed ${report.parsed} · unparsed ${report.unparsed})`);
  lines.push(
    `Flags: naming ${report.counts.naming} · clock_reset ${report.counts.clock_reset} · ` +
      `clock_drift ${report.counts.clock_drift} · sd_mixup ${report.counts.sd_mixup}`,
  );
  if (report.flags.length === 0) {
    lines.push("Clean — no intake flags. Proceed with analysis.");
    return lines.join("\n");
  }
  for (const flag of report.flags) {
    lines.push("");
    lines.push(`[${flag.category}] ${flag.subject}`);
    lines.push(`    ${flag.message}`);
  }
  return lines.join("\n");
}
