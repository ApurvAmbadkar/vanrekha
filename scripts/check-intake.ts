/**
 * check-intake.ts — field-reality screening for raw camera-trap media.
 *
 * Walks a directory of images and FLAGS (never deletes, never moves):
 *   - inconsistent file naming (no <CAMERA>_<ISO-TS> provenance)
 *   - camera clock resets (backward / duplicate / pre-survey timestamps)
 *   - possible clock drift (gaps far beyond the expected cadence)
 *   - mixed-up SD cards (one folder, several cameras' files)
 *
 * The report is advisory — an operator verifies and fixes in the field.
 * A file with flags is still processed; its provenance is simply not
 * trusted until verified.
 *
 * Usage:
 *   npm run intake:check -- <dir>                # print the report
 *   npm run intake:check -- <dir> --min-date 2026-01-01   # epoch-reset check
 *   npm run intake:check -- <dir> --fail-on-flags         # exit 1 when flagged
 */
import { readdir } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import {
  DEFAULT_MAX_GAP_MS,
  formatIntakeReport,
  scanIntake,
  type IntakeFile,
} from "@/lib/pipeline/real/intake-hygiene";

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp"]);

interface Options {
  dir: string;
  minDateMs: number | undefined;
  failOnFlags: boolean;
}

function usage(): string {
  return `Usage:
  npm run intake:check -- <dir> [--min-date YYYY-MM-DD] [--fail-on-flags]`;
}

function parseArgs(argv: string[]): Options {
  const positional: string[] = [];
  let minDateMs: number | undefined;
  let failOnFlags = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--min-date") {
      const v = argv[++i];
      const t = v ? Date.parse(`${v}T00:00:00Z`) : NaN;
      if (v === undefined || Number.isNaN(t)) {
        console.error(`--min-date needs YYYY-MM-DD (e.g. --min-date 2026-01-01)`);
        process.exit(1);
      }
      minDateMs = t;
    } else if (a === "--fail-on-flags") failOnFlags = true;
    else if (a.startsWith("--")) {
      console.error(`Unknown option ${a}\n\n${usage()}`);
      process.exit(1);
    } else positional.push(a);
  }
  const dir = positional[0];
  if (!dir) {
    console.error(usage());
    process.exit(1);
  }
  return { dir: resolve(dir), minDateMs, failOnFlags };
}

/**
 * Walk images, listing each directory's files by name so the scan sees a
 * stable, deterministic card order (the module's backward-clock check
 * reads the sequence as given).
 */
async function walkIntakeFiles(dir: string): Promise<IntakeFile[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const files: IntakeFile[] = [];
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      files.push(...(await walkIntakeFiles(full)));
    } else if (e.isFile() && IMAGE_EXT.has(extname(e.name).toLowerCase())) {
      files.push({ path: full, dir, name: e.name });
    }
  }
  return files;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const files = await walkIntakeFiles(opts.dir).catch((err) => {
    console.error(`Cannot read ${opts.dir}: ${(err as Error).message}`);
    process.exit(1);
  });

  if (files.length === 0) {
    console.log(`No images found under ${opts.dir}`);
    return;
  }

  const report = scanIntake(files, {
    maxGapMs: DEFAULT_MAX_GAP_MS,
    minTimestampMs: opts.minDateMs,
  });

  console.log(`Intake hygiene: ${opts.dir}`);
  console.log(formatIntakeReport(report));
  if (opts.minDateMs !== undefined) {
    console.log(`(epoch-reset check against survey start ${new Date(opts.minDateMs).toISOString().slice(0, 10)})`);
  }
  if (opts.failOnFlags && report.flags.length > 0) {
    console.error(`\n${report.flags.length} flag(s) found — exiting 1 (--fail-on-flags).`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
