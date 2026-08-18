import { SectionHeader } from "@/components/layout/SectionHeader";
import { surfaceClass } from "@/components/ui/Surface";
import { store } from "@/lib/data";
import { getAiServiceHealth } from "@/app/actions";

export const metadata = {
  title: "System Status",
};

export default async function StatusPage() {
  const [tigers, observations, alerts, stations, health] = await Promise.all([
    store.tigers.list(),
    store.observations.list(),
    store.alerts.list(),
    store.cameraStations.list(),
    getAiServiceHealth(),
  ]);

  const dataStore = process.env.DATA_STORE === "supabase" ? "Supabase" : "Demo Dataset";

  const dotFor = (status: "operational" | "degraded" | "offline") =>
    status === "operational" ? "#6faf7b" : status === "degraded" ? "#d9a441" : "#e05d4a";

  const rows = [
    {
      label: "Tiger Detection",
      state: health.detection.status === "operational" ? "Operational" : health.detection.status === "degraded" ? "Degraded" : "Offline",
      dot: dotFor(health.detection.status),
    },
    {
      label: "Species Verification",
      state: health.verification.status === "operational" ? "Operational" : health.verification.status === "degraded" ? "Degraded" : "Offline",
      dot: dotFor(health.verification.status),
    },
    {
      label: "Tiger Identification",
      state: health.identification.status === "operational" ? "Operational" : health.identification.status === "degraded" ? "Degraded" : "Offline",
      dot: dotFor(health.identification.status),
    },
    { label: "Movement Engine", state: "Operational", dot: "#6faf7b" },
    { label: "Anomaly Detection", state: "Operational", dot: "#6faf7b" },
    { label: "Database", state: dataStore, dot: "#9ca8a0" },
  ];

  const counts = [
    ["Tigers", tigers.length],
    ["Camera stations", stations.length],
    ["Observations", observations.length],
    ["Alerts", alerts.length],
  ];

  return (
    <main className="mx-auto flex w-full max-w-[1000px] flex-1 flex-col gap-7 px-4 py-7 sm:px-6 lg:px-8">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">System Status</h1>
      </div>

      <div className="flex flex-col gap-3">
        <SectionHeader title="System Health" />
        <div className={surfaceClass("resting", "divide-y divide-edge/70")}>
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-3 px-5 py-3.5">
              <div className="min-w-0">
                <div className="text-sm text-ink-muted">{row.label}</div>
              </div>
              <span className="flex shrink-0 items-center gap-2 text-sm font-medium text-ink">
                {/* Operational components get a slow live pulse (suppressed
                    under prefers-reduced-motion); degraded/offline stay static. */}
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    row.state === "Operational" ? "anim-pulse" : ""
                  }`}
                  style={{ background: row.dot }}
                  aria-hidden
                />
                {row.state}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <SectionHeader title="Data Snapshot" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {counts.map(([label, value]) => (
            <div key={String(label)} className={surfaceClass("resting", "p-4")}>
              <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-ink-faint">
                {label}
              </div>
              <div className="data mt-2 text-2xl font-semibold text-ink">{value}</div>
            </div>
          ))}
        </div>
      </div>

    </main>
  );
}
