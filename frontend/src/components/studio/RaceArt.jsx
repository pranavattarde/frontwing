import { useId } from "react";

// Pan the separate depth layers without moving the layout or the hit areas.
export function panArt(event) {
  const el = event.currentTarget;
  if (
    event.pointerType !== "mouse" ||
    document.documentElement.dataset.motion === "paused" ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;
  const rect = el.getBoundingClientRect();
  el.style.setProperty(
    "--lean",
    ((2 * (event.clientX - rect.left)) / rect.width - 1).toFixed(3),
  );
  el.style.setProperty(
    "--rise",
    (1 - (2 * (event.clientY - rect.top)) / rect.height).toFixed(3),
  );
}

export function resetArt(event) {
  event.currentTarget.style.removeProperty("--lean");
  event.currentTarget.style.removeProperty("--rise");
}

export const parallax = { onPointerMove: panArt, onPointerLeave: resetArt };

export function Chequers() {
  const id = useId();
  return (
    <svg
      className="race-flag"
      aria-hidden="true"
      viewBox="0 0 1200 360"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <pattern
          id={id}
          x="0"
          width="144"
          height="144"
          patternUnits="userSpaceOnUse"
        >
          <path d="M0 0h72v72H0zM72 72h72v72H72z" fill="currentColor" />
        </pattern>
      </defs>
      <path d="M0 0h1200v360H0z" fill={"url(#" + id + ")"} />
    </svg>
  );
}

export function Slipstream({ className = "" }) {
  return (
    <svg
      className={"race-slip " + className}
      aria-hidden="true"
      viewBox="0 0 1000 300"
      preserveAspectRatio="none"
      fill="none"
      stroke="currentColor"
    >
      {Array.from({ length: 31 }, (_, i) => (
        <path
          key={i}
          pathLength="1"
          strokeWidth={i % 6 ? 0.72 : 1.75}
          d={`M-20 ${235 + i * 2} C300 ${220 - i * 8} 562 ${126 + i * 10} 1020 ${i * 4 - 10}`}
        />
      ))}
    </svg>
  );
}
