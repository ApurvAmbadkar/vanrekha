/**
 * Demo intake file list — a deterministic, realistic SD-card dump that
 * exercises every field-reality signal the intake-hygiene module scans
 * for. The real `scanIntake` runs over these files; nothing here fakes a
 * report, it fakes the FILES a messy field deployment produces:
 *
 *   naming       a folder with files that break the capture convention
 *   clock_reset  a camera whose card jumps back to 1970 epoch (dead SD
 *                battery) plus a backwards timestamp and a duplicate pair
 *   clock_drift  a camera with a 9-day gap mid-sequence
 *   sd_mixup     a card containing files from two different cameras
 *
 * Generation is deterministic (fixed cadence, no randomness) so the
 * report is stable across runs.
 */
import type { IntakeFile } from "@/lib/pipeline/real/intake-hygiene";

/** Survey window start — timestamps before this read as a clock reset. */
export const SURVEY_START_MS = Date.UTC(2026, 6, 19); // 2026-07-19T00:00:00Z

const MINUTES_5 = 5 * 60 * 1000;

function pad(n: number, width = 3): string {
  return String(n).padStart(width, "0");
}

function iso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** File following the capture convention `<CAMERA>_<ISO>_<SEQ>.JPG`. */
function capture(dir: string, camera: string, ms: number, seq: number): IntakeFile {
  const name = `${camera}_${iso(ms)}_${pad(seq)}.JPG`;
  return { path: `${dir}/${name}`, dir, name };
}

/** File deliberately NOT following the convention. */
function stray(dir: string, name: string): IntakeFile {
  return { path: `${dir}/${name}`, dir, name };
}

/**
 * A contiguous burst from one camera at a fixed cadence.
 * Returns the list plus the sequence counter to continue from.
 */
function burst(
  dir: string,
  camera: string,
  fromMs: number,
  toMs: number,
  stepMs: number,
  startSeq: number,
): { files: IntakeFile[]; seq: number } {
  const files: IntakeFile[] = [];
  let seq = startSeq;
  for (let t = fromMs; t <= toMs; t += stepMs) {
    files.push(capture(dir, camera, t, seq));
    seq += 1;
  }
  return { files, seq };
}

export function buildDemoIntakeFiles(): IntakeFile[] {
  const files: IntakeFile[] = [];

  /* ---- SD-CARD-01: clean PCH-001 card + 2 naming violations ---- */
  const card1 = burst(
    "SD-CARD-01",
    "PCH-001",
    Date.UTC(2026, 7, 12), // 2026-08-12
    Date.UTC(2026, 7, 16, 23, 59),
    MINUTES_5,
    1,
  );
  files.push(...card1.files);
  files.push(stray("SD-CARD-01", "IMG_1234.JPG"));
  files.push(stray("SD-CARD-01", "DSC_0241.JPG"));

  /* ---- SD-CARD-02: PCH-002 with a clock reset to epoch + a backwards
     timestamp (dead battery: the clock restarts from 1970). ---- */
  const card2 = burst(
    "SD-CARD-02",
    "PCH-002",
    Date.UTC(2026, 7, 13),
    Date.UTC(2026, 7, 15, 23, 55),
    MINUTES_5,
    1,
  );
  files.push(...card2.files);
  let seq = card2.seq;
  for (let i = 0; i < 12; i++) {
    files.push(capture("SD-CARD-02", "PCH-002", Date.UTC(1970, 0, 1, 0, 0, i), seq));
    seq += 1;
  }
  // Then an old capture appears AFTER the reset (card swapped mid-run).
  files.push(capture("SD-CARD-02", "PCH-002", Date.UTC(2026, 7, 12, 10, 0), seq));

  /* ---- SD-CARD-03: PCH-004 with a 9-day gap (drift / downtime) and a
     duplicate-timestamp pair (stopped/restarted clock burst). ---- */
  const card3a = burst(
    "SD-CARD-03",
    "PCH-004",
    Date.UTC(2026, 7, 10),
    Date.UTC(2026, 7, 12, 12, 0),
    MINUTES_5,
    1,
  );
  files.push(...card3a.files);
  let seq3 = card3a.seq;
  // 9-day gap — beyond the 7-day default drift threshold.
  const afterGap = burst(
    "SD-CARD-03",
    "PCH-004",
    Date.UTC(2026, 7, 21, 6, 0),
    Date.UTC(2026, 7, 23, 0, 0),
    MINUTES_5,
    seq3,
  );
  files.push(...afterGap.files);
  seq3 = afterGap.seq;
  // Duplicate timestamp pair AFTER the sequence — identical capture time
  // twice (a stopped/restarted clock burst, not a card-sequence reset).
  const dupMs = Date.UTC(2026, 7, 23, 6, 0);
  files.push(capture("SD-CARD-03", "PCH-004", dupMs, seq3));
  files.push(capture("SD-CARD-03", "PCH-004", dupMs, seq3 + 1));

  /* ---- MIXED-CARD-04: cards from TWO cameras dumped into one folder
     (SD-card mixup at the field office). ---- */
  const mixA = burst(
    "MIXED-CARD-04",
    "PCH-003",
    Date.UTC(2026, 7, 14),
    Date.UTC(2026, 7, 16, 23, 55),
    MINUTES_5,
    1,
  );
  const mixB = burst(
    "MIXED-CARD-04",
    "PCH-005",
    Date.UTC(2026, 7, 15),
    Date.UTC(2026, 7, 16, 12, 0),
    MINUTES_5,
    1,
  );
  files.push(...mixA.files, ...mixB.files);

  return files;
}

/** Stable expectation for the demo report (kept next to the fixture). */
export const DEMO_INTAKE_EXPECTED = {
  filesScanned: 4_844,
  naming: 2,
  clockReset: 14, // 12 epoch + 1 backwards + 1 duplicate pair
  // 1 real 9-day gap + 1 honest consequence of the epoch reset (the
  // 56-year jump also reads as drift) — both are genuine signals.
  clockDrift: 2,
  sdMixup: 1,
} as const;
