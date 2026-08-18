import { TigerCatalogue, type CatalogueTiger } from "@/components/tigers/TigerCatalogue";
import { store } from "@/lib/data";
import { estimateHomeRangeKm2 } from "@/lib/utils/geo";
import { tigerColor } from "@/lib/utils/tiger-colors";
import { reserveIdOf } from "@/lib/utils/tiger-ids";

export const metadata = {
  title: "Tiger Catalogue",
};

export default async function TigersPage() {
  const [tigers, observations, alerts] = await Promise.all([
    store.tigers.list(),
    store.observations.list(),
    store.alerts.list(),
  ]);

  const tigerObservations = observations.filter((o) => o.tigerId !== null);

  const cards: CatalogueTiger[] = tigers.map((tiger, i) => {
    const mine = tigerObservations.filter((o) => o.tigerId === tiger.id);
    const homeRange = estimateHomeRangeKm2(
      mine.map((o) => ({ lat: o.latitude, lng: o.longitude })),
    );
    const openAlerts = alerts.filter(
      (a) => a.tigerId === tiger.id && a.status === "open",
    ).length;

    return {
      id: tiger.id,
      reserveId: reserveIdOf(tiger.id),
      name: tiger.name,
      sex: tiger.sex,
      status: tiger.status,
      confidence: tiger.confidence,
      lastSeen: tiger.lastSeen,
      observations: mine.length,
      homeRange,
      openAlerts,
      color: tigerColor(i),
    };
  });

  return (
    <main className="light mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6 bg-forest px-4 py-7 sm:px-6 lg:px-8">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
          Tiger Catalogue
        </h1>
        <p className="mt-0.5 text-sm text-ink-muted">
          {tigers.length} known individuals
        </p>
      </div>

      <TigerCatalogue tigers={cards} />
    </main>
  );
}
