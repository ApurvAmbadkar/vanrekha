import PrivacyReview from "@/components/privacy/PrivacyReview";

export const metadata = {
  title: "Privacy Protection",
};

export default async function PrivacyPage() {
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-7 px-4 py-7 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">
          Privacy Protection
        </h1>
        <span className="rounded-full border border-warn/40 bg-warn/10 px-2.5 py-0.5 text-[11px] font-semibold text-warn">
          SIMULATED DEMONSTRATION
        </span>
      </div>
      <p className="max-w-2xl text-xs leading-relaxed text-ink-muted">
        Demonstration of the human-privacy guard. In real runs, frames with a
        detected person are quarantined by the pipeline and never enter
        identification or the catalogue; only authorised review can reveal
        them, and every reveal is logged.
      </p>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-edge bg-surface px-3 py-2.5">
          <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">
            Quarantined this run
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-ink">112</p>
        </div>
        <div className="rounded-lg border border-edge bg-surface px-3 py-2.5">
          <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">
            Shown for review
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-ink">6</p>
        </div>
        <div className="rounded-lg border border-edge bg-surface px-3 py-2.5">
          <p className="text-[10px] uppercase tracking-[0.14em] text-ink-faint">
            Released to analysis
          </p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-ink">0</p>
        </div>
      </div>

      <PrivacyReview />
    </main>
  );
}
