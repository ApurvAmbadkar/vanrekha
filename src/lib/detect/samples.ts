/**
 * Sample photos bundled for quick testing of the real tiger-presence
 * detector. These are real images (Wikimedia Commons, see
 * data/gallery/README.md) run through the real model — not simulated.
 * Kept out of the "use server" actions file so client components can
 * import them.
 */
export interface SamplePhoto {
  id: string;
  label: string;
  fileName: string;
}

export const SAMPLE_PHOTOS: SamplePhoto[] = [
  { id: "tiger", label: "Sample: tiger", fileName: "query-self-t001.jpg" },
  { id: "tiger2", label: "Sample: tiger (swimming)", fileName: "query-unknown-swimming.jpg" },
  { id: "deer", label: "Sample: deer (negative)", fileName: "negative-deer.jpg" },
  { id: "leopard", label: "Sample: leopard (negative)", fileName: "negative-leopard.jpg" },
];
