/**
 * RealAnimalDetector — real tiger-presence detection.
 *
 * Implements the `AnimalDetector` contract with a genuinely real model:
 * `onnx-community/animal_151_types_image_detection-ONNX`, a ViT-B/16
 * image classifier fine-tuned on 151 animal species (tiger is
 * `panthera-tigris`), running via transformers.js/ONNX in Node.
 *
 * Honest scope: this is a *classifier*, not a box detector — it answers
 * "is a tiger in this image?" with a confidence, but draws no bounding
 * box. It is most reliable when the tiger occupies a meaningful part of
 * the frame (typical camera-trap crops); distant/blurry tigers can be
 * missed. The verdict rule is rank-based (see presence.ts), tuned on
 * real photos: tiger photos put `panthera-tigris` top-1 at 0.08–0.20,
 * while deer/leopard/forest photos score it 0.000.
 */
import {
  pipeline,
  RawImage,
  type ImageClassificationPipeline,
} from "@huggingface/transformers";
import { readFile } from "node:fs/promises";
import type { CameraImage, DetectionResult } from "@/lib/types";
import type { AnimalDetector } from "../types";
import {
  classifyTigerPresence,
  DEFAULT_PRESENCE_THRESHOLDS,
  type Prediction,
  type PresenceResult,
  type PresenceThresholds,
} from "./presence";

export const TIGER_CLASSIFIER_MODEL =
  "onnx-community/animal_151_types_image_detection-ONNX";

/** Big-cat species the model knows (mapped to the contract's "leopard" bucket). */
const BIG_CAT_SPECIES = new Set([
  "panthera-pardus",
  "panthera-onca",
  "panthera-leo",
  "acinonyx-jubatus",
  "smilodon-populator",
  "neofelis-nebulosa",
  "puma-concolor",
]);

/** Deer-family species (mapped to the contract's "deer" bucket). */
const DEER_SPECIES = new Set([
  "rusa-unicolor",
  "alces-alces",
  "cervus-elaphus",
  "axis-axis",
  "muntiacus-reevesi",
  "elaphurus-davidianus",
  "rangifer-tarandus",
  "capreolus-capreolus",
  "dama-dama",
  "odocoileus-virginianus",
]);

/** Classify a single image (URL, path, or buffer) → top-k predictions. */
export type ClassifierFn = (input: string | Buffer) => Promise<Prediction[]>;

export interface AnimalDetectorOptions {
  /** Inject for tests; defaults to the real ViT classifier. */
  classify?: ClassifierFn;
  thresholds?: PresenceThresholds;
  /** How many predictions to request from the model. */
  topK?: number;
  log?: (message: string) => void;
}

export interface DetectionWithPresence {
  detection: DetectionResult;
  presence: PresenceResult;
}

function mapLabelToSpecies(label: string): DetectionResult["species"] {
  if (label === "panthera-tigris") return "tiger";
  if (BIG_CAT_SPECIES.has(label)) return "leopard";
  if (DEER_SPECIES.has(label)) return "deer";
  return "other";
}

let cachedClassifier: Promise<ImageClassificationPipeline> | null = null;

function getClassifierPipeline(
  modelId: string = TIGER_CLASSIFIER_MODEL,
): Promise<ImageClassificationPipeline> {
  if (!cachedClassifier) {
    cachedClassifier = pipeline("image-classification", modelId).catch((err) => {
      cachedClassifier = null;
      throw new Error(
        `Failed to load tiger classifier "${modelId}". ` +
          `Check the network (weights are downloaded from huggingface.co on first use). ` +
          `Original error: ${(err as Error).message}`,
      );
    });
  }
  return cachedClassifier;
}

async function toRawImage(input: string | Buffer): Promise<RawImage> {
  if (input instanceof Buffer) {
    return RawImage.fromBlob(new Blob([Uint8Array.from(input)]));
  }
  if (typeof input === "string" && /^https?:\/\//i.test(input)) {
    return RawImage.fromURL(input);
  }
  const buffer = await readFile(input);
  return RawImage.fromBlob(new Blob([Uint8Array.from(buffer)]));
}

export class RealAnimalDetector implements AnimalDetector {
  private readonly classify: ClassifierFn;
  private readonly thresholds: PresenceThresholds;
  private readonly topK: number;
  private readonly log: (message: string) => void;

  constructor(options: AnimalDetectorOptions = {}) {
    this.classify = options.classify ?? this.defaultClassify;
    this.thresholds = options.thresholds ?? DEFAULT_PRESENCE_THRESHOLDS;
    this.topK = options.topK ?? 5;
    this.log = options.log ?? ((m) => console.log(`[real-detector] ${m}`));
  }

  private defaultClassify: ClassifierFn = async (input) => {
    const classifier = await getClassifierPipeline();
    const raw = await toRawImage(input);
    const out = (await classifier(raw, { top_k: this.topK })) as Prediction[];
    return out;
  };

  /** Run the full presence analysis on one image. */
  async analyze(input: string | Buffer): Promise<PresenceResult> {
    const top = await this.classify(input);
    return classifyTigerPresence(top, this.thresholds);
  }

  /** Contract method: detect across a batch of images. */
  async detect(images: CameraImage[]): Promise<DetectionResult[]> {
    const results: DetectionResult[] = [];
    for (const image of images) {
      try {
        const presence = await this.analyze(image.path);
        results.push(this.presenceToDetection(presence, image.id));
      } catch (err) {
        this.log(`Skipping ${image.id}: ${(err as Error).message}`);
      }
    }
    return results;
  }

  /** Rich variant the UI uses: detection + full presence detail. */
  async detectWithPresence(images: CameraImage[]): Promise<DetectionWithPresence[]> {
    const results: DetectionWithPresence[] = [];
    for (const image of images) {
      try {
        const presence = await this.analyze(image.path);
        const detection = this.presenceToDetection(presence, image.id);
        results.push({ detection, presence });
      } catch (err) {
        this.log(`Skipping ${image.id}: ${(err as Error).message}`);
      }
    }
    return results;
  }

  private presenceToDetection(presence: PresenceResult, imageId: string): DetectionResult {
    const top1 = presence.top[0];
    const species = mapLabelToSpecies(top1?.label ?? "other");
    return {
      imageId,
      species,
      confidence:
        species === "tiger" ? presence.tigerScore : (top1?.score ?? 0),
    };
  }
}
