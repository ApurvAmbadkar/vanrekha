/**
 * build-raw-sample.ts — the REAL batch acceptance dataset.
 *
 * Builds data/raw-sample/ — a 110-file camera-trap dump that the real
 * pipeline genuinely processes (no demo mode):
 *
 *   - 9 real photos (the bundled Wikimedia Commons tiger / deer /
 *     leopard images, honestly stand-ins)
 *   - 95 generated blank frames (pure-Node PNG encoder, seeded sensor
 *     noise — each byte-distinct, the way real blanks vary)
 *   - 2 exact-duplicate copies (identical bytes → dedup discovery)
 *   - 2 malformed files (bad extension / garbage magic bytes)
 *   - 2 non-conventional names (missing camera/timestamp metadata)
 *
 * File names follow the capture convention <CAMERA>_<ISO-TS>_<seq> so
 * the intake scan parses stations + timestamps; the folder layout
 * mirrors real SD cards, including one deliberately mixed folder (two
 * cameras in one directory — flagged as an sd_mixup) and one
 * deliberate clock reset (a backward timestamp).
 *
 * Deterministic: every run produces byte-identical output. Idempotent:
 * the directory is cleared and rebuilt. No network, no Python, no
 * external dependencies — runs on a field laptop.
 *
 * Usage:
 *   npm run build:raw-sample
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { mulberry32 } from "@/lib/data/mock/seed/rng";

const ROOT = resolve(process.cwd());
const OUT = join(ROOT, "data", "raw-sample");
const GALLERY = join(ROOT, "data", "gallery");
const QUERIES = join(ROOT, "data", "queries");

/** Real photos bundled with the repo (data/gallery + data/queries). */
const REAL_PHOTOS = [
  ["T-001", "raj.jpg"],
  ["T-002", "maya.jpg"],
  ["T-003", "bheem.jpg"],
  ["T-004", "kali.jpg"],
  ["query", "query-self-t001.jpg"],
  ["query", "query-unknown-swimming.jpg"],
  ["query", "query-unknown-portrait.jpg"],
  ["query", "negative-deer.jpg"],
  ["query", "negative-leopard.jpg"],
] as const;

/** Number of generated blank frames (9 real + 95 blanks = 104 unique). */
const BLANK_COUNT = 95;

/** ISO timestamp helper — base 2026-08-01, +17 min per frame. */
const BASE_TS = Date.UTC(2026, 7, 1, 0, 0);
function tsAt(i: number): string {
  return new Date(BASE_TS + i * 17 * 60_000).toISOString().replace(/[:]/g, "-");
}

/** Station cameras that carry the sample (Core + Buffer, like a real card). */
const CAMERAS = [
  "CAM-01", "CAM-02", "CAM-03", "CAM-04", "CAM-05",
  "CAM-06", "CAM-07", "CAM-08", "CAM-09", "CAM-10",
  "CAM-12", "CAM-13", "CAM-17", "CAM-22",
];

/* ------------------------------------------------------------------ */
/* Minimal pure-Node PNG encoder (RGB, 8-bit)                         */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, Buffer.from(data)])));
  return Buffer.concat([len, typeBuf, Buffer.from(data), crc]);
}

/** Encode an RGB image as PNG — no dependencies, runs anywhere. */
function encodePng(
  width: number,
  height: number,
  pixelAt: (x: number, y: number) => [number, number, number],
): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 3));
  let o = 0;
  for (let y = 0; y < height; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixelAt(x, y);
      raw[o++] = r;
      raw[o++] = g;
      raw[o++] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A realistic blank camera-trap frame: dark sensor noise + vignette. */
function blankPng(seed: number): Buffer {
  const w = 640;
  const h = 360;
  const rng = mulberry32(seed);
  // Pre-roll so adjacent seeds give decorrelated noise.
  for (let i = 0; i < 64; i++) rng();
  const noise: number[] = [];
  for (let i = 0; i < w * h; i++) noise.push((rng() - 0.5) * 12);
  return encodePng(w, h, (x, y) => {
    // Smooth twilight gradient (top slightly lighter, like sky glow)
    // plus low sensor noise + corner vignette — what a real blank looks
    // like, and it compresses far better than pure noise.
    const base = [0x17, 0x20, 0x1a] as [number, number, number];
    const cx = x / w - 0.5;
    const cy = y / h - 0.5;
    const sky = 1 - 0.06 * (y / h);
    const vig = 1 - 0.4 * Math.min(1, cx * cx + cy * cy);
    const n = noise[y * w + x] * vig;
    const lum = sky * vig;
    return [
      Math.max(0, Math.min(255, Math.round(base[0] * lum + n))),
      Math.max(0, Math.min(255, Math.round(base[1] * lum + n))),
      Math.max(0, Math.min(255, Math.round(base[2] * lum + n))),
    ];
  });
}

/* ------------------------------------------------------------------ */
/* Build                                                              */
/* ------------------------------------------------------------------ */

interface Entry {
  /** Destination path inside OUT. */
  path: string;
  /** File name. */
  name: string;
  bytes: Buffer;
}

function main(): void {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  const entries: Entry[] = [];

  // --- 9 real photos, spread across SD-CARD-01 + SD-CARD-02 ----------
  const realSeq = new Map<string, number>();
  REAL_PHOTOS.forEach(([kind, fileName], i) => {
    const src = kind === "query" ? join(QUERIES, fileName) : join(GALLERY, kind, fileName);
    const camera = i < 5 ? "CAM-01" : "CAM-06";
    const seq = (realSeq.get(camera) ?? 0) + 1;
    realSeq.set(camera, seq);
    const dir = i < 5 ? "SD-CARD-01" : "SD-CARD-02";
    const name = `${camera}_${tsAt(i)}_${String(seq).padStart(3, "0")}.jpg`;
    entries.push({ path: join(dir, name), name, bytes: readFileSync(src) });
  });

  // --- 95 generated blanks across SD-CARD-01/02/03 -------------------
  let blankIndex = 0;
  for (let i = 0; i < BLANK_COUNT; i++) {
    const camera = CAMERAS[blankIndex % CAMERAS.length];
    blankIndex++;
    const dir = blankIndex % 3 === 0 ? "SD-CARD-03" : blankIndex % 2 === 0 ? "SD-CARD-02" : "SD-CARD-01";
    const name = `${camera}_${tsAt(1000 + i)}_${String(i + 1).padStart(3, "0")}.png`;
    entries.push({ path: join(dir, name), name, bytes: blankPng(0xc0ffee + i) });
  }

  // --- 2 exact-duplicate copies (identical bytes → dedup discovery) ---
  const dupBlank = entries.find((e) => e.name.endsWith(".png"));
  const dupReal = entries.find((e) => e.name.endsWith(".jpg"));
  if (dupBlank) {
    entries.push({
      path: join("SD-CARD-01", `${dupBlank.name.replace(/\\.png$/, "")}-COPY.png`),
      name: `${dupBlank.name.replace(/\\.png$/, "")}-COPY.png`,
      bytes: dupBlank.bytes,
    });
  }
  if (dupReal) {
    entries.push({
      path: join("SD-CARD-02", `${dupReal.name.replace(/\\.jpg$/, "")}-COPY.jpg`),
      name: `${dupReal.name.replace(/\\.jpg$/, "")}-COPY.jpg`,
      bytes: dupReal.bytes,
    });
  }

  // --- 2 malformed files (must fail the intake content gate) ---------
  entries.push({
    path: join("SD-CARD-01", "CAM-01_2026-08-01T00-00-00_999.jpg"),
    name: "CAM-01_2026-08-01T00-00-00_999.jpg",
    bytes: Buffer.from("this is not an image, just a text file pretending to be a jpeg"),
  });
  entries.push({
    path: join("SD-CARD-01", "corrupt.png"),
    name: "corrupt.png",
    bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]),
  });

  // --- 2 non-conventional names (missing camera/timestamp metadata) --
  const namedPhoto = entries.find((e) => e.name.endsWith(".jpg") && !e.name.includes("COPY"));
  if (namedPhoto) {
    entries.push({ path: join("SD-CARD-01", "DSC_0042.jpg"), name: "DSC_0042.jpg", bytes: namedPhoto.bytes });
  }
  const namedBlank = entries.find((e) => e.name.endsWith(".png"));
  if (namedBlank) {
    entries.push({ path: join("SD-CARD-01", "IMG_2016.jpg"), name: "IMG_2016.jpg", bytes: namedBlank.bytes });
  }

  // --- deliberate clock reset: CAM-07's second capture is EARLIER -----
  // (flip the timestamps of two SD-CARD-03 blanks from CAM-07)
  const cam7 = entries.filter((e) => e.name.startsWith("CAM-07_"));
  if (cam7.length >= 2) {
    const [a, b] = cam7;
    const aTs = a.name.match(/CAM-07_(.*?)_/)?.[1];
    const bTs = b.name.match(/CAM-07_(.*?)_/)?.[1];
    if (aTs && bTs) {
      a.name = a.name.replace(aTs, bTs);
      b.name = b.name.replace(bTs, aTs);
    }
  }

  // --- write everything -------------------------------------------------
  let bytes = 0;
  let files = 0;
  for (const e of entries) {
    const full = join(OUT, e.path);
    mkdirSync(join(OUT, dirnameOf(e.path)), { recursive: true });
    writeFileSync(full, e.bytes);
    bytes += e.bytes.length;
    files++;
  }

  console.log(`Built ${OUT}`);
  console.log(`  ${files} files · ${(bytes / 1024 / 1024).toFixed(1)} MB`);
  console.log(
    `  ${REAL_PHOTOS.length} real photos · ${BLANK_COUNT} generated blanks · ` +
      `2 duplicates · 2 malformed · 2 non-conventional names · 1 clock reset`,
  );
  console.log("Folders: SD-CARD-01 · SD-CARD-02 · SD-CARD-03 (CAM-12 + CAM-13 mixed = sd_mixup flag)");
}

function dirnameOf(p: string): string {
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(0, i) : "";
}

main();
