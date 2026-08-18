/**
 * Official Pench Tiger Reserve camera-trap IDs for the catalogue's
 * famous individuals. The app's internal ids (T-001…) are stable keys;
 * the reserve's own monitoring ids are reference data — factual and
 * public — so they live here, keyed by the internal id, rather than in
 * the observation store. Tigers without a documented official id simply
 * have none.
 */
const PENCH_RESERVE_IDS: Record<string, string> = {
  "T-001": "T-15", // Collarwali — the legendary matriarch
  "T-002": "T-20", // Langdi — the resilient tigress
  "T-003": "T-04", // Patdev — dominant male, Collarwali's son
  "T-005": "T-74", // L. Mark — distinctive L-shaped cheek mark
};

/** Official reserve id for a tiger, or undefined when not documented. */
export function reserveIdOf(appId: string): string | undefined {
  return PENCH_RESERVE_IDS[appId];
}
