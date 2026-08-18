import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";

/**
 * Serves the bundled demo photos (data/gallery + data/queries) to the
 * browser so batch results and the verify grid can show REAL frames.
 *
 * Strict allowlist — a file name maps to a fixed path; there is no way
 * to address arbitrary files (no traversal, no user input in paths).
 * Same-origin, so it still works fully offline.
 *
 * Photos are Wikimedia Commons stand-ins for demo purposes — attributed
 * in data/gallery/README.md.
 */
const FILES: Record<string, string> = {
  "raj.jpg": "data/gallery/T-001/raj.jpg",
  "maya.jpg": "data/gallery/T-002/maya.jpg",
  "bheem.jpg": "data/gallery/T-003/bheem.jpg",
  "kali.jpg": "data/gallery/T-004/kali.jpg",
  "query-self-t001.jpg": "data/queries/query-self-t001.jpg",
  "query-unknown-swimming.jpg": "data/queries/query-unknown-swimming.jpg",
  "query-unknown-portrait.jpg": "data/queries/query-unknown-portrait.jpg",
  "negative-deer.jpg": "data/queries/negative-deer.jpg",
  "negative-leopard.jpg": "data/queries/negative-leopard.jpg",
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
): Promise<NextResponse> {
  const { file } = await params;
  const path = FILES[file];
  if (!path) {
    return new NextResponse("Unknown frame", { status: 404 });
  }
  try {
    const buffer = await readFile(join(process.cwd(), path));
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "public, max-age=86400, immutable",
      },
    });
  } catch {
    return new NextResponse("Frame unavailable", { status: 404 });
  }
}
