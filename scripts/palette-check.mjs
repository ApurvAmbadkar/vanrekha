// One-off design check: verify the tiger palette is (a) distinguishable
// at a glance (min pairwise hue distance) and (b) legible both as light
// text on the dark surface and as dark text on the marker fill.

const DARK = [0x0b, 0x0f, 0x0d]; // --color-forest
const INK = [0xf1, 0xf4, 0xf2]; // --color-ink

function srgb(c) {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function luminance([r, g, b]) {
  return 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b);
}
function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
function hue(hex) {
  const [r, g, b] = hex.match(/[0-9a-f]{2}/gi).map((x) => parseInt(x, 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return h;
}
function hueDist(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

// Candidates — desaturated, mid-lightness, hues clear of the warm band
// (0–45°) where the warn/tiger/danger tokens live.
const CANDIDATES = [
  "#8f8a4d", // olive
  "#4f967f", // teal
  "#5490a4", // cyan-slate
  "#6b7bb0", // slate blue
  "#8f7bb4", // violet
  "#b06d88", // rose
];

console.log("candidate        L         vsDark  vsInk  hue");
for (const c of CANDIDATES) {
  const rgb = c.match(/[0-9a-f]{2}/gi).map((x) => parseInt(x, 16));
  const vsDark = contrast(rgb, DARK);
  const vsInk = contrast(rgb, INK);
  console.log(
    `${c}   ${luminance(rgb).toFixed(3)}   ${vsDark.toFixed(2)}   ${vsInk.toFixed(2)}   ${hue(c).toFixed(0)}°`,
  );
}

console.log("\npairwise hue distances (min should be >= 30°):");
const hues = CANDIDATES.map(hue);
let min = 360;
for (let i = 0; i < hues.length; i++) {
  for (let j = i + 1; j < hues.length; j++) {
    const d = hueDist(hues[i], hues[j]);
    min = Math.min(min, d);
    console.log(`  ${CANDIDATES[i]} vs ${CANDIDATES[j]}: ${d.toFixed(0)}°`);
  }
}
console.log(`\nmin pairwise hue distance: ${min.toFixed(0)}°`);
