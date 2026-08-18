import type { DataStore } from "@/lib/data/types";
import { MovementAnomalyEngine } from "./engine";
import { readAnomalyConfigFromEnv } from "./config";

export * from "./types";
export { detectAnomalies, MovementAnomalyEngine } from "./engine";
export {
  DEFAULT_ANOMALY_CONFIG,
  readAnomalyConfigFromEnv,
  type AnomalyConfig,
} from "./config";

/**
 * Composition root — swap in alternative engines here. All prototype
 * thresholds honor environment overrides (see readAnomalyConfigFromEnv)
 * so deployments can tune them without code changes.
 */
export function createDefaultAnomalyEngine(store: DataStore) {
  return new MovementAnomalyEngine(store, { config: readAnomalyConfigFromEnv() });
}
