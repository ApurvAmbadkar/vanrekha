import { AnalyticsDashboard } from "@/components/analytics/AnalyticsDashboard";
import { store } from "@/lib/data";

export const metadata = {
  title: "Forest Intelligence",
};

export const dynamic = "force-dynamic";

export default async function AnalyticsPage() {
  const [tigers, stations, observations, alerts] = await Promise.all([
    store.tigers.list(),
    store.cameraStations.list(),
    store.observations.list(),
    store.alerts.list(),
  ]);

  return (
    <main className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col gap-6 px-4 py-7 sm:px-6 lg:px-8">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
          Forest Intelligence
        </h1>
      </div>

      <AnalyticsDashboard
        tigers={tigers}
        stations={stations}
        observations={observations}
        alerts={alerts}
        nowISO={new Date().toISOString()}
      />
    </main>
  );
}
