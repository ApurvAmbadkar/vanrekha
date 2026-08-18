import ReportForm from "@/components/reports/ReportForm";
import { store } from "@/lib/data";
import { loadAndBuild } from "@/lib/reports/build";
import {
  DEFAULT_REPORT_OPTIONS,
  type ReportOptions,
} from "@/lib/reports/report";

export const metadata = {
  title: "Reports",
};

export const dynamic = "force-dynamic";

interface ReportsSearchParams {
  period?: string | string[];
  tiger?: string | string[];
  inc?: string | string[];
}

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

function parseOptions(params: ReportsSearchParams): ReportOptions {
  const periodRaw = Number(first(params.period));
  const periodDays = Number.isFinite(periodRaw) && periodRaw >= 0 ? periodRaw : DEFAULT_REPORT_OPTIONS.periodDays;
  const tigerId = first(params.tiger) ?? DEFAULT_REPORT_OPTIONS.tigerId;
  const inc = new Set((Array.isArray(params.inc) ? params.inc : first(params.inc)?.split(",")) ?? []);
  return {
    periodDays,
    tigerId,
    include: {
      occupancy: inc.size === 0 || inc.has("occupancy"),
      movements: inc.size === 0 || inc.has("movements"),
      alerts: inc.size === 0 || inc.has("alerts"),
      cameras: inc.size === 0 || inc.has("cameras"),
      quality: inc.size === 0 || inc.has("quality"),
    },
  };
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<ReportsSearchParams>;
}) {
  const params = await searchParams;
  const options = parseOptions(params);
  const [payload, tigers] = await Promise.all([
    loadAndBuild(options),
    store.tigers.list(),
  ]);

  return (
    <main className="mx-auto flex w-full max-w-[1000px] flex-1 flex-col gap-7 px-4 py-7 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
          Export Report
        </h1>
        <span className="rounded-full border border-warn/40 bg-warn/10 px-2.5 py-0.5 text-[11px] font-semibold text-warn">
          SIMULATED DEMONSTRATION
        </span>
      </div>

      <ReportForm
        payload={payload}
        tigers={tigers.map((t) => ({ id: t.id, name: t.name }))}
      />
    </main>
  );
}
