"use client";

import dynamic from "next/dynamic";
import type { ForestMapProps } from "./ForestMap";

// Leaflet needs a browser (window) at module load, so the map is only
// mounted on the client. The loader keeps the rest of the app server-safe.
const ForestMap = dynamic(() => import("./ForestMap").then((m) => m.ForestMap), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-forest text-sm text-ink-faint">
      Loading map…
    </div>
  ),
});

export function ForestMapLoader(props: ForestMapProps) {
  return <ForestMap {...props} />;
}
