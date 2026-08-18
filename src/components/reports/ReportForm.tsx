"use client";

import { useRef, useState } from "react";
import { surfaceClass } from "@/components/ui/Surface";
import { DownloadIcon, PrinterIcon } from "@/components/ui/icons";
import type { GeneratedReportPayload } from "@/lib/reports/build";
import type { ReportOptions } from "@/lib/reports/report";

const PERIODS = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "0", label: "All time" },
];

const INCLUDES: { key: keyof ReportOptions["include"]; label: string }[] = [
  { key: "occupancy", label: "Occupancy map" },
  { key: "movements", label: "Movement deviations" },
  { key: "alerts", label: "Alerts" },
  { key: "cameras", label: "Camera statistics" },
  { key: "quality", label: "Data quality issues" },
];

interface ReportFormProps {
  payload: GeneratedReportPayload;
  tigers: { id: string; name: string }[];
}

function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ReportForm({ payload, tigers }: ReportFormProps) {
  const options = payload.options;
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  function submit() {
    setBusy(true);
    formRef.current?.requestSubmit();
    // The server re-renders with the new payload; reset busy after a beat
    // so the button doesn't stay disabled if the navigation is instant.
    window.setTimeout(() => setBusy(false), 900);
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Options + actions */}
      <div className={surfaceClass("resting", "p-5")}>
        <form
          ref={formRef}
          action="/reports"
          method="get"
          className="flex flex-col gap-5"
        >
          {/* Reporting period */}
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
              Reporting period
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PERIODS.map((p) => {
                const checked = String(options.periodDays) === p.value;
                return (
                  <label
                    key={p.value}
                    className={`cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium transition ${
                      checked
                        ? "border-accent/50 bg-accent/10 text-accent"
                        : "border-edge text-ink-muted hover:text-ink"
                    }`}
                  >
                    <input
                      type="radio"
                      name="period"
                      value={p.value}
                      defaultChecked={checked}
                      className="sr-only"
                    />
                    {p.label}
                  </label>
                );
              })}
            </div>
          </div>

          {/* Individual */}
          <div>
            <label
              htmlFor="report-tiger"
              className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint"
            >
              Individual
            </label>
            <select
              id="report-tiger"
              name="tiger"
              defaultValue={options.tigerId}
              className="mt-2 w-full max-w-xs rounded-lg border border-edge bg-forest px-3 py-2 text-sm text-ink"
            >
              <option value="all">All individuals</option>
              {tigers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.id})
                </option>
              ))}
            </select>
          </div>

          {/* Include */}
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
              Include
            </p>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
              {INCLUDES.map((inc) => {
                const checked = options.include[inc.key];
                return (
                  <label
                    key={inc.key}
                    className="flex cursor-pointer items-center gap-2 text-xs text-ink-muted hover:text-ink"
                  >
                    <input
                      type="checkbox"
                      name="inc"
                      value={inc.key}
                      defaultChecked={checked}
                      className="h-3.5 w-3.5 rounded border-edge accent-[#3d7a48]"
                    />
                    {inc.label}
                  </label>
                );
              })}
            </div>
          </div>
        </form>

        {/* Actions */}
        <div className="mt-5 flex flex-wrap gap-2 border-t border-edge pt-4">
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-forest transition hover:bg-accent-dim disabled:opacity-60"
          >
            {busy ? "Generating…" : "Generate Report"}
          </button>
          <button
            type="button"
            onClick={() => download("pench-report.txt", payload.text, "text/plain")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-2 text-xs font-medium text-ink-muted transition hover:text-ink"
          >
            <DownloadIcon size={13} />
            Report (.txt)
          </button>
          {payload.occupancyCsv ? (
            <button
              type="button"
              onClick={() => download("pench-occupancy.csv", payload.occupancyCsv, "text/csv")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-2 text-xs font-medium text-ink-muted transition hover:text-ink"
            >
              <DownloadIcon size={13} />
              Occupancy (.csv)
            </button>
          ) : null}
          {payload.overlapCsv ? (
            <button
              type="button"
              onClick={() => download("pench-overlap.csv", payload.overlapCsv, "text/csv")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-2 text-xs font-medium text-ink-muted transition hover:text-ink"
            >
              <DownloadIcon size={13} />
              Overlap (.csv)
            </button>
          ) : null}
          {payload.alertsCsv ? (
            <button
              type="button"
              onClick={() => download("pench-alerts.csv", payload.alertsCsv, "text/csv")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-2 text-xs font-medium text-ink-muted transition hover:text-ink"
            >
              <DownloadIcon size={13} />
              Alerts (.csv)
            </button>
          ) : null}
          {payload.geojson ? (
            <button
              type="button"
              onClick={() => download("pench-occupancy.geojson", payload.geojson, "application/geo+json")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-2 text-xs font-medium text-ink-muted transition hover:text-ink"
            >
              <DownloadIcon size={13} />
              GeoJSON
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-2 text-xs font-medium text-ink-muted transition hover:text-ink"
          >
            <PrinterIcon size={13} />
            Print / PDF
          </button>
        </div>
      </div>

      {/* Paper preview — the document staff actually read */}
      <div
        id="report-print"
        className="rounded-xl border border-edge bg-[#f7f5ee] px-6 py-8 text-[#212a24] shadow-raised sm:px-10"
      >
        <header className="border-b-2 border-[#212a24] pb-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#4c7d56]">
            Pench Tiger Reserve
          </p>
          <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight">
            Monitoring Intelligence Report
          </h2>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-[#4a554e] sm:grid-cols-4">
            <div>
              <dt className="text-[10px] uppercase tracking-wider opacity-60">Period</dt>
              <dd className="mt-0.5 font-medium text-[#212a24]">
                {payload.report.meta.periodLabel}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-wider opacity-60">Scope</dt>
              <dd className="mt-0.5 font-medium text-[#212a24]">
                {payload.report.meta.scopeLabel}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-wider opacity-60">Generated</dt>
              <dd className="mt-0.5 font-medium text-[#212a24]">
                {new Date(payload.report.meta.generatedAt).toLocaleDateString("en-GB", {
                  timeZone: "UTC",
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                })}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-wider opacity-60">Source</dt>
              <dd className="mt-0.5 font-medium text-[#212a24]">Camera-trap observations</dd>
            </div>
          </dl>
        </header>

        <div className="mt-6 flex flex-col gap-6">
          {payload.report.sections.map((section) => (
            <section key={section.id}>
              <h3 className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#4c7d56]">
                {section.title}
              </h3>
              {section.rows.length > 0 ? (
                <table className="mt-2 w-full text-left text-[13px]">
                  <tbody>
                    {section.rows.map((row) => (
                      <tr key={row.label} className="border-b border-[#d9d4c4]/60">
                        <td className="py-1.5 pr-4 align-top font-medium text-[#212a24]">
                          {row.label}
                        </td>
                        <td className="py-1.5 align-top text-[#4a554e]">{row.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {section.lines.length > 0 ? (
                <ul className="mt-2 flex flex-col gap-1 text-[13px] leading-relaxed text-[#4a554e]">
                  {section.lines.map((line, i) => (
                    <li key={i} className="pl-3">
                      <span className="-ml-3 mr-1 text-[#4c7d56]">•</span>
                      {line}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
        </div>

        <footer className="mt-8 border-t border-[#d9d4c4]/70 pt-3 text-[10px] uppercase tracking-[0.14em] text-[#8a918a]">
          Vanrekha · Pench Tiger Intelligence · local processing · no internet required
        </footer>
      </div>
    </div>
  );
}
