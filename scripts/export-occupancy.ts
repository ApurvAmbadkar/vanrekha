/**
 * export-occupancy.ts — regenerate tiger-wise area occupancy and export
 * it for forest-department staff.
 *
 * Reads the CURRENT observation log from the active store (mock by
 * default; DATA_STORE=supabase in .env.local when present — the same
 * swap the app uses), recomputes per-individual occupancy (capture
 * locations, 100% MCP home range, activity centroid, area occupied) and
 * pairwise range overlap, and writes:
 *
 *   <out>/occupancy.geojson   QGIS/GIS-ready FeatureCollection
 *   <out>/occupancy.csv       per-tiger summary (one row per individual)
 *   <out>/overlaps.csv        pairwise territorial overlaps
 *
 * Regeneration is read-side: every run recomputes from the observations
 * currently in the database, so a /batch run or /analyze save is
 * reflected in the next export — there is no stale cached occupancy.
 *
 * Usage:
 *   npm run export:occupancy                    # → data/occupancy/<timestamp>/
 *   npm run export:occupancy -- --out data/occupancy/latest
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// Load .env.local first so DATA_STORE=supabase (and credentials) apply
// before the store singleton is imported.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

async function main(): Promise<void> {
  const { store } = await import("@/lib/data");
  const { regenerateOccupancy, occupancyCsv, overlapCsv, occupancyGeoJson } =
    await import("@/lib/occupancy/occupancy");

  const args = process.argv.slice(2);
  let outDir: string | null = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out") outDir = resolve(args[++i] ?? "");
    else if (args[i].startsWith("--")) {
      console.error(`Unknown option ${args[i]}\nUsage: npm run export:occupancy -- [--out <dir>]`);
      process.exit(1);
    }
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dir = outDir ?? join(resolve(process.cwd(), "data/occupancy"), timestamp);

  console.log("Regenerating occupancy from the live store…");
  const [tigers, observations] = await Promise.all([
    store.tigers.list(),
    store.observations.list(),
  ]);
  const report = regenerateOccupancy(observations, tigers);

  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "occupancy.geojson"), occupancyGeoJson(report), "utf8");
  await writeFile(join(dir, "occupancy.csv"), occupancyCsv(report), "utf8");
  await writeFile(join(dir, "overlaps.csv"), overlapCsv(report), "utf8");

  // Summary table — the same numbers staff see in the export files.
  console.log(`\n${report.tigers.length} individual(s) with captures — regenerated ${report.generatedAt}`);
  console.log("  tiger     captures  stations  area km²   centroid (lat, lng)");
  for (const t of report.tigers) {
    const area = t.areaKm2 === null ? "— (too few points)" : `${t.areaKm2.toFixed(2)}`;
    const cent = t.centroid ? `${t.centroid.lat.toFixed(4)}, ${t.centroid.lng.toFixed(4)}` : "—";
    console.log(
      `  ${t.tigerId.padEnd(9)} ${String(t.captureCount).padStart(4)}    ${String(t.stations.length).padStart(4)}     ${area.padStart(8)}    ${cent}`,
    );
  }
  if (report.overlaps.length > 0) {
    console.log(`\n${report.overlaps.length} territorial overlap(s) — a management signal:`);
    for (const ov of report.overlaps) {
      console.log(
        `  ${ov.tigerA} × ${ov.tigerB}: ${ov.areaKm2.toFixed(2)} km² shared ` +
          `(${Math.round(ov.fractionOfA * 100)}% of ${ov.tigerA}, ${Math.round(ov.fractionOfB * 100)}% of ${ov.tigerB})`,
      );
    }
  } else {
    console.log("\nNo home-range overlaps detected.");
  }

  console.log(`\nExported → ${dir}/`);
  console.log("  occupancy.geojson · occupancy.csv · overlaps.csv");
}

main().catch((err) => {
  console.error("export-occupancy failed:", err?.message ?? err);
  process.exit(1);
});
