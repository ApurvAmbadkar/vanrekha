import { ReviewQueue } from "@/components/review/ReviewQueue";
import { store } from "@/lib/data";

export default async function ReviewPage() {
  const [tigers, stations, observations, reviewHistory] = await Promise.all([
    store.tigers.list(),
    store.cameraStations.list(),
    store.observations.list(),
    store.reviews.list(),
  ]);

  const queue = observations
    .filter((o) => o.reviewRequired)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  // Records with an actual human decision — each keeps the AI's original
  // best match alongside the confirmed identity.
  const reviewed = observations
    .filter((o) => o.humanReviewed === true)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, 8);

  return (
    <main className="light mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 bg-forest px-4 py-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
          Review Queue
        </h1>
        <p className="mt-0.5 text-sm text-ink-muted">
          {queue.length} observation{queue.length === 1 ? "" : "s"} awaiting review
        </p>
      </div>

      <ReviewQueue
        observations={queue}
        reviewed={reviewed}
        reviewHistory={reviewHistory}
        tigers={tigers}
        stationsById={new Map(stations.map((s) => [s.id, s]))}
      />
    </main>
  );
}
