/**
 * Alert evidence dossier — the structured "why" behind an alert.
 *
 * Every detector writes plain-language evidence lines. This helper groups
 * those lines into the sections the evidence card needs — BASELINE (the
 * individual's established history), CURRENT RUN (what the latest window
 * actually measured), CHANGE (the headline delta vs threshold), and the
 * SURVEY-EFFORT note (a new camera is coverage, not movement). Pure and
 * unit-tested; the detectors' evidence strings are deterministic.
 */
import type { Alert } from "@/lib/types";
import { formatTriggerNumber } from "./alert-ui";

export interface AlertDossier {
  baseline: string[];
  current: string[];
  change: string[];
  /** Lines that didn't fit a section — the plain supporting record. */
  evidence: string[];
  /** Survey-effort note, or null when irrelevant to this alert. */
  survey: string | null;
  /** Trigger confidence (0–1). */
  confidence: number;
  explanation: string | null;
}

const SURVEY_RE = /newly activated|survey coverage|activation window/i;

// Bare "historical" is too broad — "outside the historical activity area"
// is a CHANGE line, not a baseline record.
const BASELINE_RE =
  /previous observations|historical centroid|Historical zones|Typical observation interval|Typical displacement|Previous stations/i;

const CURRENT_RE =
  /^Recent|Last confirmed|Days since|First observation|Village-adjacent captures|First movement|capture\(s\)/i;

const CHANGE_RE = /displacement:|outside the historical|Deviation:|Prototype rule/i;

/** Derive the headline change line from the alert's numeric trigger. */
function triggerChangeLine(alert: Alert): string | null {
  const t = alert.trigger;
  if (!t) return null;
  const diff = t.observed - t.threshold;
  const diffStr = `${diff >= 0 ? "+" : ""}${formatTriggerNumber(diff)}`;
  return `${t.label}: ${formatTriggerNumber(t.observed)} ${t.unit} — threshold ${formatTriggerNumber(t.threshold)} ${t.unit} (Δ${diffStr} ${t.unit})`;
}

export function buildAlertDossier(
  alert: Alert,
  stationFresh?: boolean,
): AlertDossier {
  const baseline: string[] = [];
  const current: string[] = [];
  const change: string[] = [];
  const evidence: string[] = [];
  let survey: string | null = null;

  for (const line of alert.evidence ?? []) {
    if (SURVEY_RE.test(line)) {
      survey = line;
      continue;
    }
    // CURRENT first: the recent-centroid line also mentions the
    // historical centroid ("... vs historical ...") — it reports the
    // current window, so it belongs in CURRENT, not BASELINE.
    if (CURRENT_RE.test(line)) current.push(line);
    else if (BASELINE_RE.test(line)) baseline.push(line);
    else if (CHANGE_RE.test(line)) change.push(line);
    else evidence.push(line);
  }

  const headline = triggerChangeLine(alert);
  if (headline) change.unshift(headline);

  // Survey-effort conclusion for movement-type alerts: derive it from the
  // trigger station's freshness (computed by the server against the whole
  // observation log). The detector's own annotation wins when present.
  if (!survey && (alert.type === "range_shift" || alert.type === "new_station") && alert.stationId) {
    survey = stationFresh
      ? "Trigger station newly activated within the activation window — possible survey coverage; verify before acting"
      : "No new camera installations at the trigger station — treated as genuine movement";
  }

  return {
    baseline,
    current,
    change,
    evidence,
    survey,
    confidence: alert.confidence,
    explanation: alert.explanation ?? null,
  };
}
