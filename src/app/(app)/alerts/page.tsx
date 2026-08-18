import { AlertsLog } from "@/components/alerts/AlertsLog";
import { stationIsNewlyInstalled } from "@/lib/anomaly/detectors/survey";
import {
  DEFAULT_ANOMALY_CONFIG,
  readAnomalyConfigFromEnv,
} from "@/lib/anomaly/config";
import {
  SEVERITY_DOT,
  SEVERITY_ORDER,
  SEVERITY_STYLES,
} from "@/lib/utils/alert-ui";
import { store } from "@/lib/data";

export const metadata = {
  title: "Alerts",
};

export const dynamic = "force-dynamic";

export default async function AlertsPage() {
  const [tigers, stations, alerts, observations] = await Promise.all([
    store.tigers.list(),
    store.cameraStations.list(),
    store.alerts.list(),
    store.observations.list(),
  ]);

  const tigersById = new Map(tigers.map((t) => [t.id, t]));
  const stationsById = new Map(stations.map((s) => [s.id, s]));

  const open = alerts.filter((a) => a.status === "open");
  const severityCounts: Record<string, number> = {};
  for (const alert of open) {
    severityCounts[alert.severity] = (severityCounts[alert.severity] ?? 0) + 1;
  }

  // Survey-effort record: the earliest observation per station across ALL
  // tigers — tells newly installed cameras apart from genuine movement.
  const stationFirstSeen = new Map<string, string>();
  for (const o of observations) {
    const prev = stationFirstSeen.get(o.cameraId);
    if (!prev || o.timestamp < prev) stationFirstSeen.set(o.cameraId, o.timestamp);
  }
  const cfg = { ...DEFAULT_ANOMALY_CONFIG, ...readAnomalyConfigFromEnv() };
  const stationFresh: Record<string, boolean> = {};
  for (const alert of alerts) {
    if (alert.stationId && alert.timestamp) {
      stationFresh[alert.id] = stationIsNewlyInstalled(alert.stationId, alert.timestamp, {
        stationFirstSeen,
        cfg,
      });
    }
  }

  // Movement trails for the alert map context.
  const trails: Record<
    string,
    Array<{ lat: number; lng: number; timestamp: string; cameraId: string }>
  > = {};
  for (const tiger of tigers) {
    trails[tiger.id] = observations
      .filter((o) => o.tigerId === tiger.id)
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      .map((o) => ({
        lat: o.latitude,
        lng: o.longitude,
        timestamp: o.timestamp,
        cameraId: o.cameraId,
      }));
  }

  return (
    <main className="mx-auto flex w-full max-w-[1100px] flex-1 flex-col gap-5 px-4 py-7 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-xl font-semibold tracking-tight text-ink">
          Alerts
        </h1>
        {/* Compact severity strip */}
        <div className="flex items-center gap-4 rounded-lg border border-edge bg-surface px-4 py-2">
          <span className="font-display text-lg font-semibold leading-none text-ink">
            {open.length}
          </span>
          <span className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">
            Active
          </span>
          <span className="h-6 w-px bg-edge" aria-hidden />
          {SEVERITY_ORDER.map((severity) => (
            <span key={severity} className="flex items-center gap-1.5">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: SEVERITY_DOT[severity] }}
                aria-hidden
              />
              <span className="data text-xs font-medium text-ink">
                {severityCounts[severity] ?? 0}
              </span>
              <span className="text-[10px] capitalize text-ink-faint">
                {SEVERITY_STYLES[severity].label.toLowerCase()}
              </span>
            </span>
          ))}
        </div>
      </div>

      <AlertsLog
        alerts={alerts}
        tigersById={tigersById}
        stationsById={stationsById}
        stations={stations}
        trails={trails}
        stationFresh={stationFresh}
      />
    </main>
  );
}
