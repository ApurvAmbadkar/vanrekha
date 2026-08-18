import TigerPresencePanel from "@/components/detect/TigerPresencePanel";
import { store } from "@/lib/data";

export const metadata = {
  title: "Camera Trap Analysis",
};

export const dynamic = "force-dynamic";

export default async function AnalyzePage() {
  const [stations, tigers] = await Promise.all([
    store.cameraStations.list(),
    store.tigers.list(),
  ]);

  return (
    <main className="light mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-7 bg-forest px-4 py-7 sm:px-6 lg:px-8">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
          Camera Trap Analysis
        </h1>
        <p className="mt-0.5 text-sm text-ink-muted">
          Upload a camera-trap image to detect and analyze tiger presence.
        </p>
      </div>

      <TigerPresencePanel stations={stations} tigers={tigers} />
    </main>
  );
}
