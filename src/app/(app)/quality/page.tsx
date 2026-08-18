import IntakeFlags from "@/components/quality/IntakeFlags";
import { scanIntake } from "@/lib/pipeline/real/intake-hygiene";
import {
  buildDemoIntakeFiles,
  SURVEY_START_MS,
} from "@/lib/quality/intake-demo";

export const metadata = {
  title: "Data Quality",
};

export const dynamic = "force-dynamic";

export default async function QualityPage() {
  const report = scanIntake(buildDemoIntakeFiles(), {
    minTimestampMs: SURVEY_START_MS,
  });

  const summary = [
    ["Files scanned", report.filesScanned.toLocaleString()],
    ["Naming issues", report.counts.naming],
    ["Timestamp anomalies", report.counts.clock_reset],
    ["Clock drift", report.counts.clock_drift],
    ["Mixed SD cards", report.counts.sd_mixup],
  ] as const;

  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-7 px-4 py-7 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
          Data Quality
        </h1>
        <span className="rounded-full border border-warn/40 bg-warn/10 px-2.5 py-0.5 text-[11px] font-semibold text-warn">
          SIMULATED DEMONSTRATION
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {summary.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-edge bg-surface px-3 py-2.5">
            <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">{label}</p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-ink">{value}</p>
          </div>
        ))}
      </div>

      <p className="max-w-2xl text-xs leading-relaxed text-ink-muted">
        Field camera data carries real-world problems — clock drift, reset
        timestamps, inconsistent folder names, and mixed-up SD cards. The intake
        scan flags each one instead of silently trusting it. Nothing is corrected
        automatically: an operator reviews and accepts each fix.
      </p>

      <IntakeFlags flags={report.flags} />
    </main>
  );
}
