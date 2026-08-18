import type { Alert } from "@/lib/types";

/**
 * The anomaly/trend engine: turns observation history into alerts.
 *
 * Like the AI pipeline, it is interface-based so alternative
 * implementations (e.g. LLM-assisted review, KDE home ranges) can be
 * swapped in without touching the rest of the app.
 */
export interface AnomalyEngine {
  /**
   * Scans the store's observation history and creates any new alerts
   * (deduplicated against existing open alerts).
   * @returns the alerts created by this run.
   */
  run(now?: Date): Promise<Alert[]>;
}
