/**
 * The sun of the company's logo as a ring of rays around a face or a clock. Lit rays show how far
 * something has come; `side` lights the rays the person should move towards.
 */
const RAYS = 48;

export type RingSide = "left" | "right" | "bottom";
/** Middle of each side, in degrees clockwise from the top. */
const SIDES: Record<RingSide, number> = { right: 90, bottom: 180, left: 270 };

export function SunRing({ progress, side = null, done = false, className = "" }: { progress: number; side?: RingSide | null; done?: boolean; className?: string }) {
  const lit = Math.round(progress * RAYS);
  return (
    <svg viewBox="0 0 200 200" aria-hidden="true" className={className}>
      {Array.from({ length: RAYS }, (_, i) => {
        const angle = (i / RAYS) * 360;
        const near = side !== null && Math.abs(((angle - SIDES[side] + 540) % 360) - 180) <= 42;
        const long = i % 2 === 0;
        const look = done ? "stroke-[#5fb424]" : near ? "stroke-[#ffdd8a] sun-ray-near" : i < lit ? "stroke-[#feab02]" : "stroke-white/20";
        return (
          <line
            key={i}
            x1="100"
            x2="100"
            y1={near ? 1 : long ? 4 : 8}
            y2="16"
            strokeWidth="3.4"
            strokeLinecap="round"
            transform={`rotate(${angle} 100 100)`}
            className={`transition-[stroke] duration-300 ${look}`}
          />
        );
      })}
    </svg>
  );
}
