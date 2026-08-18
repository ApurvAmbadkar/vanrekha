/**
 * identify-catalogue.ts — batch individual identification for the
 * growing tiger catalogue.
 *
 * Ingests a directory of tiger images (crops or full captures), runs the
 * real identification pipeline on each (DINOv2 embedding → cosine match
 * against the gallery → stripe-pattern gate), and GROWS the catalogue:
 *
 *   confident match  → identity applied automatically AND the tiger's
 *                      reference embedding is strengthened with this
 *                      view (mean-pooled) — the catalogue grows with
 *                      every reliable sighting.
 *   new individual   → auto-enrolled with the next free ID (T-00N),
 *                      only when the crop carries a clear stripe
 *                      pattern (the stripe gate).
 *   ambiguous        → surfaced in the review list, NEVER guessed.
 *
 * The grown catalogue is persisted to a JSON file (default) or the
 * Supabase `tigers` table (--supabase), and the report links each
 * individual to every image, station, timestamp and GPS fix it was seen
 * in.
 *
 * Usage:
 *   npm run identify:catalogue -- <dir>                       # grow + persist
 *   npm run identify:catalogue -- <dir> --dry-run             # preview only
 *   npm run identify:catalogue -- <dir> --supabase            # persist to Supabase
 *   npm run identify:catalogue -- <dir> --gallery <file>      # custom gallery file
 *   npm run identify:catalogue -- <dir> --stations <json>     # camera → GPS map
 *
 * Provenance convention (optional): name images
 *   <CAMERA-ID>_<ISO-TIMESTAMP>[_anything].jpg
 * e.g. CAM-03_2026-08-16T10-30-00Z_raj-flank.jpg — parsed into the
 * linkage report. Without it, images are reported by file name only.
 */
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { embedImage } from "@/lib/pipeline/real/embedder";
import { applyEnrollment, planEnrollment } from "@/lib/pipeline/real/enrollment";
import {
  FileGalleryStore,
  SupabaseGalleryStore,
  type GalleryStore,
} from "@/lib/pipeline/real/gallery-store";
import { matchEmbedding, readMatchThresholds } from "@/lib/pipeline/real/match";
import {
  stripeSignatureFromFile,
  type StripeSignature,
} from "@/lib/pipeline/real/stripe-signature";
import type { Gallery, GalleryEntry } from "@/lib/pipeline/real/gallery";

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const DEFAULT_GALLERY_FILE = resolve(process.cwd(), "data/gallery.json");

interface Options {
  dir: string;
  galleryFile: string;
  supabase: boolean;
  dryRun: boolean;
  stationsFile: string | null;
}

interface Provenance {
  cameraId: string;
  timestamp: string | null;
}

interface Sighting {
  image: string;
  cameraId: string;
  timestamp: string | null;
  gps: { lat: number; lng: number } | null;
}

interface ImageDecision {
  file: string;
  provenance: Provenance;
  best: string | null;
  similarity: number;
  stripe: StripeSignature | null;
  action: ReturnType<typeof planEnrollment>;
  embedding: number[];
}

function usage(): string {
  return `Usage:
  npm run identify:catalogue -- <dir>                        grow + persist
  npm run identify:catalogue -- <dir> --dry-run              preview only
  npm run identify:catalogue -- <dir> --supabase             persist to Supabase
  npm run identify:catalogue -- <dir> --gallery <file>       custom gallery file
  npm run identify:catalogue -- <dir> --stations <json>      camera → GPS map`;
}

function parseArgs(argv: string[]): Options {
  const positional: string[] = [];
  let galleryFile = DEFAULT_GALLERY_FILE;
  let supabase = false;
  let dryRun = false;
  let stationsFile: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--supabase") supabase = true;
    else if (a === "--dry-run") dryRun = true;
    else if (a === "--gallery") galleryFile = resolve(argv[++i] ?? "");
    else if (a === "--stations") stationsFile = resolve(argv[++i] ?? "");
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
  return { dir: resolve(dir), galleryFile, supabase, dryRun, stationsFile };
}

/** Parse `<CAMERA>_<ISO-TIMESTAMP>_...` from a file name (dashes in time allowed). */
function parseProvenance(fileName: string): Provenance {
  const m = /^([A-Za-z0-9_-]+?)_(\d{4}-\d{2}-\d{2}T\d{2}[-:]\d{2}(?:[-:]\d{2})?(?:Z|[+-]\d{2}:\d{2})?)/.exec(fileName);
  if (!m) return { cameraId: "?", timestamp: null };
  // Normalize only the TIME part (after T): file-safe dashes → colons.
  const [date, time] = m[2].split("T");
  const timestamp = `${date}T${time.replace(/-/g, ":")}`;
  return { cameraId: m[1], timestamp };
}

async function walkImages(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) files.push(...(await walkImages(full)));
    else if (e.isFile() && IMAGE_EXT.has(extname(e.name).toLowerCase())) files.push(full);
  }
  return files.sort();
}

async function buildStore(opts: Options): Promise<GalleryStore> {
  if (opts.supabase) {
    if (existsSync(".env.local")) process.loadEnvFile(".env.local");
    const url = process.env.SUPABASE_URL;
    const key =
      process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_ANON_KEY;
    if (!url || !key) {
      console.error(
        "--supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY " +
          "(or SUPABASE_ANON_KEY) in .env.local — see .env.example.",
      );
      process.exit(1);
    }
    return new SupabaseGalleryStore(
      createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }),
    );
  }
  return new FileGalleryStore(opts.galleryFile);
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const store = await buildStore(opts);
  const gallery: Gallery = await store.load();
  // All known IDs, tracked across the batch so two unknowns never get
  // the same fresh identifier.
  const allIds = new Set(await store.listIds());
  const thresholds = readMatchThresholds();

  const files = await walkImages(opts.dir).catch((err) => {
    console.error(`Cannot read ${opts.dir}: ${(err as Error).message}`);
    process.exit(1);
  });
  if (files.length === 0) {
    console.error(`No images found in ${opts.dir}.`);
    process.exit(1);
  }

  console.log(
    `Catalogue: ${gallery.length} known individual(s) — ${opts.supabase ? "Supabase" : opts.galleryFile}`,
  );
  console.log(
    `Mode: ${opts.dryRun ? "DRY RUN (nothing persisted)" : "grow + persist"} · ` +
      `thresholds match=${thresholds.match} review=${thresholds.review}`,
  );
  console.log(`Scanning ${files.length} image(s) in ${opts.dir}\n`);

  // Load the camera → GPS map (optional).
  let stations: Record<string, { lat: number; lng: number }> = {};
  if (opts.stationsFile) {
    stations = JSON.parse(await readFile(opts.stationsFile, "utf8"));
  }

  const decisions: ImageDecision[] = [];
  for (const file of files) {
    const name = basename(file);
    const provenance = parseProvenance(name);
    let embedding;
    try {
      const started = performance.now();
      embedding = await embedImage(file);
      const elapsed = (performance.now() - started).toFixed(0);
      const stripe = await stripeSignatureFromFile(file).catch(() => null);
      const decision = matchEmbedding(embedding.vector, new Map(gallery.map((e) => [e.tigerId, e.embedding])), thresholds);
      const action = planEnrollment({
        tigerId: decision.tigerId,
        confidence: decision.confidence,
        reviewRequired: decision.reviewRequired,
        stripe,
        knownTigerIds: [...allIds],
      });
      if (action.type === "enroll") allIds.add(action.newTigerId);
      decisions.push({ file, provenance, best: decision.tigerId, similarity: decision.confidence, stripe, action, embedding: embedding.vector });

      const pct = (decision.confidence * 100).toFixed(1);
      const stripeNote = stripe ? (stripe.present ? `stripe ${(stripe.score * 100).toFixed(0)}%` : "stripe weak") : "stripe n/a";
      switch (action.type) {
        case "update":
          console.log(`  MATCH     ${name} → ${action.tigerId} (${pct}%) [${stripeNote}] ${elapsed}ms`);
          break;
        case "enroll":
          console.log(`  NEW       ${name} → enrolled ${action.newTigerId} (${pct}%) [${stripeNote}] ${elapsed}ms`);
          break;
        case "defer":
          console.log(`  REVIEW    ${name} → ${decision.tigerId ?? "unidentified"} (${pct}%) [${stripeNote}] ${elapsed}ms`);
          break;
      }
    } catch (err) {
      console.warn(`  ERROR     ${name}: ${(err as Error).message}`);
    }
  }

  // Grow the catalogue (skip in dry-run).
  const grown: GalleryEntry[] = [];
  if (!opts.dryRun) {
    for (const d of decisions) {
      if (d.action.type === "defer") continue;
      const { gallery: next, entry } = applyEnrollment(gallery, {
        action: d.action,
        embedding: d.embedding,
        source: d.file,
      });
      gallery.length = 0;
      gallery.push(...next);
      if (entry) grown.push(entry);
    }
    if (grown.length > 0) {
      await store.save(gallery);
      console.log(`\nPersisted ${grown.length} catalogue change(s) → ${opts.supabase ? "Supabase tigers" : opts.galleryFile}`);
    }
  }

  // Linkage report: each individual → every image / station / timestamp / GPS.
  console.log("\nLINKAGE — who was seen where:");
  const sightings = new Map<string, Sighting[]>();
  const unidentified: Sighting[] = [];
  for (const d of decisions) {
    const sighting: Sighting = {
      image: basename(d.file),
      cameraId: d.provenance.cameraId,
      timestamp: d.provenance.timestamp,
      gps: stations[d.provenance.cameraId] ?? null,
    };
    const tigerId = d.action.type === "enroll" ? d.action.newTigerId : d.best;
    if (tigerId && d.action.type !== "defer") {
      const list = sightings.get(tigerId) ?? [];
      list.push(sighting);
      sightings.set(tigerId, list);
    } else {
      unidentified.push(sighting);
    }
  }
  for (const [tigerId, list] of [...sightings.entries()].sort()) {
    console.log(`  ${tigerId}: ${list.length} sighting(s)`);
    for (const s of list) {
      const where = s.gps ? ` @${s.gps.lat.toFixed(3)},${s.gps.lng.toFixed(3)}` : "";
      console.log(`    - ${s.image}  ${s.cameraId}  ${s.timestamp ?? "—"}${where}`);
    }
  }
  if (unidentified.length > 0) {
    console.log(`  UNIDENTIFIED (review): ${unidentified.length} image(s)`);
    for (const s of unidentified) console.log(`    - ${s.image}  ${s.cameraId}  ${s.timestamp ?? "—"}`);
  }

  console.log(`\nCatalogue now: ${gallery.length} known individual(s) — ` +
    [...gallery.map((e) => e.tigerId)].sort().join(", "));
  const reviewCount = decisions.filter((d) => d.action.type === "defer").length;
  if (reviewCount > 0) {
    console.log(`${reviewCount} ambiguous capture(s) surfaced for human review — never guessed.`);
  }
  if (opts.dryRun) {
    console.log("\nDRY RUN — re-run without --dry-run to grow and persist the catalogue.");
  }
}

main().catch((err) => {
  console.error("identify-catalogue failed:", err?.message ?? err);
  process.exit(1);
});
