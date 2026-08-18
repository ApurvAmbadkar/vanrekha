import type { AlertSeverity, AlertType } from "@/lib/types";

/** Global date-window options — every chart/table shares one source of truth. */
export type DateRangeKey = "7d" | "30d" | "90d" | "all" | "custom";

/** Filters applied consistently across every analytics section. */
export interface AnalyticsFilters {
  range: DateRangeKey;
  /** Inclusive ISO start (derived from `range`, or set for "custom"). */
  fromISO: string | null;
  /** Inclusive ISO end (custom ranges only). */
  toISO: string | null;
  /** Tiger id or "all". */
  tigerId: string | "all";
  /** Alert type or "all" (map + alert sections). */
  alertType: AlertType | "all";
}

export interface DateBucket {
  /** ISO date (YYYY-MM-DD). */
  day: string;
  count: number;
}

export interface TimeOfDayBucket {
  label: string;
  startHour: number;
  endHour: number;
  count: number;
}

export interface TigerActivityRow {
  tigerId: string;
  name: string;
  observations: number;
  stations: number;
  lastDetected: string | null;
  activeAlerts: number;
}

export interface StationActivityRow {
  stationId: string;
  name: string;
  zone: string;
  observations: number;
  tigerDetections: number;
  uniqueTigers: number;
  latestDetection: string | null;
  alertCount: number;
}

export interface ZoneAnalytics {
  zone: string;
  observations: number;
  tigerObservations: number;
  uniqueTigers: number;
  activeStations: number;
  alerts: number;
}

export interface CoverageStats {
  totalStations: number;
  activeStations: number;
  stationsWithRecentTigers: number;
  stationsQuiet: number;
  recentDays: number;
}

/** One density cell for the "observed tiger activity density" layer. */
export interface HeatmapCell {
  lat: number;
  lng: number;
  count: number;
}

export interface AlertAggregation {
  byType: Array<{ type: AlertType; count: number }>;
  bySeverity: Array<{ severity: AlertSeverity; count: number }>;
  total: number;
}

export type MonitoringPriorityBand = "NORMAL" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface MonitoringPriorityRow {
  tigerId: string;
  name: string;
  /** Highest priority among the tiger's active alerts (severity band). */
  band: MonitoringPriorityBand;
  /** Highest anomaly score among active alerts (0 when none). */
  score: number;
  activeAlerts: number;
  latestAlertType: AlertType | null;
  latestAlertAt: string | null;
  /** Alert types behind the priority (reasons). */
  reasons: AlertType[];
}

export interface DataQuality {
  imagesProcessed: number;
  imagesFiltered: number;
  processingFailures: number;
  reviewRequired: number;
  unknownIndividuals: number;
  humanReviewed: number;
}

export interface AiOutcomes {
  yoloCandidates: number;
  vitConfirmed: number;
  dinoConfident: number;
  dinoPossible: number;
  unknownIndividuals: number;
  humanCorrections: number;
}

export interface Insight {
  title: string;
  detail: string;
  /** Deterministic evidence bullets backing the claim (never empty). */
  evidence: string[];
}

/** Everything the export bundles. */
export interface IntelligenceReport {
  generatedAt: string;
  period: { from: string; to: string; label: string };
  tigerFilter: string;
  summary: {
    activeTigers: number;
    cameraStations: number;
    observations: number;
    activeAlerts: number;
    reviewRequired: number;
  };
  tigers: TigerActivityRow[];
  stations: StationActivityRow[];
  alerts: AlertAggregation;
  zones: ZoneAnalytics[];
  priorities: MonitoringPriorityRow[];
  insights: Insight[];
}
