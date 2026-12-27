import { useId, useState } from "react";
import "./track-relief.css";

export function TrackRelief({ circuit }) {
  const id = useId();
  const [plan, setPlan] = useState(false);
  const { x, y, angle } = circuit.start;
  const ref = "#" + id;
  return (
    <figure className="track-relief" data-plan={plan}>
      <svg
        viewBox={circuit.viewBox}
        role="img"
        aria-label={circuit.name + (plan ? " overhead" : " perspective")}
      >
        <defs>
          <path id={id} d={circuit.path} />
        </defs>
        <g fill="none" stroke="currentColor" strokeWidth="1.3" opacity=".45">
          <path d="M3 20V4H19 M421 4H437V20 M437 188V204H421 M19 204H3V188" />
          <path d="M3 100v8m-3-4h7M437 100v8m-4-4h7M216 4h8M216 204h8" />
        </g>
        <g className="track-relief__plane" fill="none" strokeLinejoin="round">
          <g className="track-relief__base" strokeWidth="13">
            <use href={ref} y="15" stroke="currentColor" />
            <use href={ref} y="13" stroke="#4b5054" />
            <use href={ref} y="11" stroke="#63686a" />
            <use href={ref} y="9" stroke="#898d8e" />
            <use href={ref} y="7" stroke="#a6aaab" />
            <use href={ref} y="5" stroke="#bfc1be" />
            <use href={ref} y="3" stroke="#d1d0ca" />
          </g>
          <use href={ref} stroke="currentColor" strokeWidth="14" />
          <use href={ref} stroke="#ecebe5" strokeWidth="12" />
          <use href={ref} stroke="#24282c" strokeWidth="8.5" />
          <use
            href={ref}
            stroke="#dddcd7"
            strokeWidth="1.2"
            strokeDasharray="4 5"
          />
          <path className="track-flyby" d={circuit.path} stroke="#ff4935"
            strokeWidth="5" strokeLinecap="round" pathLength="1" strokeDasharray=".065 .935"/>
          {circuit.hasTimingLine && (
            <g transform={`translate(${x} ${y}) rotate(${angle})`}>
              <path stroke="#efeee8" strokeWidth="10" d="M0 -12V12" />
              <path
                stroke="var(--brand-red, #e10600)"
                strokeWidth="7"
                d="M0 -10V10"
              />
            </g>
          )}
        </g>
      </svg>
      <figcaption>
        {circuit.hasTimingLine ? (
          <span className="track-relief__key">Start / finish</span>
        ) : (
          <a href="/studio/credits.txt">Circuit layout</a>
        )}
        <button
          type="button"
          aria-label="Use overhead circuit view"
          aria-pressed={plan}
          onClick={() => setPlan(!plan)}
        >
          <span aria-hidden="true">3D</span>
          <span aria-hidden="true">Plan</span>
        </button>
      </figcaption>
    </figure>
  );
}
