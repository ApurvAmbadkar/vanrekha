import type { SVGProps } from "react";

/**
 * Shared stroke-icon set — same convention as the Sidebar nav icons:
 * 24×24 viewBox, 1.6 stroke, round caps/joins. Covers the identification
 * states, alert severity and status glyphs that used to be emoji.
 */

const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export interface IconProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

function base({ size = 16, ...rest }: IconProps) {
  return { width: size, height: size, viewBox: "0 0 24 24", ...STROKE, ...rest };
}

/* ---- Identification / verdict states ---- */

export function CheckIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="m5 13 4 4L19 7" />
    </svg>
  );
}

export function XIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export function AlertTriangleIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="M12 3 2.8 20h18.4L12 3Z" />
      <path d="M12 9.5V14" />
      <path d="M12 17.2v.3" />
    </svg>
  );
}

/** New individual — a four-point sparkle. */
export function SparkleIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="M12 3.5 13.8 10.2 20.5 12 13.8 13.8 12 20.5 10.2 13.8 3.5 12 10.2 10.2 12 3.5Z" />
    </svg>
  );
}

/* ---- Alert severity ---- */

export function SirenIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="M12 4a6 6 0 0 0-6 6v3.5L4 16.5h16l-2-3V10a6 6 0 0 0-6-6Z" />
      <path d="M10 19.5a2.2 2.2 0 0 0 4 0" />
      <path d="M12 4V2.5" />
    </svg>
  );
}

/* ---- Tiger / paw ---- */

export function PawIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <circle cx="6.6" cy="10.4" r="1.7" />
      <circle cx="17.4" cy="10.4" r="1.7" />
      <circle cx="8.7" cy="5.6" r="1.6" />
      <circle cx="15.3" cy="5.6" r="1.6" />
      <ellipse cx="12" cy="13.6" rx="3.6" ry="3" />
      <path d="M12 16.6c-1.6 0-2.4 1-2.6 2.4-.1.8.4 1.5 1.2 1.5h2.8c.8 0 1.3-.7 1.2-1.5-.2-1.4-1-2.4-2.6-2.4Z" />
    </svg>
  );
}

/** Brand glyph — three flowing stripes, the stripe-identity language. */
export function StripeLogoIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="M5.5 9.2c2.5-1.6 4.5.8 6.6-.6 1.6-1 3.4-.4 6.4-1.6" />
      <path d="M5 13.5c2.8-.9 4.3 1.3 6.9-.1 2-1.1 3.9-.3 7.1-1.3" />
      <path d="M6 17.4c2.4-.7 3.9.9 6-.2 1.8-1 3.3-.5 6-1.2" />
    </svg>
  );
}

/* ---- Privacy ---- */

/** Human-privacy guard — a quarantined frame is not wildlife data. */
export function ShieldIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="M12 3 4.5 6v5.2c0 4.4 3 8 7.5 9.8 4.5-1.8 7.5-5.4 7.5-9.8V6L12 3Z" />
      <path d="m9 12 2 2 4-4.5" />
    </svg>
  );
}

/* ---- Utility ---- */

export function CameraIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <rect x="3" y="5.5" width="18" height="13.5" rx="2" />
      <circle cx="12" cy="12" r="3.2" />
      <path d="m7.5 5.5 1.2-2h6.6l1.2 2" />
    </svg>
  );
}

export function BoltIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="M13 2.5 4.5 13.5H11L9.5 21.5 19 10.5h-6.5L13 2.5Z" />
    </svg>
  );
}

export function FolderIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.4l2 2.5h7.6A2.5 2.5 0 0 1 21 10v6.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5V7.5Z" />
      <path d="M3 10.5h18" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="M21 12a9 9 0 1 1-2.6-6.4" />
      <path d="M21 3v5h-5" />
    </svg>
  );
}

export function SquareIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <rect x="7" y="7" width="10" height="10" rx="2" />
    </svg>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="m15 6-6 6 6 6" />
    </svg>
  );
}

export function DownloadIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="M12 3v11" />
      <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
      <path d="M4 19h16" />
    </svg>
  );
}

export function PrinterIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="M6 8V3h12v5" />
      <rect x="4" y="8" width="16" height="7" rx="1.5" />
      <path d="M6 15h12v6H6z" />
      <path d="M17 11.5h.3" />
    </svg>
  );
}

/* ---- Alert / review status states ---- */

export function EyeIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function ClockIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

export function CheckCircleIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8.5 12 2.5 2.5L15.5 9" />
    </svg>
  );
}

export function XCircleIcon(props: IconProps) {
  return (
    <svg {...base(props)} aria-hidden>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m9.5 9.5 5 5M14.5 9.5l-5 5" />
    </svg>
  );
}

/** Alert status → icon (workflow states). */
export const STATUS_ICONS = {
  open: undefined, // rendered as a live dot elsewhere
  acknowledged: EyeIcon,
  under_review: ClockIcon,
  resolved: CheckCircleIcon,
  dismissed: XCircleIcon,
} as const;
