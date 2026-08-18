import Link from "next/link";
import type { Alert, Tiger } from "@/lib/types";
import { stripeMarkDataUrl } from "@/components/tigers/stripe-mark";
import {
  SEVERITY_DOT,
  STATUS_LABELS,
  TYPE_LABELS,
} from "@/lib/utils/alert-ui";
import { tigerColor } from "@/lib/utils/tiger-colors";
import { SirenIcon } from "@/components/ui/icons";
import { formatRelative } from "@/lib/utils/time";

interface AlertFeedProps {
  alerts: Alert[];
  tigersById: Map<string, Tiger>;
  now: Date;
  title?: string;
}

export function AlertFeed({ alerts, tigersById, now, title }: AlertFeedProps) {
  // Map keys mirror the roster order → stable per-tiger color, matching
  // the roster grid and the Leaflet maps.
  const tigerOrder = [...tigersById.keys()];
  const colorIndex = (id: string) => {
    const i = tigerOrder.indexOf(id);
    return i < 0 ? 0 : i;
  };

  return (
    <section className="flex flex-col rounded-xl border border-edge bg-surface">
      <div className="flex items-center justify-between border-b border-edge px-4 py-3">
        <h2 className="text-[13px] font-semibold text-ink">{title ?? "Recent alerts"}</h2>
        <span className="text-[11px] text-ink-faint">{alerts.length} shown</span>
      </div>
      <ul className="flex flex-col divide-y divide-edge/70">
        {alerts.map((alert) => {
          const dot = SEVERITY_DOT[alert.severity];
          const tiger = alert.tigerId ? tigersById.get(alert.tigerId) : undefined;
          return (
            <li key={alert.id} className="flex gap-3 px-4 py-3">
              <span className="mt-0.5 shrink-0" style={{ color: dot }} aria-hidden>
                <SirenIcon size={12} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-[13px] font-medium text-ink">
                    {TYPE_LABELS[alert.type]}
                  </span>
                  {tiger ? (
                    <Link
                      href={`/tigers/${tiger.id}`}
                      className="flex items-center gap-1.5 text-xs font-medium text-tiger hover:underline"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={stripeMarkDataUrl(tiger.id, tigerColor(colorIndex(tiger.id)), {
                          label: false,
                        })}
                        alt=""
                        className="h-4 w-4 shrink-0 rounded border border-edge"
                      />
                      {tiger.name}
                    </Link>
                  ) : null}
                  {alert.status !== "open" ? (
                    <span className="rounded-full border border-edge px-1.5 py-px text-[10px] text-ink-faint">
                      {STATUS_LABELS[alert.status]}
                    </span>
                  ) : null}
                  <span className="ml-auto shrink-0 text-[11px] text-ink-faint">
                    {formatRelative(alert.timestamp, now)}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-ink-muted">
                  {alert.description}
                </p>
              </div>
            </li>
          );
        })}
        {alerts.length === 0 ? (
          <li className="px-4 py-8 text-center text-sm text-ink-faint">
            No alerts right now.
          </li>
        ) : null}
      </ul>
    </section>
  );
}
