import Link from "next/link";
import { surfaceClass, type SurfaceVariant } from "@/components/ui/Surface";

interface StatCardProps {
  label: string;
  value: number | string;
  note?: string;
  href?: string;
  /** Small status dot color (defaults to the forest-green accent). */
  dot?: string;
  /** Elevation variant — default resting; spotlight for the one hero card. */
  variant?: SurfaceVariant;
  /** Hero treatment: spotlight surface + larger display-font headline. */
  hero?: boolean;
}

export function StatCard({
  label,
  value,
  note,
  href,
  dot = "#3d7a48",
  variant = "resting",
  hero = false,
}: StatCardProps) {
  const inner = (
    <>
      <div className="flex items-center gap-1.5">
        <span
          className="h-1.5 w-1.5 rounded-full"
          style={{ background: dot }}
          aria-hidden
        />
        <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-ink-muted">
          {label}
        </span>
      </div>
      <div
        className={`mt-2 font-display font-semibold leading-none tracking-tight text-ink ${
          hero ? "text-[30px]" : "text-[26px]"
        }`}
      >
        {value}
      </div>
      {note ? (
        <div className="mt-2 text-xs text-ink-faint">{note}</div>
      ) : (
        <div className="mt-2 text-xs">&nbsp;</div>
      )}
    </>
  );

  const base = surfaceClass(
    variant,
    "flex min-h-[104px] flex-col justify-between p-4 transition-all duration-fast",
  );

  if (href) {
    return (
      <Link
        href={href}
        className={`${base} ${
          hero
            ? "hover:border-accent/60"
            : "hover:border-accent/50 hover:shadow-raised"
        }`}
      >
        {inner}
      </Link>
    );
  }
  return <div className={base}>{inner}</div>;
}
