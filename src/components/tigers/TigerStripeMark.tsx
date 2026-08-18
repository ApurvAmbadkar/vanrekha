import { generateStripes } from "./stripe-mark";

interface TigerStripeMarkProps {
  tigerId: string;
  name: string;
  color: string;
}

/**
 * Generative stripe identity mark — the tiger's avatar.
 *
 * Deterministic SVG of flowing, stripe-like curves seeded from the tiger
 * ID (see stripe-mark.ts): same ID, same mark, everywhere. It is the
 * product's core premise — individual tigers identified by stripe
 * pattern — turned into the visual language.
 *
 * Honest by design: it is a generated mark, not a camera-trap photo, and
 * it says so. Real photos can slot in later by replacing the content of
 * this component with an <Image/>.
 */
export function TigerStripeMark({ tigerId, name, color }: TigerStripeMarkProps) {
  const stripes = generateStripes(tigerId);
  const bgId = `tiger-glow-${tigerId}`;
  return (
    <svg
      viewBox="0 0 240 240"
      className="h-full w-full"
      role="img"
      aria-label={`${name} (${tigerId}) — generated stripe identity mark, not a photo`}
    >
      <defs>
        <radialGradient id={bgId} cx="50%" cy="42%" r="72%">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0.05" />
        </radialGradient>
      </defs>

      {/* Plaque + tinted glow */}
      <rect x="6" y="6" width="228" height="228" rx="54" fill="#121a15" />
      <rect x="6" y="6" width="228" height="228" rx="54" fill={`url(#${bgId})`} />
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
        strokeOpacity="0.14"
        strokeWidth="1"
        strokeDasharray="2 5"
      />

      {/* Seeded stripe pattern — unique per tiger ID */}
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

      <text
        x="120"
        y="223"
        textAnchor="middle"
        fontSize="20"
        fontWeight="700"
        fill="#f1f4f2"
        className="data"
      >
        {tigerId}
      </text>
      <text
        x="120"
        y="234"
        textAnchor="middle"
        fontSize="7.5"
        letterSpacing="0.14em"
        fill="#5f6b64"
      >
        GENERATED MARK · NOT A PHOTO
      </text>
    </svg>
  );
}
