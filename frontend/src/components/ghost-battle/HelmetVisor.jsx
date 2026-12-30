import { memo, useId } from "react";

// The visor follows the driver's gaze. Keep the apex and mirror sight lines
// unobstructed. No extra render pass or full-screen blur on mobile.
export const HelmetVisor = memo(function HelmetVisor({ tint, wet = false }) {
  const id = useId();
  const seal =
    "M0 220 Q-6 55 100 32 C290 1 710 1 900 32 Q1006 55 1000 220 Q1005 439 907 469 Q852 490 630 499 L370 499 Q148 490 93 469 Q-5 439 0 220Z";
  return (
    <svg
      className="helmet-visor"
      viewBox="0 0 1000 500"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor="#0e1a26" stopOpacity=".64" />
          <stop offset=".23" stopColor="#477ea0" stopOpacity=".04" />
          <stop offset=".56" stopColor="#e3e0d7" stopOpacity=".01" />
          <stop offset=".92" stopColor="#101422" stopOpacity=".16" />
          <stop offset="1" stopColor="#0f141c" stopOpacity=".42" />
        </linearGradient>
      </defs>
      <path d={seal} fill={`url(#${id})`} />
      <path
        d={"M-10 -10H1010V510H-10Z " + seal}
        fill="#080a0f"
        fillRule="evenodd"
      />
      <path d={seal} fill="none" stroke="#252a32" strokeWidth="11" />
      <path
        d={seal}
        fill="none"
        stroke="#bdccda"
        opacity=".34"
        strokeWidth="1.8"
      />
      <path
        d="M96 28 Q312 -2 500 5 Q688 -2 904 28 L858 29 Q501 -3 142 29Z"
        fill={tint || "#da3021"}
      />
      <path
        fill="#ebf8ff"
        opacity=".12"
        d="M14 160 Q30 49 131 43 L291 26 L81 71 Z M781 35 L912 48 Q965 62 976 108 L921 62Z M15 311 Q26 441 121 467 Q32 419 15 311Z"
      />
      <path
        d="M160 40Q325 18 463 24M784 459Q942 466 976 355"
        stroke="#ebf8ff"
        strokeWidth="2"
        opacity=".21"
        fill="none"
      />
      {wet &&
        Array.from({ length: 32 }, (_, i) => (
          <ellipse
            key={i}
            cx={i % 2 ? 980 - ((i * 47) % 217) : 30 + ((i * 71) % 201)}
            cy={60 + ((i * 113) % 378)}
            rx={1 + (i % 4)}
            ry={1.5 + (i % 3)}
            fill="#a6bbc7"
            fillOpacity=".32"
            stroke="#ddebf6"
            strokeOpacity=".58"
          />
        ))}
    </svg>
  );
});
