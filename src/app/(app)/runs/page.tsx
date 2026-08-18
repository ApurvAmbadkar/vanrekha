import ProcessingRuns from "@/components/batch/ProcessingRuns";
import { getBatchHistory, getRealBatchRuns } from "@/app/actions";

export const metadata = {
  title: "Processing Runs",
};

export const dynamic = "force-dynamic";

export default async function RunsPage() {
  const [runs, persisted] = await Promise.all([
    getBatchHistory(),
    // Rich persisted detail for REAL runs (recorded counters — never
    // extrapolated). Demo runs show only what their simulation recorded.
    getRealBatchRuns().catch(() => []),
  ]);
  const realDetails: Record<string, (typeof persisted)[number]> = {};
  for (const r of persisted) realDetails[r.batchId] = r;

  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-7 px-4 py-7 sm:px-6 lg:px-8">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
          Processing Runs
        </h1>
      </div>

      <ProcessingRuns initialRuns={runs} realDetails={realDetails} />
    </main>
  );
}
