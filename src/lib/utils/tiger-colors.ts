/**
 * Per-tiger accent colors, kept in sync across map markers, portraits and
 * cards.
 *
 * Hand-tuned to live in the same world as the base tokens (--color-accent
 * #6faf7b, --color-warn #d9a441, --color-tiger #d9822b, --color-danger
 * #c95c5c): similarly desaturated, mid-lightness, and spread around the
 * hue wheel. Verified computationally (scripts/palette-check.mjs):
 *
 *   - min pairwise hue distance 31° → distinguishable at a glance
 *   - every color ≥ 4.67:1 against the #0b0f0d page background → legible
 *     as badge text on the dark surfaces
 *
 * Hues deliberately avoid the 0–45° warm band where the warn / tiger /
 * danger tokens live.
 */
export const TIGER_COLORS = [
  "#8f8a4d", // olive
  "#4f967f", // teal
  "#5490a4", // cyan-slate
  "#6b7bb0", // slate blue
  "#8f7bb4", // violet
  "#b06d88", // rose
];

/** Deterministic color for the tiger at `index` (tigers are sorted consistently). */
export function tigerColor(index: number): string {
  const i = ((index % TIGER_COLORS.length) + TIGER_COLORS.length) % TIGER_COLORS.length;
  return TIGER_COLORS[i];
}
