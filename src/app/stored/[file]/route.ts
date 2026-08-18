import { NextResponse } from "next/server";
import { loadImageBytes, isSafeStoredFileName } from "@/lib/batch/image-store";

/**
 * Serves REAL persisted images (data/images/) back to the browser so the
 * review screen can reopen the original frame after processing.
 *
 * Strict allowlist: the file name must match the content-hash image-id
 * pattern (IMG-<12 HEX>.<jpg|png|webp>) — no traversal, no arbitrary
 * files. Same-origin, local disk: fully offline.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
): Promise<NextResponse> {
  const { file } = await params;
  if (!isSafeStoredFileName(file)) {
    return new NextResponse("Unknown image", { status: 404 });
  }
  const buffer = await loadImageBytes(file);
  if (!buffer) {
    return new NextResponse("Image unavailable", { status: 404 });
  }
  const type = file.endsWith(".png") ? "image/png" : file.endsWith(".webp") ? "image/webp" : "image/jpeg";
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": type,
      "Cache-Control": "public, max-age=86400, immutable",
    },
  });
}
