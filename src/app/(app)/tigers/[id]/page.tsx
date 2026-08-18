import Link from "next/link";
import { notFound } from "next/navigation";
import { ForestMapLoader } from "@/components/map/ForestMapLoader";
import {
  TigerProfileView,
  type ProfileAlert,
  type ProfileObservation,
} from "@/components/tigers/TigerProfileView";
import { store } from "@/lib/data";
import { computeTigerOccupancy } from "@/lib/occupancy/occupancy";
import { distanceKm, estimateHomeRangeKm2 } from "@/lib/utils/geo";
import { tigerColor } from "@/lib/utils/tiger-colors";
import { reserveIdOf } from "@/lib/utils/tiger-ids";
import { formatDate } from "@/lib/utils/time";

export const metadata = {
  title: "Tiger Profile",
};

export async function generateStaticParams() {
  const tigers = await store.tigers.list();
  return tigers.map((tiger) => ({ id: tiger.id }));
}

/** "21.71°N, 79.28°E" — the format forest staff read off a map. */
function formatLatLng(lat: number, lng: number): string {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lng >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(2)}°${ns}, ${Math.abs(lng).toFixed(2)}°${ew}`;
}

export default async function TigerDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [tiger, tigers, stations, observations, alerts] = await Promise.all([
    store.tigers.getById(id),
    store.tigers.list(),
    store.cameraStations.list(),
    store.observations.list(),
    store.alerts.list(),
  ]);

  if (!tiger) notFound();

  const tigerIndex = tigers.findIndex((t) => t.id === tiger.id);
  const color = tigerColor(tigerIndex < 0 ? 0 : tigerIndex);

  const mine = observations
    .filter((o) => o.tigerId === tiger.id)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  const trail = mine.map((o) => ({
    lat: o.latitude,
    lng: o.longitude,
    timestamp: o.timestamp,
    cameraId: o.cameraId,
  }));

  const last = mine[mine.length - 1];
  const lastStation = last
    ? stations.find((s) => s.id === last.cameraId)
    : undefined;

  const distinctStations = new Set(mine.map((o) => o.cameraId)).size;
  const homeRange = estimateHomeRangeKm2(
    mine.map((o) => ({ lat: o.latitude, lng: o.longitude })),
  );

  // Occupancy (100% MCP home range + activity centroid) — regenerated from
  // the current observations, same engine as the analytics map.
  const occupancy = computeTigerOccupancy(observations, tiger);
  const centroid = occupancy?.centroid ?? null;

  // Movement summary — observed consecutive displacements.
  const steps: number[] = [];
  for (let i = 1; i < mine.length; i++) {
    steps.push(
      distanceKm(
        { lat: mine[i - 1].latitude, lng: mine[i - 1].longitude },
        { lat: mine[i].latitude, lng: mine[i].longitude },
      ),
    );
  }
  const avgStep =
    steps.length > 0 ? Math.round((steps.reduce((a, b) => a + b, 0) / steps.length) * 10) / 10 : null;
  const maxStep = steps.length > 0 ? Math.max(...steps) : null;
  const lastStep = steps.length > 0 ? steps[steps.length - 1] : null;

  const tigerAlerts = alerts
    .filter((a) => a.tigerId === tiger.id)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const openTigerAlerts = tigerAlerts.filter(
    (a) => a.status !== "resolved" && a.status !== "dismissed",
  );

  const profileAlerts: ProfileAlert[] = tigerAlerts.map((a) => ({
    id: a.id,
    type: a.type,
    severity: a.severity,
    timestamp: a.timestamp,
    description: a.description,
    status: a.status,
  }));

  const profileObservations: ProfileObservation[] = mine.map((o) => ({
    id: o.id,
    cameraId: o.cameraId,
    timestamp: o.timestamp,
    confidence: o.confidence,
    species: o.species,
  }));

  return (
    <main className="light mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-4 bg-forest px-4 py-6 sm:px-6 lg:px-8">
      <Link
        href="/tigers"
        className="text-xs font-semibold uppercase tracking-[0.16em] text-ink-muted transition-colors hover:text-ink"
      >
        ← Tigers
      </Link>

      <TigerProfileView
        tiger={{
          id: tiger.id,
          name: tiger.name,
          reserveId: reserveIdOf(tiger.id),
          sex: tiger.sex,
          status: tiger.status,
        }}
        color={color}
        confidence={tiger.confidence}
        lastSeenLabel={
          last && lastStation
            ? `${lastStation.name} (${lastStation.id}) · ${formatDate(last.timestamp)}`
            : null
        }
        metrics={[
          { label: "Last seen", value: lastStation ? lastStation.id : "—" },
          {
            label: "Home range",
            value: homeRange !== null ? `${homeRange} km²` : "—",
          },
          { label: "Stations", value: String(distinctStations) },
          {
            label: "Alerts",
            value: String(openTigerAlerts.length),
            warn: openTigerAlerts.length > 0,
          },
        ]}
        movementRows={[
          ["Average displacement", avgStep !== null ? `${avgStep} km` : "—"],
          ["Largest displacement", maxStep !== null ? `${Math.round(maxStep * 10) / 10} km` : "—"],
          ["Recent movement", lastStep !== null ? `${Math.round(lastStep * 10) / 10} km` : "—"],
        ].map(([label, value]) => ({ label, value }))}
        firstSeen={formatDate(tiger.firstSeen)}
        lastSeen={formatDate(tiger.lastSeen)}
        centroidLabel={centroid ? formatLatLng(centroid.lat, centroid.lng) : null}
        notes={tiger.notes ?? null}
        observations={profileObservations}
        alerts={profileAlerts}
      >
        <ForestMapLoader
          stations={stations}
          tigers={[
            {
              ...tiger,
              lastLat: last?.latitude ?? 21.7,
              lastLng: last?.longitude ?? 79.29,
            },
          ]}
          trails={{ [tiger.id]: trail }}
          alerts={tigerAlerts.filter((a) => a.location)}
          occupancy={occupancy ? [occupancy] : []}
        />
      </TigerProfileView>
    </main>
  );
}
