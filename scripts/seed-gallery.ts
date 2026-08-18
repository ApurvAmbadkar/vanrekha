/**
 * Seed the tiger gallery from real photos.
 *
 * Scans `data/gallery/<TIGER_ID>/*.{jpg,jpeg,png,webp}`, embeds every
 * photo with DINOv2, builds one mean-normalized reference embedding per
 * tiger, and writes `data/gallery.json`.
 *
 * Usage:
 *   npm run seed:gallery
 *   GALLERY_MODEL=Xenova/dinov2-base npm run seed:gallery
 */
import { mkdir, readdir } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { embedImageTimed } from "@/lib/pipeline/real/embedder";
import {
  meanNormalizedEmbedding,
  saveGalleryToFile,
  type GalleryEntry,
} from "@/lib/pipeline/real/gallery";

const GALLERY_DIR = resolve(process.cwd(), "data/gallery");
const GALLERY_FILE = process.env.GALLERY_FILE ?? resolve(process.cwd(), "data/gallery.json");
const MODEL = process.env.GALLERY_MODEL;

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp"]);

async function main(): Promise<void> {
  let tigers: string[];
  try {
    tigers = (await readdir(GALLERY_DIR, { withFileTypes: true }))
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch {
    tigers = [];
  }

  if (tigers.length === 0) {
    console.error(
      `No tiger folders found in ${GALLERY_DIR}.\n` +
        `Create data/gallery/<TIGER_ID>/ and drop real photos in, e.g. data/gallery/T-001/raj.jpg\n` +
        `See data/gallery/README.md for where to source images and attribution.`,
    );
    process.exit(1);
  }

  console.log(`Seeding gallery for ${tigers.length} tiger(s) with model ${MODEL ?? "Xenova/dinov2-base"}`);
  const entries: GalleryEntry[] = [];

  for (const tigerId of tigers) {
    const dir = join(GALLERY_DIR, tigerId);
    const files = (await readdir(dir))
      .filter((f) => IMAGE_EXT.has(extname(f).toLowerCase()))
      .map((f) => join(dir, f));

    const usable: string[] = [];
    const vectors: number[][] = [];
    for (const file of files) {
      try {
        const { vector } = await embedImageTimed(file, MODEL);
        usable.push(file);
        vectors.push(vector);
      } catch (err) {
        console.warn(`  ! could not embed ${file}: ${(err as Error).message}`);
      }
    }

    if (vectors.length === 0) {
      console.warn(`  ! ${tigerId}: no embeddable photos, skipping`);
      continue;
    }

    const embedding = meanNormalizedEmbedding(vectors);
    entries.push({ tigerId, embedding, sources: usable, createdAt: new Date().toISOString() });
    console.log(`  ✓ ${tigerId}: ${vectors.length} photo(s) → ${embedding.length}d reference`);
  }

  if (entries.length === 0) {
    console.error("No gallery entries could be built.");
    process.exit(1);
  }

  await mkdir(resolve(GALLERY_FILE, ".."), { recursive: true });
  await saveGalleryToFile(GALLERY_FILE, entries);
  console.log(`\nWrote ${entries.length} gallery entr(y/ies) → ${GALLERY_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
