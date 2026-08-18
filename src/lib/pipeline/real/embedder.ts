/**
 * Real image embedder — DINOv2 (ViT-B/14) via transformers.js.
 *
 * This is the *real* model side of the identification stage. It takes
 * actual image pixels and produces a unit-norm embedding vector, which
 * the matching logic (src/lib/pipeline/real/match.ts) compares against
 * the tiger gallery with cosine similarity.
 *
 * DINOv2 is a self-supervised vision transformer whose features are
 * strong for fine-grained similarity (stripe patterns, etc.) out of the
 * box. DINOv2-Base has no pooled head, so we mean-pool the [CLS] + patch
 * tokens and L2-normalize — the standard DINOv2 image descriptor.
 *
 * The model weights are downloaded from the Hugging Face Hub on first
 * use (cached locally). Runtime: ONNX via onnxruntime-node, CPU.
 */
import { readFile } from "node:fs/promises";
import {
  pipeline,
  RawImage,
  type ImageFeatureExtractionPipeline,
} from "@huggingface/transformers";

export const DINOv2_BASE = "Xenova/dinov2-base";

/** Unit-norm embedding vector produced for one image. */
export interface ImageEmbedding {
  /** L2-normalized embedding (unit length → cosine == dot product). */
  vector: number[];
  /** Embedding dimension (768 for DINOv2-Base). */
  dim: number;
}

let cachedPipeline: Promise<ImageFeatureExtractionPipeline> | null = null;

/**
 * Load (once) and cache the image feature-extraction pipeline.
 * Model weights are fetched from the Hub on first call.
 */
export function getEmbedderPipeline(
  modelId: string = DINOv2_BASE,
): Promise<ImageFeatureExtractionPipeline> {
  if (!cachedPipeline) {
    cachedPipeline = pipeline("image-feature-extraction", modelId).catch((err) => {
      cachedPipeline = null; // allow retry after a failure
      throw new Error(
        `Failed to load image embedder "${modelId}". ` +
          `Check the network (weights are downloaded from huggingface.co on first use). ` +
          `Original error: ${(err as Error).message}`,
      );
    });
  }
  return cachedPipeline;
}

/** Reset the cached model — useful in tests / when switching models. */
export function resetEmbedderPipeline(): void {
  cachedPipeline = null;
}

async function toRawImage(input: string | Buffer): Promise<RawImage> {
  if (input instanceof Buffer) {
    return RawImage.fromBlob(new Blob([Uint8Array.from(input)]));
  }
  if (typeof input === "string" && /^https?:\/\//i.test(input)) {
    return RawImage.fromURL(input);
  }
  // Data URL (e.g. a tiger crop returned by the Python sidecar).
  if (typeof input === "string" && input.startsWith("data:image/")) {
    const comma = input.indexOf(",");
    const b64 = comma >= 0 ? input.slice(comma + 1) : input;
    return RawImage.fromBlob(new Blob([Uint8Array.from(Buffer.from(b64, "base64"))]));
  }
  // Local file path (Node runtime).
  const buffer = await readFile(input);
  return RawImage.fromBlob(new Blob([Uint8Array.from(buffer)]));
}

/**
 * Mean-pool a raw hidden-states tensor (dims [1, tokens, features]) into
 * a single unit-norm descriptor. DINOv2-Base emits [1, 257, 768].
 */
function meanPoolAndNormalize(data: Float32Array | number[], dims: number[]): number[] {
  const tokens = dims[dims.length - 2] ?? 1;
  const features = dims[dims.length - 1] ?? data.length;
  const pooled = new Array<number>(features).fill(0);
  for (let t = 0; t < tokens; t++) {
    const offset = t * features;
    for (let f = 0; f < features; f++) {
      pooled[f] += data[offset + f];
    }
  }
  for (let f = 0; f < features; f++) pooled[f] /= tokens;
  // L2 normalize → unit length, so cosine similarity == dot product.
  let norm = 0;
  for (const x of pooled) norm += x * x;
  norm = Math.sqrt(norm);
  return norm === 0 ? pooled : pooled.map((x) => x / norm);
}

/**
 * Embed a single image (URL, data URL, local file path, or raw buffer)
 * into a unit-norm DINOv2 descriptor.
 */
export async function embedImage(
  input: string | Buffer,
  modelId: string = DINOv2_BASE,
): Promise<ImageEmbedding> {
  const pipe = await getEmbedderPipeline(modelId);
  const raw = await toRawImage(input);
  const output = await pipe(raw);
  const vector = meanPoolAndNormalize(output.data as Float32Array, output.dims);
  return { vector, dim: vector.length };
}

/** Convenience: embed and print timing (CLI use). */
export async function embedImageTimed(
  input: string | Buffer,
  modelId: string = DINOv2_BASE,
): Promise<ImageEmbedding> {
  const startedAt = performance.now();
  const result = await embedImage(input, modelId);
  console.log(
    `  embedded ${typeof input === "string" ? input : "<buffer>"} ` +
      `(${result.dim}d) in ${(performance.now() - startedAt).toFixed(0)}ms`,
  );
  return result;
}
