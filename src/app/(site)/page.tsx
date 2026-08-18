import Link from "next/link";
import { ForestMapLoader } from "@/components/map/ForestMapLoader";
import { BrandMark } from "@/components/ui/BrandMark";
import {
  CameraIcon,
  CheckCircleIcon,
  EyeIcon,
  PawIcon,
  SirenIcon,
  SparkleIcon,
  StripeLogoIcon,
} from "@/components/ui/icons";
import { DEMO_IMAGES_ACCEPTED, DEMO_TOTALS } from "@/lib/batch/demo";
import { store } from "@/lib/data";
import { regenerateOccupancy } from "@/lib/occupancy/occupancy";
import { surfaceClass } from "@/components/ui/Surface";

export const metadata = {
  title: "Wildlife Intelligence System",
  description:
    "Pench Tiger Reserve — from thousands of camera-trap images to actionable tiger movement intelligence. Local, offline, human-verifiable.",
};

export const dynamic = "force-dynamic";

const PIPELINE_STEPS = [
  {
    no: "01",
    title: "Triage",
    detail: "Remove blank and unusable captures — nothing deleted automatically.",
    icon: <CameraIcon size={18} />,
  },
  {
    no: "02",
    title: "Identify",
    detail: "Match flank stripe patterns against a growing catalogue of individuals.",
    icon: <StripeLogoIcon size={18} />,
  },
  {
    no: "03",
    title: "Map",
    detail: "Calculate home ranges, activity centroids, and territorial overlap.",
    icon: <PawIcon size={18} />,
  },
  {
    no: "04",
    title: "Alert",
    detail: "Detect behavioural deviation from each individual's own history.",
    icon: <SirenIcon size={18} />,
  },
];

const HUMAN_CHAIN = [
  { label: "Detection", note: "real model inference on camera frames", icon: <PawIcon size={15} /> },
  { label: "Stripe extraction", note: "flank isolated from the verified crop", icon: <StripeLogoIcon size={15} /> },
  { label: "Identity matching", note: "compared against the enrolled gallery", icon: <CheckCircleIcon size={15} /> },
  { label: "Confidence scoring", note: "confident matches apply automatically", icon: <SparkleIcon size={15} /> },
  { label: "Human review when uncertain", note: "ambiguous matches never silently guessed", icon: <EyeIcon size={15} />, highlight: true },
];

export default async function LandingPage() {
  const [tigers, stations, observations, alerts] = await Promise.all([
    store.tigers.list(),
    store.cameraStations.list(),
    store.observations.list(),
    store.alerts.list(),
  ]);

  const openAlerts = alerts.filter((a) => a.status === "open");
  const tigerObservations = observations.filter((o) => o.tigerId !== null);

  // Movement trails + markers — same derivation as the command center.
  const trails: Record<string, Array<{ lat: number; lng: number; timestamp: string; cameraId: string }>> = {};
  for (const tiger of tigers) {
    trails[tiger.id] = tigerObservations
      .filter((o) => o.tigerId === tiger.id)
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      .map((o) => ({ lat: o.latitude, lng: o.longitude, timestamp: o.timestamp, cameraId: o.cameraId }));
  }
  const tigerMarkers = tigers.map((tiger) => {
    const trail = trails[tiger.id];
    const last = trail[trail.length - 1];
    return { ...tiger, lastLat: last.lat, lastLng: last.lng };
  });
  const occupancy = regenerateOccupancy(observations, tigers);

  const pipelineNumbers = [
    { value: DEMO_TOTALS.imagesProcessed.toLocaleString(), label: "raw camera-trap images", tone: "ink" },
    { value: DEMO_IMAGES_ACCEPTED.toLocaleString(), label: "useful frames retained", tone: "accent" },
    { value: tigers.length.toLocaleString(), label: "individual tigers identified", tone: "tiger" },
    { value: openAlerts.length.toLocaleString(), label: "behavioural alerts raised", tone: "warn" },
  ];

  return (
    <main className="min-h-screen bg-forest text-ink">
      {/* ---------------- Hero ---------------- */}
      <section className="landing-grid relative overflow-hidden border-b border-edge">
        {/* Soft forest-glow + decorative station points */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(70% 60% at 50% 0%, rgba(61,122,72,0.15) 0%, rgba(61,122,72,0) 70%)",
          }}
          aria-hidden
        />
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          {[
            { left: "12%", top: "30%" },
            { left: "28%", top: "58%" },
            { left: "47%", top: "36%" },
            { left: "66%", top: "62%" },
            { left: "82%", top: "28%" },
            { left: "74%", top: "46%" },
            { left: "36%", top: "22%" },
          ].map((p, i) => (
            <span
              key={i}
              className="absolute h-1.5 w-1.5 rounded-full bg-accent/50"
              style={{ left: p.left, top: p.top, boxShadow: "0 0 0 4px rgba(61,122,72,0.1)" }}
            />
          ))}
        </div>

        <header className="relative mx-auto flex w-full max-w-[1200px] items-center justify-between px-5 py-5 sm:px-8">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-7 w-7 shrink-0" />
            <div className="leading-tight">
              <div className="text-xs font-semibold tracking-[0.18em] text-accent">
                VANREKHA
              </div>
              <div className="text-[10px] text-ink-faint">pench tiger intelligence</div>
            </div>
          </div>
          <Link
            href="/overview"
            className="rounded-lg border border-edge bg-surface px-3.5 py-2 text-xs font-medium text-ink-muted transition hover:border-accent/50 hover:text-accent"
          >
            Open Command Center →
          </Link>
        </header>

        <div className="anim-rise relative mx-auto flex w-full max-w-[1200px] flex-col items-center px-5 py-24 text-center sm:px-8 sm:py-32">
          <div className="anim-rise flex items-center gap-2.5">
            <BrandMark className="h-6 w-6 shrink-0" />
            <span className="text-sm font-semibold tracking-[0.24em] text-ink">
              VANREKHA
            </span>
          </div>
          <p className="mt-3 text-[11px] font-semibold uppercase tracking-[0.28em] text-accent">
            Pench Tiger Reserve · Maharashtra
          </p>
          <h1 className="text-shimmer font-display mt-5 text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
            Wildlife
            <br />
            Intelligence
            <br />
            System
          </h1>
          <p className="mt-6 max-w-xl text-base leading-relaxed text-ink-muted">
            From thousands of camera-trap images to actionable tiger movement
            intelligence.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/overview"
              className="rounded-lg bg-accent px-6 py-3 text-sm font-semibold text-forest transition hover:bg-accent-dim"
            >
              Open Command Center
            </Link>
            <a
              href="#pipeline"
              className="rounded-lg border border-edge px-6 py-3 text-sm font-medium text-ink-muted transition hover:border-accent/50 hover:text-accent"
            >
              How it works
            </a>
          </div>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-2 text-[10px] font-semibold tracking-[0.18em] text-ink-faint">
            <span className="rounded-full border border-edge bg-surface px-3 py-1">LOCAL</span>
            <span className="rounded-full border border-edge bg-surface px-3 py-1">OFFLINE</span>
            <span className="rounded-full border border-edge bg-surface px-3 py-1">
              HUMAN-VERIFIABLE
            </span>
          </div>
        </div>
      </section>

      {/* ---------------- The problem ---------------- */}
      <section id="pipeline" className="mx-auto w-full max-w-[1200px] px-5 py-20 sm:px-8">
        <div className="max-w-2xl">
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-ink-faint">
            The problem
          </p>
          <h2 className="font-display mt-3 text-3xl font-semibold tracking-tight text-ink">
            Tens of thousands of images.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-ink-muted">
            Only a fraction contain actionable wildlife observations. Manual
            sorting delays intelligence.
          </p>
        </div>

        <div className="stagger mt-10 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {pipelineNumbers.map((n, i) => (
            <div
              key={n.label}
              className={`hover-lift relative rounded-xl border p-5 ${
                i === 0
                  ? "border-edge bg-surface"
                  : i === 1
                    ? "border-accent/30 bg-accent/5"
                    : i === 2
                      ? "border-tiger/30 bg-tiger/5"
                      : "border-warn/30 bg-warn/5"
              }`}
            >
              <div className="text-[10px] uppercase tracking-[0.16em] text-ink-faint">
                Step {i + 1}
              </div>
              <div
                className={`font-display mt-2 text-4xl font-semibold tracking-tight ${
                  i === 0
                    ? "text-ink"
                    : i === 1
                      ? "text-accent"
                      : i === 2
                        ? "text-tiger"
                        : "text-warn"
                }`}
              >
                {n.value}
              </div>
              <div className="mt-1 text-xs text-ink-muted">{n.label}</div>
              {i < pipelineNumbers.length - 1 ? (
                <span
                  className="absolute -right-3 top-1/2 hidden -translate-y-1/2 text-ink-faint lg:block"
                  aria-hidden
                >
                  →
                </span>
              ) : null}
            </div>
          ))}
        </div>
      </section>

      {/* ---------------- How it works ---------------- */}
      <section className="border-y border-edge bg-surface/40">
        <div className="mx-auto w-full max-w-[1200px] px-5 py-20 sm:px-8">
          <div className="max-w-2xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-ink-faint">
              How it works
            </p>
            <h2 className="font-display mt-3 text-3xl font-semibold tracking-tight text-ink">
              Four steps from raw capture to decision.
            </h2>
          </div>
          <div className="stagger mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {PIPELINE_STEPS.map((step) => (
              <div key={step.no} className="hover-lift rounded-xl border border-edge bg-surface p-5">
                <div className="flex items-center justify-between">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-edge bg-forest text-accent">
                    {step.icon}
                  </span>
                  <span className="font-display text-2xl font-semibold text-ink-faint/60">
                    {step.no}
                  </span>
                </div>
                <h3 className="mt-4 text-sm font-semibold uppercase tracking-[0.14em] text-ink">
                  {step.title}
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-ink-muted">{step.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Intelligence map ---------------- */}
      <section className="mx-auto w-full max-w-[1200px] px-5 py-20 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-ink-faint">
              Live intelligence
            </p>
            <h2 className="font-display mt-3 text-3xl font-semibold tracking-tight text-ink">
              The reserve, individual by individual.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-ink-muted">
              Camera stations, movement trails, home ranges and territorial overlap —
              computed from the current observation log.
            </p>
          </div>
          <Link
            href="/overview"
            className="rounded-lg border border-edge px-4 py-2 text-sm font-medium text-ink-muted transition hover:border-accent/50 hover:text-accent"
          >
            Open the full map →
          </Link>
        </div>

        <div className={surfaceClass("spotlight", "mt-8 h-[460px] overflow-hidden")}>
          <ForestMapLoader
            stations={stations}
            tigers={tigerMarkers}
            trails={trails}
            alerts={openAlerts}
            occupancy={occupancy.tigers}
            overlaps={occupancy.overlaps}
          />
        </div>
      </section>

      {/* ---------------- Automated analysis, human control ---------------- */}
      <section className="border-t border-edge bg-surface/40">
        <div className="mx-auto w-full max-w-[1200px] px-5 py-20 sm:px-8">
          <div className="max-w-2xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-ink-faint">
              The AI, honestly framed
            </p>
            <h2 className="font-display mt-3 text-3xl font-semibold tracking-tight text-ink">
              Automated analysis with human control.
            </h2>
          </div>

          <div className="mt-10 flex flex-col gap-0 lg:flex-row lg:items-stretch">
            {HUMAN_CHAIN.map((step, i) => (
              <div key={step.label} className="flex flex-1 flex-col">
                <div
                  className={`hover-lift flex flex-1 flex-col rounded-xl border p-4 ${
                    step.highlight
                      ? "border-warn/40 bg-warn/8"
                      : "border-edge bg-surface"
                  }`}
                >
                  <span
                    className={`inline-flex h-7 w-7 items-center justify-center rounded-md border ${
                      step.highlight
                        ? "border-warn/40 text-warn"
                        : "border-edge bg-forest text-accent"
                    }`}
                  >
                    {step.icon}
                  </span>
                  <p
                    className={`mt-3 text-xs font-semibold ${
                      step.highlight ? "text-warn" : "text-ink"
                    }`}
                  >
                    {step.label}
                  </p>
                  <p className="mt-1 text-[11px] leading-snug text-ink-faint">{step.note}</p>
                </div>
                {i < HUMAN_CHAIN.length - 1 ? (
                  <span className="self-center py-1 text-ink-faint lg:px-1 lg:py-0" aria-hidden>
                    ↓
                  </span>
                ) : null}
              </div>
            ))}
          </div>

          <div className="mt-10 flex flex-col items-start gap-4 rounded-xl border border-edge bg-surface p-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="max-w-xl text-sm leading-relaxed text-ink-muted">
              Every automated decision is auditable and correctable — forest staff
              confirm or override each identification before it becomes a record.
            </p>
            <Link
              href="/overview"
              className="shrink-0 rounded-lg bg-accent px-6 py-3 text-sm font-semibold text-forest transition hover:bg-accent-dim"
            >
              Open Command Center
            </Link>
          </div>
        </div>
      </section>

      {/* ---------------- Footer ---------------- */}
      <footer className="border-t border-edge">
        <div className="mx-auto flex w-full max-w-[1200px] flex-col items-center gap-3 px-5 py-8 text-center sm:flex-row sm:justify-between sm:text-left">
          <div className="flex items-center gap-2">
            <BrandMark className="h-5 w-5 shrink-0" />
            <span className="flex flex-col leading-tight">
              <span className="text-[11px] font-semibold tracking-[0.18em] text-ink-muted">
                VANREKHA
              </span>
              <span className="text-[9px] text-ink-faint">pench tiger intelligence</span>
            </span>
          </div>
          <p className="text-[10px] uppercase tracking-[0.16em] text-ink-faint">
            Local processing · no internet required · human-verifiable
          </p>
        </div>
      </footer>
    </main>
  );
}
