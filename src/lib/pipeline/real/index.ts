/**
 * Real-model pipeline composition (Part: real identifier).
 *
 * `RealTigerEmbeddingModel` implements the same `TigerIdentifier`
 * contract as any other implementation, so it drops into any engine
 * that accepts the interface:
 *
 *   engine({
 *     identifier: new RealTigerEmbeddingModel({ gallery }),
 *   })
 *
 * `createRealIdentifier` is a convenience that builds one over a seeded
 * gallery file (data/gallery.json, produced by seed:gallery).
 */
import { resolve } from "node:path";
import { loadGalleryFromFile, galleryToMap } from "./gallery";
import { RealTigerEmbeddingModel, type RealIdentifierOptions } from "./tiger-embedding-model";

export * from "./embedder";
export * from "./gallery";
export * from "./gallery-store";
export * from "./match";
export * from "./blank-filter";
export * from "./stripe-signature";
export * from "./enrollment";
export * from "./intake-hygiene";
export * from "./privacy";
export { RealTigerEmbeddingModel } from "./tiger-embedding-model";
export type { RealIdentifierOptions } from "./tiger-embedding-model";

/** Default gallery file (data/gallery.json, produced by seed:gallery). */
export const DEFAULT_GALLERY_FILE = resolve(process.cwd(), "data/gallery.json");

/**
 * Build a RealTigerEmbeddingModel from a gallery JSON file.
 * Throws a helpful error when the gallery hasn't been seeded yet.
 */
export async function createRealIdentifier(
  options: Partial<RealIdentifierOptions> & { galleryFile?: string } = {},
): Promise<RealTigerEmbeddingModel> {
  const file = options.galleryFile ?? process.env.GALLERY_FILE ?? DEFAULT_GALLERY_FILE;
  let gallery;
  try {
    gallery = await loadGalleryFromFile(file);
  } catch (err) {
    throw new Error(
      `Real identifier needs a seeded gallery, but "${file}" could not be loaded. ` +
        `Run \`npm run seed:gallery\` after dropping photos into data/gallery/<TIGER_ID>/ ` +
        `(see data/gallery/README.md). Original error: ${(err as Error).message}`,
    );
  }
  return new RealTigerEmbeddingModel({
    ...options,
    gallery: galleryToMap(gallery),
  });
}
