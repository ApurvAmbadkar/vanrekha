/**
 * Check tiger presence in a real photo with the real classifier.
 *
 * Usage:
 *   npm run check:tiger -- <image path or URL>
 *
 * Prints the verdict (tiger / possible / none), the tiger-class score,
 * and the top species predictions exactly as the /analyze page shows.
 */
import { RealAnimalDetector } from "@/lib/pipeline/real/animal-detector";

async function main(): Promise<void> {
  const query = process.argv[2];
  if (!query) {
    console.error("Usage: npm run check:tiger -- <image path or URL>");
    process.exit(1);
  }

  console.log(`Analyzing: ${query}`);
  const detector = new RealAnimalDetector();
  const result = await detector.analyze(query);

  const verdictLabel =
    result.verdict === "tiger"
      ? "🐯 TIGER DETECTED"
      : result.verdict === "possible"
        ? "⚠️ POSSIBLE TIGER — inspect manually"
        : "NO TIGER DETECTED";

  console.log(`\nTop species predictions:`);
  for (const p of result.top) {
    const marker = p.label === "panthera-tigris" ? " ◀ tiger" : "";
    console.log(`  ${p.label}: ${(p.score * 100).toFixed(1)}%${marker}`);
  }
  console.log(
    `\n${verdictLabel} ` +
      `(tiger score ${(result.tigerScore * 100).toFixed(1)}%, ` +
      `rank ${result.tigerRank ?? "—"}` +
      (result.margin ? `, margin ${result.margin.toFixed(1)}×` : "") +
      `)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
