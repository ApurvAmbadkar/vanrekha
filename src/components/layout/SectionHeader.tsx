import { Surface } from "@/components/ui/Surface";

interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  /** Render the header as a panel bar (Surface) instead of a bare row. */
  panel?: boolean;
}

export function SectionHeader({
  title,
  subtitle,
  right,
  panel = false,
}: SectionHeaderProps) {
  const inner = (
    <div className="flex w-full flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-[15px] font-semibold tracking-tight text-ink">
          {title}
        </h2>
        {subtitle ? (
          <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>
        ) : null}
      </div>
      {right ? <div className="shrink-0">{right}</div> : null}
    </div>
  );

  if (panel) return <Surface className="px-4 py-3">{inner}</Surface>;
  return inner;
}
