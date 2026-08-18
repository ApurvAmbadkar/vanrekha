import { generateStripes } from "@/components/tigers/stripe-mark";

/**
 * Brand mark — the reserve's own "identity mark", generated with the same
 * stripe-generation approach as the per-tiger identity marks (fixed seed,
 * so the mark is stable). Same hand designed both: plaque, dashed
 * telemetry ring, flowing stripes in the deep forest-green accent.
 */
export function BrandMark({ className }: { className?: string }) {
  const color = "#5f9d68";
  const stripes = generateStripes("PENCH-TIGER-INTELLIGENCE");
  return (
    <svg viewBox="0 0 240 240" className={className} aria-hidden>
      <rect x="6" y="6" width="228" height="228" rx="54" fill="#121a15" />
      <rect
        x="6"
        y="6"
        width="228"
        height="228"
        rx="54"
        fill="none"
        stroke="#24302a"
        strokeWidth="1.5"
      />
      <circle
        cx="120"
        cy="112"
        r="88"
        fill="none"
        stroke={color}
        strokeOpacity="0.18"
        strokeWidth="1"
        strokeDasharray="2 5"
      />
      {stripes.map((s, i) => (
        <path
          key={i}
          d={s.d}
          fill="none"
          stroke={color}
          strokeWidth={s.width}
          strokeLinecap="round"
          opacity={s.opacity}
        />
      ))}
    </svg>
  );
}
