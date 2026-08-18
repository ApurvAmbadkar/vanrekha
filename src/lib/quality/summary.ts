/**
 * Compact data-quality summary for the overview indicator.
 *
 * Computed from what is ACTUALLY in the store — no simulation. Each
 * issue is a concrete, countable thing: duplicate content hashes,
 * captures with no coordinates, observations whose provenance is a bare
 * file name (no stored image, no camera/time metadata), and stations
 * that have never recorded a capture.
 */
import type { CameraStation, Observation } from "@/lib/types";

export interface QualityIssueCounts {
  /** Captures sharing the same content hash (the same bytes twice). */
  duplicateCaptures: number;
  /** Captures without coordinates. */
  missingGps: number;
  /** Captures with no stored image / no camera-timestamp provenance. */
  missingProvenance: number;
  /** Stations that have never produced a capture. */
  inactiveStations: number;
}

export function totalIssues(c: QualityIssueCounts): number {
  return (
    c.duplicateCaptures + c.missingGps + c.missingProvenance + c.inactiveStations
  );
}

export function computeQualitySummary(input: {
  stations: CameraStation[];
  observations: Observation[];
}): { counts: QualityIssueCounts; total: number; good: boolean } {
  const counts: QualityIssueCounts = {
    duplicateCaptures: 0,
    missingGps: 0,
    missingProvenance: 0,
    inactiveStations: 0,
  };

  const hashes = new Map<string, number>();
  for (const o of input.observations) {
    if (o.imageHash) hashes.set(o.imageHash, (hashes.get(o.imageHash) ?? 0) + 1);
    if (o.latitude === undefined || o.longitude === undefined) counts.missingGps += 1;
    // A bare file name is not a URL and carries no stored image — the
    // frame cannot be reopened and no camera/timestamp was parsed.
    const url = o.imageUrl ?? "";
    if (!url.startsWith("/") && !url.startsWith("http")) {
      counts.missingProvenance += 1;
    }
  }
  for (const count of hashes.values()) {
    if (count > 1) counts.duplicateCaptures += 1;
  }

  const activeStationIds = new Set(input.observations.map((o) => o.cameraId));
  counts.inactiveStations = input.stations.filter(
    (s) => !activeStationIds.has(s.id),
  ).length;

  const total = totalIssues(counts);
  return { counts, total, good: total === 0 };
}

/** Compact human labels for the indicator's expandable detail. */
export function qualityIssueLines(counts: QualityIssueCounts): string[] {
  const lines: string[] = [];
  if (counts.duplicateCaptures > 0) {
    lines.push(`${counts.duplicateCaptures} duplicate capture${counts.duplicateCaptures === 1 ? "" : "s"} (identical bytes)`);
  }
  if (counts.missingGps > 0) {
    lines.push(`${counts.missingGps} capture${counts.missingGps === 1 ? "" : "s"} without coordinates`);
  }
  if (counts.missingProvenance > 0) {
    lines.push(`${counts.missingProvenance} capture${counts.missingProvenance === 1 ? "" : "s"} with no stored image / provenance`);
  }
  if (counts.inactiveStations > 0) {
    lines.push(`${counts.inactiveStations} station${counts.inactiveStations === 1 ? "" : "s"} never active`);
  }
  return lines;
}
