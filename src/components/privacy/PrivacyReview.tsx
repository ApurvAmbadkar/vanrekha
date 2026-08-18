"use client";

import { useState } from "react";
import { surfaceClass } from "@/components/ui/Surface";
import { EyeIcon, ShieldIcon } from "@/components/ui/icons";

interface PrivacyFrame {
  id: string;
  cameraId: string;
  stationName: string;
  timestamp: string;
  confidence: number;
  /** Muted synthetic stand-in for the restricted original pixels. */
  gradient: string;
}

const FRAMES: PrivacyFrame[] = [
  {
    id: "PRV-0101",
    cameraId: "CAM-37",
    stationName: "PCH-037",
    timestamp: "2026-08-16T04:21:00Z",
    confidence: 0.982,
    gradient: "radial-gradient(120% 90% at 45% 30%, #3a3326 0%, #1d1a12 55%, #12100a 100%)",
  },
  {
    id: "PRV-0102",
    cameraId: "CAM-12",
    stationName: "PCH-012",
    timestamp: "2026-08-15T17:43:00Z",
    confidence: 0.976,
    gradient: "radial-gradient(120% 90% at 38% 42%, #3b3427 0%, #1e1b13 55%, #13110b 100%)",
  },
  {
    id: "PRV-0103",
    cameraId: "CAM-48",
    stationName: "PCH-048",
    timestamp: "2026-08-15T06:12:00Z",
    confidence: 0.961,
    gradient: "radial-gradient(120% 90% at 55% 24%, #383126 0%, #1c1911 55%, #121009 100%)",
  },
  {
    id: "PRV-0104",
    cameraId: "CAM-26",
    stationName: "Village Fringe: West Settlement",
    timestamp: "2026-08-14T09:58:00Z",
    confidence: 0.993,
    gradient: "radial-gradient(120% 90% at 42% 36%, #41392a 0%, #221d13 55%, #161208 100%)",
  },
  {
    id: "PRV-0105",
    cameraId: "CAM-31",
    stationName: "PCH-031",
    timestamp: "2026-08-13T22:40:00Z",
    confidence: 0.947,
    gradient: "radial-gradient(120% 90% at 50% 28%, #352e23 0%, #1b1810 55%, #110f09 100%)",
  },
  {
    id: "PRV-0106",
    cameraId: "CAM-28",
    stationName: "Village Fringe: River Hamlet",
    timestamp: "2026-08-13T15:05:00Z",
    confidence: 0.971,
    gradient: "radial-gradient(120% 90% at 44% 40%, #3d3628 0%, #1f1b12 55%, #141108 100%)",
  },
];

/** Muted person silhouette — reads as a human figure, never a real face. */
function PersonSilhouette() {
  return (
    <svg viewBox="0 0 24 24" className="h-10 w-10" aria-hidden>
      <circle cx="12" cy="8.2" r="3.6" fill="currentColor" />
      <path
        d="M4.5 21c0-4.6 3.4-7.4 7.5-7.4s7.5 2.8 7.5 7.4"
        fill="currentColor"
      />
    </svg>
  );
}

export default function PrivacyReview() {
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [log, setLog] = useState<string[]>([]);

  function toggle(frame: PrivacyFrame) {
    setRevealed((prev) => {
      const next = new Set(prev);
      if (next.has(frame.id)) {
        next.delete(frame.id);
        setLog((l) => [...l, `Restricted again — ${frame.id}`]);
      } else {
        next.add(frame.id);
        setLog((l) => [...l, `Authorised review — ${frame.id} (demo-ranger)`]);
      }
      return next;
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <div className={surfaceClass("resting", "p-5")}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Human-detected frames</h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              Frames with people are quarantined and blurred automatically — they are
              never observations and never leave this machine.
            </p>
          </div>
          <span className="rounded-full border border-warn/40 bg-warn/10 px-2.5 py-0.5 text-[11px] font-semibold text-warn">
            SIMULATED DEMONSTRATION
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {FRAMES.map((frame) => {
            const open = revealed.has(frame.id);
            return (
              <div key={frame.id} className="flex flex-col gap-2">
                <div
                  className={`relative aspect-[4/3] overflow-hidden rounded-lg border ${
                    open ? "border-warn/50" : "border-edge"
                  }`}
                  style={{ background: frame.gradient }}
                >
                  {/* The frame content — blurred until authorised. */}
                  <div
                    className={`absolute inset-0 flex items-center justify-center text-[#4a4436]/80 transition-[filter] duration-300 ${
                      open ? "blur-0" : "blur-[5px]"
                    }`}
                  >
                    <PersonSilhouette />
                  </div>

                  {!open ? (
                    <>
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-forest/45">
                        <ShieldIcon size={20} className="text-ink-muted" />
                        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink">
                          Image blurred
                        </span>
                      </div>
                      <span className="absolute left-1.5 top-1.5 rounded border border-danger/50 bg-danger/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-danger">
                        Human detected
                      </span>
                    </>
                  ) : (
                    <span className="absolute left-1.5 top-1.5 rounded border border-warn/50 bg-warn/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-warn">
                      Authorised view
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between px-0.5">
                  <span className="data text-[10px] font-semibold text-ink-muted">
                    {frame.id}
                  </span>
                  <span className="data text-[10px] text-ink-faint">
                    {(frame.confidence * 100).toFixed(1)}%
                  </span>
                </div>
                <p className="px-0.5 text-[10px] leading-snug text-ink-faint">
                  {frame.stationName} · {frame.timestamp.slice(0, 10)}
                </p>
                <p className="px-0.5 text-[10px] text-ink-faint">
                  Original image: <span className="font-semibold text-ink-muted">Restricted</span>
                </p>
                <button
                  type="button"
                  onClick={() => toggle(frame)}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                    open
                      ? "border-warn/50 text-warn hover:bg-warn/10"
                      : "border-edge text-ink-muted hover:bg-surface-2 hover:text-ink"
                  }`}
                >
                  <EyeIcon size={12} />
                  {open ? "Restrict again" : "Authorised review"}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {log.length > 0 ? (
        <div className={surfaceClass("resting", "p-4")}>
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
            Privacy audit trail
          </p>
          <ul className="mt-2 flex flex-col gap-1">
            {log.map((entry, i) => (
              <li key={i} className="flex items-center gap-2 text-[11px] text-ink-muted">
                <EyeIcon size={11} className="shrink-0 text-ink-faint" />
                {entry}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[10px] text-ink-faint">
            Every authorised view is recorded — original pixels stay restricted.
          </p>
        </div>
      ) : null}
    </div>
  );
}
