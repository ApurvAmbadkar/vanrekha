import type { ComponentPropsWithoutRef } from "react";

export type SurfaceVariant = "resting" | "raised" | "spotlight";

/**
 * Surface variants — backed by the elevation tokens in globals.css.
 *
 *  resting   — default cards/panels (border + whisper of depth)
 *  raised    — hover/active states, dropdowns, floating controls
 *  spotlight — the one surface that earns a real shadow + accent ring
 *              (map overlays, active panels, expanded detail)
 */
const VARIANT_CLASSES: Record<SurfaceVariant, string> = {
  resting: "border-edge bg-surface shadow-resting",
  raised: "border-edge bg-surface shadow-raised",
  spotlight: "border-accent/25 bg-surface shadow-spotlight",
};

/** Class string for a surface — usable directly on <Link>/<button> etc. */
export function surfaceClass(
  variant: SurfaceVariant = "resting",
  extra = "",
): string {
  return `rounded-xl border ${VARIANT_CLASSES[variant]} ${extra}`.trim();
}

interface SurfaceProps extends ComponentPropsWithoutRef<"div"> {
  variant?: SurfaceVariant;
}

/** Base card primitive — replaces the copy-pasted card className. */
export function Surface({
  variant = "resting",
  className = "",
  ...rest
}: SurfaceProps) {
  return (
    <div
      className={`${surfaceClass(variant)} ${className}`.trim()}
      {...rest}
    />
  );
}
