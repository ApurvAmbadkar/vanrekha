/**
 * RealTigerEmbeddingModel — the production-grade TigerIdentifier.
 *
 * Implements the `TigerIdentifier` contract and does real work on real
 * pixels:
 *
 *   1. Load each tiger detection's image (from CameraImage.path)
 *   2. Embed it with DINOv2 (src/lib/pipeline/real/embedder.ts)
 *   3. Match against the enrolled gallery with cosine similarity
 *      (src/lib/pipeline/real/match.ts)
 *
 * It accepts the same inputs as any `TigerIdentifier`, so it drops into
 * an engine that expects the interface:
 *
 *   engine({
 *     identifier: new RealTigerEmbeddingModel(...),
 *   })
 *
 * Honest limits: without fine-tuning on labeled stripe photos, DINOv2
 * features approximate individual identity; accuracy depends on how
 * similar gallery and query photos are. Calibrate MATCH/REVIEW
 * thresholds on your own data (see CALIBRATION notes in README).
 */
import type {
  CameraImage,
  DetectionResult,
  IdentificationResult,
} from "@/lib/types";
import type { TigerIdentifier } from "../types";
import type { ImageEmbedding } from "./embedder";
import { embedImage } from "./embedder";
import { galleryToMap, type Gallery, type GalleryMap } from "./gallery";
import type { GalleryStore } from "./gallery-store";
import { applyEnrollment, planEnrollment } from "./enrollment";
import {
  DEFAULT_MATCH_THRESHOLDS,
  matchEmbedding,
  type MatchThresholds,
} from "./match";
import {
  stripeSignatureFromFile,
  type StripeSignature,
} from "./stripe-signature";

export interface RealIdentifierOptions {
  /** Enrolled reference embeddings per tiger. */
  gallery: Gallery | GalleryMap;
  /** How to embed query images (defaults to DINOv2 via transformers.js). */
  embedder?: ImageEmbedder;
  /** Cosine thresholds; default to DINOv2 starting points. */
  thresholds?: MatchThresholds;
  /**
   * Stripe-pattern extraction for the enrollment gate (defaults to the
   * real pixel extractor on file paths).
   */
  stripe?: (input: string | Buffer) => Promise<StripeSignature | null>;
  /**
   * Grow the catalogue: confident matches strengthen the tiger's
   * reference embedding, and confident new individuals are auto-enrolled
   * with a fresh ID (stripe gate required). Off by default — the app's
   * interactive flow keeps identity a human decision; batch/CLI paths
   * opt in.
   */
  autoEnroll?: boolean;
  /** Persist the grown gallery here after each identify() run. */
  persist?: GalleryStore;
  /** Optional logger (defaults to console). */
  log?: (message: string) => void;
}

/** Minimal embedder contract so tests can inject a fake. */
export type ImageEmbedder = (input: string | Buffer) => Promise<ImageEmbedding>;

type EmbedderInput = Parameters<ImageEmbedder>[0];

const DEFAULT_STRIPE_EXTRACTOR = async (
  input: string | Buffer,
): Promise<StripeSignature | null> => {
  if (typeof input !== "string") return null;
  try {
    return await stripeSignatureFromFile(input);
  } catch {
    return null;
  }
};

export class RealTigerEmbeddingModel implements TigerIdentifier {
  private readonly gallery: GalleryMap;
  private readonly embedder: ImageEmbedder;
  private readonly thresholds: MatchThresholds;
  private readonly stripe: (input: string | Buffer) => Promise<StripeSignature | null>;
  private readonly autoEnroll: boolean;
  private readonly persist: GalleryStore | undefined;
  private readonly log: (message: string) => void;

  constructor(options: RealIdentifierOptions) {
    this.gallery =
      options.gallery instanceof Map ? options.gallery : galleryToMap(options.gallery);
    this.embedder =
      options.embedder ?? ((input: EmbedderInput) => embedImage(input));
    this.thresholds = options.thresholds ?? DEFAULT_MATCH_THRESHOLDS;
    this.stripe = options.stripe ?? DEFAULT_STRIPE_EXTRACTOR;
    this.autoEnroll = options.autoEnroll ?? false;
    this.persist = options.persist;
    this.log = options.log ?? ((m) => console.log(`[real-identifier] ${m}`));
  }

  get gallerySize(): number {
    return this.gallery.size;
  }

  async identify(
    images: CameraImage[],
    detections: DetectionResult[],
  ): Promise<IdentificationResult[]> {
    if (this.gallery.size === 0) {
      this.log(
        "Gallery is empty — every detection will be treated as a new individual. " +
          "Seed a gallery first: `npm run seed:gallery` (see data/gallery/README.md).",
      );
    }

    const results: IdentificationResult[] = [];
    const stripeCache = new Map<string, StripeSignature | null>();
    let galleryGrew = false;

    for (const detection of detections) {
      if (detection.species !== "tiger") continue;
      const image = images.find((i) => i.id === detection.imageId);
      if (!image) continue;

      let embedding: ImageEmbedding;
      try {
        embedding = await this.embedder(image.path);
      } catch (err) {
        this.log(
          `Skipping ${image.id}: could not embed "${image.path}" — ${(err as Error).message}`,
        );
        continue;
      }

      const decision = matchEmbedding(embedding.vector, this.gallery, this.thresholds);
      const result: IdentificationResult = {
        imageId: detection.imageId,
        tigerId: decision.tigerId,
        confidence: decision.confidence,
        embedding: embedding.vector,
        reviewRequired: decision.reviewRequired,
      };

      if (this.autoEnroll) {
        if (!stripeCache.has(image.path)) {
          stripeCache.set(image.path, await this.stripe(image.path));
        }
        const stripe = stripeCache.get(image.path) ?? null;
        const action = planEnrollment({
          tigerId: decision.tigerId,
          confidence: decision.confidence,
          reviewRequired: decision.reviewRequired,
          stripe,
          knownTigerIds: [...this.gallery.keys()],
        });
        const { gallery } = applyEnrollment(
          [...this.gallery.entries()].map(([tigerId, e]) => ({
            tigerId,
            embedding: e,
            sources: [],
            createdAt: "",
          })),
          { action, embedding: embedding.vector, source: image.path },
        );
        if (action.type !== "defer") {
          galleryGrew = true;
          this.gallery.clear();
          for (const entry of gallery) this.gallery.set(entry.tigerId, entry.embedding);
          if (action.type === "enroll") {
            result.newTigerId = action.newTigerId;
            this.log(`${image.id}: enrolled new individual ${action.newTigerId}`);
          } else {
            this.log(`${image.id}: strengthened reference for ${action.tigerId}`);
          }
        }
      }

      results.push(result);
    }

    if (galleryGrew && this.persist) {
      const gallery: Gallery = [...this.gallery.entries()].map(([tigerId, e]) => ({
        tigerId,
        embedding: e,
        sources: [],
        createdAt: "",
      }));
      await this.persist.save(gallery).catch((err) => {
        this.log(`Failed to persist grown gallery: ${(err as Error).message}`);
      });
    }

    return results;
  }
}
