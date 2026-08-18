export interface DataSourceBadge {
  label: string;
  demo: boolean;
}

interface TopBarProps {
  lastRunAt: string | null;
  /** The active data source (DEMO / LOCAL / SUPABASE) — shown as a tiny badge. */
  dataSource: DataSourceBadge;
}

/**
 * Compact operational strip — reserve, last run, data source, readiness.
 * One line, no clutter. The data-source badge is deliberately small: it
 * distinguishes REAL data from DEMO data without a warning banner.
 */
export function TopBar({ lastRunAt, dataSource }: TopBarProps) {
  return (
    <header className="sticky top-0 z-[1000] hidden border-b border-edge bg-forest/90 backdrop-blur md:flex md:items-center md:justify-between md:gap-4 md:px-6 md:py-2">
      <div className="leading-tight">
        <div className="text-[11px] font-semibold tracking-[0.18em] text-ink">
          PENCH TIGER RESERVE
        </div>
        <div className="text-[10px] text-ink-faint">Vanrekha · Pench Tiger Intelligence</div>
      </div>

      <div className="flex items-center gap-3">
        {lastRunAt ? (
          <span className="hidden text-[11px] text-ink-faint lg:inline">
            Last run <span className="data text-ink-muted">{lastRunAt}</span>
          </span>
        ) : null}
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-wide ${
            dataSource.demo
              ? "border-warn/40 bg-warn/10 text-warn"
              : "border-accent/30 bg-accent/10 text-accent"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${dataSource.demo ? "bg-warn" : "anim-pulse bg-accent"}`}
            aria-hidden
          />
          {dataSource.demo ? "◆ DEMO DATA" : `● ${dataSource.label}`}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-[10px] font-semibold tracking-wide text-accent">
          <span className="anim-pulse h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
          READY
        </span>
      </div>
    </header>
  );
}
