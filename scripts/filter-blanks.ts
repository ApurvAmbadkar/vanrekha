/**
 * filter-blanks.ts — blank-frame filtering for raw camera-trap image
 * directories (pipeline Stage 1–2, CLI front-end).
 *
 * Camera-trap deployments generate huge numbers of blank frames
 * (wind-triggered grass, missed triggers, lens caps, uniform sky). This
 * tool ingests a raw image directory, classifies every frame as blank or
 * subject (pixel statistics, optionally backed by the 151-species animal
 * classifier), and — only above a confidence threshold — removes blanks
 * from the working dataset.
 *
 * SAFETY MODEL (deletion is reversible by design):
 *   - Nothing is ever deleted irreversibly by this tool on its own. Blank
 *     frames are MOVED to a quarantine directory and recorded in a
 *     manifest (original path + sha256 + confidence). `--restore` moves
 *     them back, verifying hashes first.
 *   - Permanent deletion is a separate, explicit step (`--purge`) that
 *     requires confirmation (or --yes).
 *   - Only frames with blankConfidence >= the threshold are moved. The
 *     ambiguous band in between is REPORTED, never moved — a
 *     misclassified frame is irreplaceable field data.
 *
 * Usage:
 *   npm run filter:blanks -- <dir>                 # scan + report (dry-run, default)
 *   npm run filter:blanks -- <dir> --apply         # move blank frames to quarantine
 *   npm run filter:blanks -- <dir> --restore       # move quarantined frames back
 *   npm run filter:blanks -- <dir> --purge --yes   # permanently delete quarantined frames
 *
 * Options:
 *   --quarantine <dir>  quarantine directory (default: <dir>/.quarantine)
 *   --confidence <n>    blank-confidence auto-quarantine threshold (default 0.9)
 *   --classifier        tier-2 animal classifier on ambiguous frames
 *                       (downloads the ViT model on first use)
 *   --manifest <file>   manifest path (default: <quarantine>/manifest.json)
 *   --yes               skip the confirmation prompt for --purge
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rmdir,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { RealAnimalDetector } from "@/lib/pipeline/real/animal-detector";
import {
  analyzeImageFile,
  DEFAULT_BLANK_THRESHOLDS,
  readBlankThresholds,
  summarizeFilterRun,
  type BlankClassifierFn,
  type FilterRunDecision,
} from "@/lib/pipeline/real/blank-filter";

const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tif", ".tiff"]);

interface ManifestEntry {
  originalPath: string;
  relativePath: string;
  bytes: number;
  sha256: string;
  blankConfidence: number;
  band: string;
  tier: string;
  movedAt: string;
}

interface Manifest {
  version: 1;
  quarantineDir: string;
  createdAt: string;
  entries: ManifestEntry[];
}

type Mode = "dry-run" | "apply" | "restore" | "purge";

interface CliOptions {
  root: string;
  mode: Mode;
  quarantineDir: string;
  manifestPath: string;
  confidence: number | undefined;
  classifier: boolean;
  yes: boolean;
}

/* ------------------------------------------------------------------ */
/* Arg parsing                                                         */
/* ------------------------------------------------------------------ */

function usage(): string {
  return `Usage:
  npm run filter:blanks -- <dir>                 scan + report (dry-run, default)
  npm run filter:blanks -- <dir> --apply         move blank frames to quarantine
  npm run filter:blanks -- <dir> --restore       move quarantined frames back
  npm run filter:blanks -- <dir> --purge --yes   permanently delete quarantined frames

Options:
  --quarantine <dir>  quarantine directory (default: <dir>/.quarantine)
  --confidence <n>    blank-confidence auto-quarantine threshold (default 0.9)
  --classifier        tier-2 animal classifier on ambiguous frames
  --manifest <file>   manifest path (default: <quarantine>/manifest.json)
  --yes               skip the confirmation prompt for --purge`;
}

function parseArgs(argv: string[]): CliOptions {
  const positional: string[] = [];
  const flags = new Map<string, string>();
  const booleans = new Set<string>();
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === "--apply" || arg === "--restore" || arg === "--purge" || arg === "--dry-run") {
      booleans.add(arg.slice(2));
    } else if (arg === "--classifier" || arg === "--yes") {
      booleans.add(arg.slice(2));
    } else if (arg.startsWith("--")) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        console.error(`Missing value for ${arg}\n\n${usage()}`);
        process.exit(1);
      }
      flags.set(arg.slice(2), value);
      i++;
    } else {
      positional.push(arg);
    }
    i++;
  }

  const root = positional[0];
  if (!root) {
    console.error(usage());
    process.exit(1);
  }

  const modeFlags: Mode[] = ["apply", "restore", "purge", "dry-run"].filter((m) =>
    booleans.has(m),
  ) as Mode[];
  const mode: Mode =
    modeFlags.length > 1
      ? (() => {
          console.error("Pick one mode: --apply, --restore, --purge, or --dry-run (default).");
          process.exit(1);
        })()
      : (modeFlags[0] ?? "dry-run");

  const quarantineDir = resolve(flags.get("quarantine") ?? join(resolve(root), ".quarantine"));
  const confidence =
    flags.get("confidence") !== undefined ? Number(flags.get("confidence")) : undefined;

  return {
    root: resolve(root),
    mode,
    quarantineDir,
    manifestPath: resolve(flags.get("manifest") ?? join(quarantineDir, "manifest.json")),
    confidence: confidence !== undefined && Number.isFinite(confidence) ? confidence : undefined,
    classifier: booleans.has("classifier"),
    yes: booleans.has("yes"),
  };
}

/* ------------------------------------------------------------------ */
/* Filesystem helpers                                                  */
/* ------------------------------------------------------------------ */

/** Recursively list image files under root, skipping the quarantine dir. */
async function walkImages(root: string, quarantineDir: string): Promise<string[]> {
  const found: string[] = [];
  const queue = [root];
  const quarantinePrefix = quarantineDir.endsWith(sep) ? quarantineDir : quarantineDir + sep;
  while (queue.length > 0) {
    const dir = queue.pop()!;
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (full === quarantineDir || full.startsWith(quarantinePrefix)) continue;
        // Skip symlinked dirs to avoid cycles.
        if (!entry.isSymbolicLink()) queue.push(full);
      } else if (entry.isFile() && IMAGE_EXTENSIONS.has(entry.name.toLowerCase().slice(entry.name.lastIndexOf(".")))) {
        found.push(full);
      }
    }
  }
  return found.sort();
}

async function sha256OfFile(path: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(path);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolvePromise(hash.digest("hex")));
    stream.on("error", reject);
  });
}

/** Move a file, falling back to copy+unlink when the volumes differ. */
async function moveFile(src: string, dest: string): Promise<void> {
  await mkdir(dirname(dest), { recursive: true });
  try {
    await rename(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
    await copyFile(src, dest);
    await unlink(src);
  }
}

/** Remove now-empty directories under quarantine (best effort). */
async function pruneEmptyDirs(dir: string, quarantineDir: string): Promise<void> {
  if (dir === quarantineDir) return;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  if (entries.length === 0) {
    await rmdir(dir).catch(() => undefined);
    await pruneEmptyDirs(dirname(dir), quarantineDir);
  }
}

/* ------------------------------------------------------------------ */
/* Manifest                                                            */
/* ------------------------------------------------------------------ */

async function loadManifest(manifestPath: string): Promise<Manifest | null> {
  try {
    const raw = await readFile(manifestPath, "utf8");
    const parsed = JSON.parse(raw) as Manifest;
    if (!Array.isArray(parsed.entries)) throw new Error("malformed manifest");
    return parsed;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Reporting                                                           */
/* ------------------------------------------------------------------ */

function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  if (bytes >= 1e3) return `${(bytes / 1e3).toFixed(0)} KB`;
  return `${bytes} B`;
}

function formatDuration(ms: number): string {
  if (ms >= 3_600_000) return `${(ms / 3_600_000).toFixed(1)} h`;
  if (ms >= 60_000) return `${(ms / 60_000).toFixed(1)} min`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function reportSummary(decisions: FilterRunDecision[], label: string): void {
  const s = summarizeFilterRun(decisions);
  const pct = s.scanned > 0 ? ((s.quarantined / s.scanned) * 100).toFixed(1) : "0.0";
  console.log(`\n${label}`);
  console.log(`  scanned:        ${s.scanned} image(s)`);
  console.log(`  kept (subject): ${s.subject}`);
  console.log(`  review band:    ${s.review} (ambiguous — reported, never auto-moved)`);
  console.log(`  quarantined:    ${s.quarantined} (${pct}% of the dataset)`);
  console.log(`  decode errors:  ${s.errors} (kept + reported)`);
  console.log(`  space removed:  ${formatBytes(s.bytesQuarantined)}`);
  console.log(`  est. time saved: ${formatDuration(s.timeSavedMs)} of downstream inference`);
}

/* ------------------------------------------------------------------ */
/* Modes                                                               */
/* ------------------------------------------------------------------ */

async function analyzeDirectory(opts: CliOptions): Promise<FilterRunDecision[]> {
  const thresholds = { ...readBlankThresholds(), ...(opts.confidence !== undefined ? { quarantine: opts.confidence } : {}) };
  const log = (m: string) => console.log(`  [blank-filter] ${m}`);
  let classifier: BlankClassifierFn | undefined;
  if (opts.classifier) {
    console.log("Loading the tier-2 animal classifier (first run downloads the ViT model)…");
    const detector = new RealAnimalDetector({ log });
    classifier = async (input) => (await detector.analyze(input)).top;
  }

  const files = await walkImages(opts.root, opts.quarantineDir);
  console.log(`Scanning ${opts.root} — ${files.length} image(s)`);

  const decisions: FilterRunDecision[] = [];
  for (const file of files) {
    try {
      const info = await stat(file);
      const { decision } = await analyzeImageFile(file, {
        classifier,
        thresholds,
        log,
      });
      decisions.push({
        file,
        relativePath: relative(opts.root, file),
        bytes: info.size,
        blank: decision.blank,
        blankConfidence: decision.blankConfidence,
        band: decision.band,
        tier: decision.tier,
      });
      if (decision.band === "quarantine") {
        console.log(`  QUARANTINE  ${relative(opts.root, file)}  (${(decision.blankConfidence * 100).toFixed(1)}%)`);
      }
    } catch (err) {
      decisions.push({
        file,
        relativePath: relative(opts.root, file),
        bytes: 0,
        blank: false,
        blankConfidence: 0,
        band: "subject",
        tier: "stats",
        error: (err as Error).message,
      });
    }
  }
  return decisions;
}

async function runDryRun(opts: CliOptions): Promise<void> {
  const decisions = await analyzeDirectory(opts);
  const s = summarizeFilterRun(decisions);
  reportSummary(decisions, "DRY RUN — nothing was moved");
  if (s.quarantined > 0) {
    console.log(`\nRe-run with --apply to move ${s.quarantined} blank frame(s) to quarantine.`);
  }
  if (s.review > 0) {
    console.log(`${s.review} frame(s) sit in the ambiguous review band — inspect them before deciding.`);
  }
}

async function runApply(opts: CliOptions): Promise<void> {
  const decisions = await analyzeDirectory(opts);
  const toMove = decisions.filter((d) => !d.error && d.band === "quarantine");
  if (toMove.length === 0) {
    reportSummary(decisions, "APPLY — nothing reached the quarantine threshold");
    return;
  }

  const manifest: Manifest = {
    version: 1,
    quarantineDir: opts.quarantineDir,
    createdAt: new Date().toISOString(),
    entries: [],
  };
  for (const d of toMove) {
    const dest = join(opts.quarantineDir, d.relativePath);
    await moveFile(d.file, dest);
    manifest.entries.push({
      originalPath: d.file,
      relativePath: d.relativePath,
      bytes: d.bytes,
      sha256: await sha256OfFile(dest),
      blankConfidence: d.blankConfidence,
      band: d.band,
      tier: d.tier,
      movedAt: new Date().toISOString(),
    });
    console.log(`  moved ${d.relativePath} → .quarantine (${(d.blankConfidence * 100).toFixed(1)}%)`);
  }
  await mkdir(opts.quarantineDir, { recursive: true });
  await writeFile(opts.manifestPath, JSON.stringify(manifest, null, 2), "utf8");
  console.log(`Manifest: ${opts.manifestPath}`);

  // Report with the moved frames as removed from the dataset.
  reportSummary(decisions, "APPLY COMPLETE");
  console.log(`\nRestore anytime: npm run filter:blanks -- ${opts.root} --restore`);
}

async function runRestore(opts: CliOptions): Promise<void> {
  const manifest = await loadManifest(opts.manifestPath);
  if (!manifest) {
    console.error(`No manifest at ${opts.manifestPath} — nothing to restore.`);
    process.exit(1);
  }
  let restored = 0;
  let skipped = 0;
  const remaining: ManifestEntry[] = [];
  for (const entry of manifest.entries) {
    const quarantined = join(opts.quarantineDir, entry.relativePath);
    const currentHash = await sha256OfFile(quarantined).catch(() => null);
    if (currentHash !== entry.sha256) {
      console.warn(`  SKIP ${entry.relativePath} — hash mismatch (tampered/corrupt?), left in quarantine`);
      remaining.push(entry);
      skipped++;
      continue;
    }
    try {
      const existing = await stat(entry.originalPath).catch(() => null);
      if (existing) {
        console.warn(`  SKIP ${entry.relativePath} — original already exists at ${entry.originalPath}`);
        remaining.push(entry);
        skipped++;
        continue;
      }
      await moveFile(quarantined, entry.originalPath);
      console.log(`  restored ${entry.relativePath}`);
      restored++;
    } catch (err) {
      console.warn(`  FAILED ${entry.relativePath}: ${(err as Error).message}`);
      remaining.push(entry);
      skipped++;
    }
  }
  await pruneEmptyDirs(opts.quarantineDir, opts.quarantineDir);
  if (remaining.length === 0) {
    await unlink(opts.manifestPath).catch(() => undefined);
    console.log(`\nRestored ${restored} frame(s). Manifest removed.`);
  } else {
    manifest.entries = remaining;
    await writeFile(opts.manifestPath, JSON.stringify(manifest, null, 2), "utf8");
    console.log(`\nRestored ${restored}, skipped ${skipped}. Manifest updated (${remaining.length} entry(ies) left).`);
  }
}

async function confirmOrAbort(opts: CliOptions, message: string): Promise<void> {
  if (opts.yes) return;
  if (!process.stdin.isTTY) {
    console.error(`${message}\nPass --yes to confirm non-interactively.`);
    process.exit(1);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`${message} Type "purge" to confirm: `)).trim();
  rl.close();
  if (answer !== "purge") {
    console.error("Aborted — nothing was deleted.");
    process.exit(1);
  }
}

async function runPurge(opts: CliOptions): Promise<void> {
  const manifest = await loadManifest(opts.manifestPath);
  if (!manifest) {
    console.error(`No manifest at ${opts.manifestPath} — nothing to purge.`);
    process.exit(1);
  }
  let bytes = 0;
  for (const entry of manifest.entries) bytes += entry.bytes;
  await confirmOrAbort(
    opts,
    `Permanently delete ${manifest.entries.length} quarantined frame(s) (${formatBytes(bytes)})? This is IRREVERSIBLE.`,
  );
  let deleted = 0;
  for (const entry of manifest.entries) {
    const quarantined = join(opts.quarantineDir, entry.relativePath);
    try {
      await unlink(quarantined);
      console.log(`  deleted ${entry.relativePath}`);
      deleted++;
    } catch (err) {
      console.warn(`  FAILED ${entry.relativePath}: ${(err as Error).message}`);
    }
  }
  await pruneEmptyDirs(opts.quarantineDir, opts.quarantineDir);
  await unlink(opts.manifestPath).catch(() => undefined);
  console.log(`\nPURGE COMPLETE — ${deleted} frame(s) permanently deleted (${formatBytes(bytes)} freed). Manifest removed.`);
}

/* ------------------------------------------------------------------ */
/* Entry                                                               */
/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));

  const rootStat = await stat(opts.root).catch(() => null);
  if (!rootStat || !rootStat.isDirectory()) {
    console.error(`Not a directory: ${opts.root}`);
    process.exit(1);
  }
  if (opts.confidence !== undefined) {
    console.log(`Confidence threshold: ${opts.confidence} (default ${DEFAULT_BLANK_THRESHOLDS.quarantine})`);
  }

  switch (opts.mode) {
    case "dry-run":
      await runDryRun(opts);
      break;
    case "apply":
      await runApply(opts);
      break;
    case "restore":
      await runRestore(opts);
      break;
    case "purge":
      await runPurge(opts);
      break;
  }
}

main().catch((err) => {
  console.error("filter-blanks failed:", err?.message ?? err);
  process.exit(1);
});
