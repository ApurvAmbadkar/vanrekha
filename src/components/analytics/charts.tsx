interface BarDatum {
  label: string;
  count: number;
}

/**
 * Vertical bar chart (time series). Pure CSS/Tailwind — no chart
 * dependency. Bars draw in on mount and when the data changes (the key
 * includes a data signature), with a positioned floating tooltip and a
 * dashed average reference line. All motion is suppressed under
 * prefers-reduced-motion (the animation classes are gated in globals.css).
 */
export function BarChart({
  data,
  color = "#3d7a48",
  height = 160,
  emptyLabel = "No data for the selected period.",
}: {
  data: BarDatum[];
  color?: string;
  height?: number;
  emptyLabel?: string;
}) {
  const max = Math.max(1, ...data.map((d) => d.count));
  const avg =
    data.length > 0
      ? data.reduce((s, d) => s + d.count, 0) / data.length
      : 0;
  // Changing data → new signature → bars remount and re-animate.
  const sig = data.map((d) => `${d.label}:${d.count}`).join("|");

  if (data.length === 0 || data.every((d) => d.count === 0)) {
    return (
      <p className="rounded-lg border border-dashed border-edge bg-forest px-3 py-6 text-center text-sm text-ink-faint">
        {emptyLabel}
      </p>
    );
  }

  // pt-8 reserves room for tooltips above the tallest bars; the plot area
  // itself is exactly `height` px tall.
  const padTop = 32;

  return (
    <div className="flex flex-col gap-1.5">
      <div
        className="relative flex items-end gap-[3px] overflow-x-auto pb-1"
        style={{ height: `${height + padTop}px` }}
      >
        {/* Average reference line */}
        {avg > 0 ? (
          <div
            className="pointer-events-none absolute inset-x-0 z-10"
            style={{ bottom: `${(avg / max) * height + padTop}px` }}
            aria-hidden
          >
            <div className="relative border-t border-dashed border-ink-faint/60">
              <span className="chart-ref-label">avg</span>
            </div>
          </div>
        ) : null}

        {data.map((d, i) => {
          const barHeight = Math.max(
            2,
            Math.round((d.count / max) * height),
          );
          return (
            <div
              key={`${sig}-${d.label}`}
              tabIndex={0}
              aria-label={`${d.label}: ${d.count}`}
              className="group relative flex min-w-[6px] flex-1 flex-col justify-end"
            >
              <div
                className="anim-draw-up w-full rounded-t-sm"
                style={{
                  height: `${barHeight}px`,
                  background: color,
                  opacity: d.count === 0 ? 0.12 : 0.85,
                  animationDelay: `${i * 30}ms`,
                }}
              />
              {/* Positioned floating tooltip (shown on hover / focus) */}
              <div className="chart-tip">
                {d.label} · {d.count}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between text-[10px] text-ink-faint">
        <span>{data[0]?.label}</span>
        <span className="font-medium text-ink-muted">
          {data.reduce((s, d) => s + d.count, 0)} total
        </span>
        <span>{data[data.length - 1]?.label}</span>
      </div>
    </div>
  );
}

/** Horizontal labelled bars (rankings, type/severity counts). */
export function HBarList({
  items,
  color = "#3d7a48",
  emptyLabel = "No data for the selected period.",
}: {
  items: Array<{ label: string; value: number; note?: string }>;
  color?: string;
  emptyLabel?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  const sig = items.map((i) => `${i.label}:${i.value}`).join("|");

  if (items.length === 0 || items.every((i) => i.value === 0)) {
    return (
      <p className="rounded-lg border border-dashed border-edge bg-forest px-3 py-6 text-center text-sm text-ink-faint">
        {emptyLabel}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      {items.map((item, i) => (
        <div
          key={`${sig}-${item.label}`}
          tabIndex={0}
          aria-label={`${item.label}: ${item.value}${item.note ? ` (${item.note})` : ""}`}
          className="group relative flex items-center gap-2"
        >
          <span className="w-28 shrink-0 truncate text-xs text-ink-muted">
            {item.label}
          </span>
          <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-forest">
            <div
              className="anim-draw-across h-full rounded-full"
              style={{
                width: `${Math.max(3, Math.round((item.value / max) * 100))}%`,
                background: color,
                opacity: item.value === 0 ? 0.15 : 0.9,
                animationDelay: `${i * 30}ms`,
              }}
            />
          </div>
          <span className="w-8 text-right text-xs font-medium text-ink">
            {item.value}
          </span>
          <div className="chart-tip">
            {item.label} · {item.value}
            {item.note ? ` · ${item.note}` : ""}
          </div>
        </div>
      ))}
    </div>
  );
}
