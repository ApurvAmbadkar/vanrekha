import { SectionHeader } from "@/components/layout/SectionHeader";
import { ForestMapLoader } from "@/components/map/ForestMapLoader";
import { surfaceClass } from "@/components/ui/Surface";
import { store } from "@/lib/data";

export const metadata = {
  title: "Camera Stations",
};

export default async function StationsPage() {
  const [stations, observations, alerts] = await Promise.all([
    store.cameraStations.list(),
    store.observations.list(),
    store.alerts.list(),
  ]);

  const sorted = [...stations].sort((a, b) => a.id.localeCompare(b.id));
  const openAlerts = alerts.filter((a) => a.status === "open" && a.location);

  const active = sorted.filter((s) => s.status === "active").length;
  const maintenance = sorted.filter((s) => s.status === "maintenance").length;
  const offline = sorted.filter((s) => s.status === "offline").length;

  // Last activity per station (from observation history).
  const lastByStation = new Map<string, { at: string; tiger: boolean }>();
  for (const o of observations) {
    const prev = lastByStation.get(o.cameraId);
    if (!prev || o.timestamp > prev.at) {
      lastByStation.set(o.cameraId, { at: o.timestamp, tiger: o.tigerId !== null });
    }
  }

  const STATUS_STYLE: Record<string, string> = {
    active: "border-accent/40 bg-accent/10 text-accent",
    maintenance: "border-warn/40 bg-warn/10 text-warn",
    offline: "border-edge bg-forest text-ink-faint",
  };

  return (
    <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-7 px-4 py-7 sm:px-6 lg:px-8">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
          Camera Stations
        </h1>
        <p className="mt-0.5 text-sm text-ink-muted">
          Monitoring grid across core, buffer, and village-adjacent zones
        </p>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Total", sorted.length, "#9ca8a0"],
          ["Online", active, "#6faf7b"],
          ["Maintenance", maintenance, "#d9a441"],
          ["Offline", offline, "#c95c5c"],
        ].map(([label, value, dot]) => (
          <div
            key={String(label)}
            className={surfaceClass("resting", "p-4")}
          >
            <div className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: dot as string }} aria-hidden />
              <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-ink-muted">
                {label}
              </span>
            </div>
            <div className="data mt-2 text-[26px] font-semibold leading-none text-ink">
              {value}
            </div>
          </div>
        ))}
      </div>

      {/* Map */}
      <div className="flex flex-col gap-3">
        <SectionHeader title="Station Grid" subtitle="Deployment across the reserve" />
        <div className="h-[420px] overflow-hidden rounded-xl border border-edge">
          <ForestMapLoader
            stations={sorted}
            tigers={[]}
            trails={{}}
            alerts={openAlerts}
          />
        </div>
      </div>

      {/* Table */}
      <div className="flex flex-col gap-3">
        <SectionHeader title="Station Registry" />
        <div className="overflow-x-auto rounded-xl border border-edge bg-surface">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-edge text-[11px] uppercase tracking-[0.14em] text-ink-faint">
                <th className="px-4 py-3 font-medium">Camera</th>
                <th className="px-4 py-3 font-medium">Zone</th>
                <th className="px-4 py-3 font-medium">Habitat</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Last Activity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge/70">
              {sorted.map((s) => {
                const last = lastByStation.get(s.id);
                return (
                  <tr key={s.id} className="transition-colors hover:bg-surface-2/60">
                    <td className="px-4 py-2.5">
                      <span className="font-medium text-ink">{s.name}</span>
                      <span className="data ml-2 text-xs text-ink-faint">{s.id}</span>
                    </td>
                    <td className="px-4 py-2.5 text-ink-muted">{s.zone}</td>
                    <td className="px-4 py-2.5 text-ink-muted">{s.habitat ?? "—"}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${STATUS_STYLE[s.status]}`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="data px-4 py-2.5 text-ink-muted">
                      {last
                        ? `${last.at.slice(0, 10)}${last.tiger ? " · tiger" : ""}`
                        : "no captures"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
