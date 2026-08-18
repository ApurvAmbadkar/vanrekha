import BatchPanel from "@/components/batch/BatchPanel";
import { listBatchRuns } from "@/lib/batch/history";
import { store } from "@/lib/data";

export const metadata = {
  title: "Processing Run",
};

export const dynamic = "force-dynamic";

export default async function BatchPage() {
  const [history, stations] = await Promise.all([
    listBatchRuns(),
    store.cameraStations.list(),
  ]);
  return (
    <main className="light mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-7 bg-forest px-4 py-7 sm:px-6 lg:px-8">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
          Processing Run
        </h1>
      </div>

      <BatchPanel initialHistory={history} initialStations={stations} />
    </main>
  );
}
