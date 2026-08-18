import type { ReactNode } from "react";
import { Sidebar } from "@/components/layout/Sidebar";
import { TopBar, type DataSourceBadge } from "@/components/layout/TopBar";
import { listBatchRuns } from "@/lib/batch/history";
import { dataSourceInfo, store } from "@/lib/data";
import { formatDateTime } from "@/lib/utils/time";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const pendingReviews = (await store.observations.list()).filter(
    (o) => o.reviewRequired,
  ).length;

  // Newest processing run first (same list the /batch page shows).
  const runs = listBatchRuns();
  const lastRunAt = runs[0] ? formatDateTime(runs[0].startedAt) : null;

  // Tiny header badge: ◆ DEMO DATA vs ● LOCAL / ● SUPABASE — real and
  // demo data are never silently mixed.
  const source = dataSourceInfo();
  const dataSource: DataSourceBadge = { label: source.label, demo: source.demo };

  return (
    <div className="flex min-h-screen flex-col">
      {/* The sidebar sets --nav-w (expanded 15rem / collapsed 3.75rem);
          the content follows it with a smooth width transition. */}
      <Sidebar pendingReviews={pendingReviews} dataSource={dataSource} />
      <div className="flex-1 transition-[padding] duration-200 md:pl-[var(--nav-w,15rem)]">
        <TopBar lastRunAt={lastRunAt} dataSource={dataSource} />
        {children}
      </div>
    </div>
  );
}
