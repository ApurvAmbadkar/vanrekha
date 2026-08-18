"use client";

import { useState } from "react";

interface QualityIndicatorProps {
  good: boolean;
  total: number;
  lines: string[];
}

/** Compact header indicator — a pill that expands into the issue list. */
export function QualityIndicator({ good, total, lines }: QualityIndicatorProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`Data quality: ${good ? "good" : `${total} issues`}`}
        className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
          good
            ? "border-edge bg-surface text-ink-muted hover:text-ink"
            : "border-warn/40 bg-warn/10 text-warn hover:bg-warn/15"
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${good ? "bg-accent" : "bg-warn"}`}
          aria-hidden
        />
        Data quality {good ? "· good" : `· ${total} issue${total === 1 ? "" : "s"}`}
      </button>

      {open ? (
        <div
          role="region"
          className="absolute right-0 top-full z-[1000] mt-1.5 w-64 rounded-lg border border-edge bg-surface shadow-xl"
        >
          <p className="border-b border-edge px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
            Data quality
          </p>
          {good ? (
            <p className="px-3 py-2.5 text-xs text-ink-muted">
              No known issues in the store.
            </p>
          ) : (
            <ul className="flex flex-col py-1">
              {lines.map((line) => (
                <li key={line} className="flex items-center gap-2 px-3 py-1.5 text-xs text-ink">
                  <span className="h-1 w-1 rounded-full bg-warn" aria-hidden />
                  {line}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
