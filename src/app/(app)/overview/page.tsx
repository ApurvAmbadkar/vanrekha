import { OverviewConsole, type OverviewTiger } from "@/components/dashboard/OverviewConsole";
import { QualityIndicator } from "@/components/quality/QualityIndicator";
import { computeQualitySummary, qualityIssueLines } from "@/lib/quality/summary";
import { regenerateOccupancy } from "@/lib/occupancy/occupancy";
import { store } from "@/lib/data";
import { estimateHomeRangeKm2 } from "@/lib/utils/geo";
import { formatRelative } from "@/lib/utils/time";

// Alert/review actions mutate the in-memory store, so the dashboard
// re-reads it on every request (dev and prod).
export const dynamic = "force-dynamic";

export default async function Home() {
  const [tigers, stations, observations, alerts] = await Promise.all([
    store.tigers.list(),
    store.cameraStations.list(),
    store.observations.list(),
    store.alerts.list(),
  ]);

  const sortedAlerts = [...alerts].sort((a, b) =>
    b.timestamp.localeCompare(a.timestamp),
  );
  const openAlerts = sortedAlerts.filter((a) => a.status === "open");

  const quality = computeQualitySummary({ stations, observations });
  const tigerObservations = observations.filter((o) => o.tigerId !== null);

  // Movement trails: each tiger's observations in chronological order.
  const trails: Record<string, Array<{ lat: number; lng: number; timestamp: string; cameraId: string }>> = {};
  for (const tiger of tigers) {
    trails[tiger.id] = tigerObservations
      .filter((o) => o.tigerId === tiger.id)
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      .map((o) => ({
        lat: o.latitude,
        lng: o.longitude,
        timestamp: o.timestamp,
        cameraId: o.cameraId,
      }));
  }

  // Per-individual occupancy — regenerated on every load from the log.
  const occupancy = regenerateOccupancy(observations, tigers);

  const overviewTigers: OverviewTiger[] = tigers.map((tiger, i) => {
    const mine = trails[tiger.id];
    const last = mine[mine.length - 1];
    const homeRange = estimateHomeRangeKm2(
      mine.map((p) => ({ lat: p.lat, lng: p.lng })),
    );
    return {
      ...tiger,
      lastLat: last?.lat ?? 21.7,
      lastLng: last?.lng ?? 79.29,
      lastSeenLabel: last
        ? `${last.cameraId} · ${formatRelative(last.timestamp)}`
        : "—",
      homeRange,
      stations: new Set(mine.map((p) => p.cameraId)).size,
      openAlerts: openAlerts.filter((a) => a.tigerId === tiger.id).length,
      observations: mine.length,
      colorIndex: i,
    };
  });

  return (
    <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 px-4 py-5 sm:px-6 lg:px-8">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="font-display text-xl font-semibold tracking-tight text-ink">
            Overview
          </h1>
          <p className="mt-0.5 text-xs text-ink-faint">
            Pench Tiger Reserve, Maharashtra
          </p>
        </div>
        <QualityIndicator
          good={quality.good}
          total={quality.total}
          lines={qualityIssueLines(quality.counts)}
        />
      </div>

      <OverviewConsole
        stations={stations}
        tigers={overviewTigers}
        imagesTotal={observations.length}
        trails={trails}
        openAlerts={openAlerts}
        occupancy={occupancy.tigers}
        overlaps={occupancy.overlaps}
      />
    </main>
  );
}
