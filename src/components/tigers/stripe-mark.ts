import { mulberry32 } from "@/lib/utils/rng";

/**
 * Generative "stripe identity mark" — the product's core idea (individual
 * tigers identified by stripe pattern) turned into a deterministic avatar.
 *
 * The tiger's ID is hashed to a seed and fed through the same mulberry32
 * PRNG the rest of the app uses for deterministic demo data — no new
 * random source. Same ID → same mark, every build.
 */

export interface Stripe {
  /** SVG path `d` — a flowing curved stroke. */
  d: string;
  width: number;
  opacity: number;
}

/** FNV-1a 32-bit string hash → integer seed for mulberry32. */
export function hashSeed(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Seeded stripe layout for a tiger ID: a short "forehead" cluster of
 * curved strokes plus a set of flowing horizontal bands, each with its
 * own curvature, width and opacity. Everything derives from the seed.
 */
export function generateStripes(tigerId: string): Stripe[] {
  const rng = mulberry32(hashSeed(tigerId));
  const stripes: Stripe[] = [];

  // Forehead cluster — short curved strokes near the top.
  const cluster = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < cluster; i++) {
    const x = 92 + rng() * 56;
    const y = 46 + rng() * 26;
    const len = 14 + rng() * 18;
    const sway = (rng() - 0.5) * 16;
    stripes.push({
      d: `M ${x} ${y} Q ${x + sway} ${y + len / 2} ${x + sway * 0.6} ${y + len}`,
      width: 3 + rng() * 3.5,
      opacity: 0.55 + rng() * 0.4,
    });
  }

  // Flowing horizontal bands — the identity-defining pattern.
  const bands = 8 + Math.floor(rng() * 4);
  for (let i = 0; i < bands; i++) {
    const y = 42 + rng() * 146;
    const c1 = 96 + (rng() - 0.5) * 56;
    const c2 = 138 + (rng() - 0.5) * 56;
    const d1 = (rng() - 0.5) * 26;
    const d2 = (rng() - 0.5) * 26;
    const d3 = (rng() - 0.5) * 24;
    stripes.push({
      d: `M 26 ${y + d3} C ${c1} ${y + d1}, ${c2} ${y + d2}, 214 ${y + d3}`,
      width: 2.5 + rng() * 5,
      opacity: 0.38 + rng() * 0.5,
    });
  }

  return stripes;
}

/** Full SVG document for the mark — shared by the React portrait and the
 *  Leaflet divIcon avatars (as a data URL). */
export function buildStripeSvg(
  tigerId: string,
  color: string,
  opts: { label?: boolean } = {},
): string {
  const { label = true } = opts;
  const stripes = generateStripes(tigerId);
  const paths = stripes
    .map(
      (s) =>
        `<path d="${s.d}" fill="none" stroke="${color}" stroke-width="${s.width.toFixed(1)}" stroke-linecap="round" opacity="${s.opacity.toFixed(2)}"/>`,
    )
    .join("");

  const text = label
    ? `<text x="120" y="223" text-anchor="middle" font-size="20" font-weight="700" fill="#f1f4f2" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">${tigerId}</text>` +
      `<text x="120" y="234" text-anchor="middle" font-size="7.5" letter-spacing="0.14em" fill="#5f6b64" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">GENERATED MARK · NOT A PHOTO</text>`
    : "";

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">` +
    `<defs><radialGradient id="g" cx="50%" cy="42%" r="72%">` +
    `<stop offset="0%" stop-color="${color}" stop-opacity="0.28"/>` +
    `<stop offset="100%" stop-color="${color}" stop-opacity="0.05"/>` +
    `</radialGradient></defs>` +
    `<rect x="6" y="6" width="228" height="228" rx="54" fill="#121a15"/>` +
    `<rect x="6" y="6" width="228" height="228" rx="54" fill="url(#g)"/>` +
    `<rect x="6" y="6" width="228" height="228" rx="54" fill="none" stroke="#24302a" stroke-width="1.5"/>` +
    `<circle cx="120" cy="112" r="88" fill="none" stroke="${color}" stroke-opacity="0.14" stroke-width="1" stroke-dasharray="2 5"/>` +
    paths +
    text +
    `</svg>`
  );
}

/** Data URL for use in <img> and Leaflet divIcon HTML. */
export function stripeMarkDataUrl(
  tigerId: string,
  color: string,
  opts?: { label?: boolean },
): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildStripeSvg(tigerId, color, opts))}`;
}
