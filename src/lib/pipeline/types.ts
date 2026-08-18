import type {
  CameraImage,
  DetectionResult,
  FilterResult,
  IdentificationResult,
  ProcessingRun,
} from "@/lib/types";

/**
 * AI pipeline stage contracts.
 *
 * Real models implement these interfaces (see src/lib/pipeline/real/):
 * YOLO-based detection, embedding-based identification. Anything built
 * against the interface works with any implementation, so the rest of
 * the app never knows which engine is running.
 */

/** Stage 1–2: decide whether an image is blank and should be quarantined. */
export interface ImageFilter {
  filter(images: CameraImage[]): Promise<FilterResult[]>;
}

/** Stage 3: detect animals in a filtered image and classify species. */
export interface AnimalDetector {
  detect(images: CameraImage[]): Promise<DetectionResult[]>;
}

/** Stage 4: identify the individual tiger from its stripe pattern. */
export interface TigerIdentifier {
  identify(
    images: CameraImage[],
    detection: DetectionResult[],
  ): Promise<IdentificationResult[]>;
}

/** The complete processing engine, one stage after another. */
export interface ProcessingEngine {
  run(images: CameraImage[]): Promise<ProcessingRun>;
}
