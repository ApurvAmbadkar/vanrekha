/**
 * Identify a real image against the seeded tiger gallery.
 *
 * Usage:
 *   npm run identify:image -- data/queries/unknown-tiger.jpg
 *   GALLERY_FILE=data/gallery.json npm run identify:image -- <path or URL>
 *
 * Prints the ranked gallery scores and the pipeline decision
 * (confident match / human review / new individual) exactly as the
 * identification stage would record it.
 */
import { resolve } from "node:path";
import { embedImageTimed } from "@/lib/pipeline/real/embedder";
import { loadGalleryFromFile, galleryToMap } from "@/lib/pipeline/real/gallery";
import { matchEmbedding } from "@/lib/pipeline/real/match";
import { round2 } from "@/lib/pipeline/util";

const GALLERY_FILE = process.env.GALLERY_FILE ?? resolve(process.cwd(), "data/gallery.json");

async function main(): Promise<void> {
  const query = process.argv[2];
  if (!query) {
    console.error(
      "Usage: npm run identify:image -- <image path or URL>\n" +
        "  e.g. npm run identify:image -- data/queries/unknown-tiger.jpg",
    );
    process.exit(1);
  }

  console.log(`Identifying: ${query}`);
  const embedding = await embedImageTimed(query);

  const gallery = await loadGalleryFromFile(GALLERY_FILE);
  console.log(`Gallery: ${gallery.length} enrolled tiger(s) (${GALLERY_FILE})`);

  const decision = matchEmbedding(embedding.vector, galleryToMap(gallery));
  const status = decision.tigerId === null
    ? "NEW INDIVIDUAL — no confident match"
    : decision.reviewRequired
      ? `HUMAN REVIEW — tentative match ${decision.tigerId} (below match threshold)`
      : `CONFIDENT MATCH → ${decision.tigerId}`;

  console.log("\nRanked gallery scores (cosine similarity):");
  for (const { tigerId, score } of decision.ranked) {
    const marker = tigerId === decision.tigerId ? " ◀ best" : "";
    console.log(`  ${tigerId}: ${round2(score).toFixed(3)}${marker}`);
  }
  console.log(`\nDecision: ${status} (confidence ${decision.confidence.toFixed(3)})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
