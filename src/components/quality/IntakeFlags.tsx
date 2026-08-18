"use client";

import { useState } from "react";
import type { IntakeFlag } from "@/lib/pipeline/real/intake-hygiene";
import { surfaceClass } from "@/components/ui/Surface";
import {
  AlertTriangleIcon,
  CheckIcon,
  ClockIcon,
  EyeIcon,
  RefreshIcon,
  ShieldIcon,
} from "@/components/ui/icons";

const CATEGORY_META: Record<
  IntakeFlag["category"],
  { label: string; icon: React.ReactNode; tone: "warn" | "danger" | "neutral" }
> = {
  naming: {
    label: "Inconsistent naming",
    icon: <AlertTriangleIcon size={15} />,
    tone: "warn",
  },
  clock_reset: {
    label: "Timestamp anomaly",
    icon: <ClockIcon size={15} />,
    tone: "danger",
  },
  clock_drift: {
    label: "Clock drift / downtime",
    icon: <RefreshIcon size={15} />,
    tone: "neutral",
  },
  sd_mixup: {
    label: "Mixed SD card",
    icon: <ShieldIcon size={15} />,
    tone: "warn",
  },
};

const TONE_CLASS = {
  warn: "border-warn/40 bg-warn/8 text-warn",
  danger: "border-danger/40 bg-danger/8 text-danger",
  neutral: "border-edge bg-surface-2 text-ink-muted",
} as const;

interface IntakeFlagsProps {
  flags: IntakeFlag[];
}

export default function IntakeFlags({ flags }: IntakeFlagsProps) {
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [log, setLog] = useState<string[]>([]);

  function accept(flag: IntakeFlag) {
    setAccepted((prev) => new Set(prev).add(flagKey(flag)));
    setLog((prev) => [
      ...prev,
      `${CATEGORY_META[flag.category].label} accepted — ${flag.subject}`,
    ]);
  }

  const remaining = flags.length - accepted.size;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
        <span className="rounded-full border border-edge bg-surface px-2.5 py-0.5">
          <span className="data">{flags.length}</span> flags raised
        </span>
        <span className="rounded-full border border-edge bg-surface px-2.5 py-0.5">
          <span className="data">{remaining}</span> awaiting action
        </span>
        <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-accent">
          <span className="data">{accepted.size}</span> accepted
        </span>
      </div>

      <div className="flex flex-col gap-2.5">
        {flags.map((flag) => {
          const meta = CATEGORY_META[flag.category];
          const done = accepted.has(flagKey(flag));
          return (
            <div
              key={flagKey(flag)}
              className={`${surfaceClass("resting", "px-4 py-3")} ${
                done ? "border-accent/40" : ""
              }`}
            >
              <div className="flex items-start gap-3">
                <span
                  className={`mt-0.5 inline-flex shrink-0 items-center justify-center rounded-md border px-1.5 py-1 ${TONE_CLASS[meta.tone]}`}
                >
                  {meta.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-xs font-semibold text-ink">{meta.label}</span>
                    <span className="data text-[11px] text-ink-faint">{flag.subject}</span>
                    {done ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent">
                        <CheckIcon size={10} />
                        CORRECTION ACCEPTED
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">{flag.message}</p>
                  {flag.files.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {flag.files.slice(0, 4).map((f) => (
                        <span
                          key={f}
                          className="data rounded border border-edge bg-forest px-1.5 py-0.5 text-[10px] text-ink-faint"
                        >
                          {f.split("/").pop()}
                        </span>
                      ))}
                      {flag.files.length > 4 ? (
                        <span className="data rounded border border-edge bg-forest px-1.5 py-0.5 text-[10px] text-ink-faint">
                          +{flag.files.length - 4} more
                        </span>
                      ) : null}
                    </div>
                  ) : null}

                  {!done ? (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => accept(flag)}
                        className="rounded-md bg-accent px-3 py-1 text-xs font-medium text-forest transition hover:bg-accent-dim"
                      >
                        Accept correction
                      </button>
                      <button
                        type="button"
                        className="rounded-md border border-edge px-3 py-1 text-xs font-medium text-ink-muted transition hover:text-ink"
                      >
                        Review
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {log.length > 0 ? (
        <div className={surfaceClass("resting", "p-4")}>
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
            Correction log
          </p>
          <ul className="mt-2 flex flex-col gap-1">
            {log.map((entry, i) => (
              <li key={i} className="flex items-center gap-2 text-[11px] text-ink-muted">
                <EyeIcon size={11} className="shrink-0 text-ink-faint" />
                {entry}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function flagKey(flag: IntakeFlag): string {
  return `${flag.category}:${flag.subject}:${flag.files.join(",")}`;
}
