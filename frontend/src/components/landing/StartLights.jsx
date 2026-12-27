import { useCallback, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { FrontWingLogo } from "../FrontWingLogo";
import "./start-lights.css";

// All ten lenses share the same moulding. Concentric dashes form the LED
// rings without animating a separate DOM element for every diode.
function Signals() {
  const id = useId().replaceAll(":", "");
  return (
    <div className="fw-start__gantry">
      <div className="fw-start__plate">
        <FrontWingLogo variant="mark" size={28} />
        FrontWing
      </div>
      <svg viewBox="0 0 590 216" width="590" height="216" fill="none">
        <defs>
          <g id={id + "housing"}>
            <path fill="#383b3f" d="M7 0h94l7 7v194l-7 10H7l-7-10V7Z" />
            <path fill="#181a1d" d="M8 2h92l6 6v191l-6 8H8l-6-8V8Z" />
            <path stroke="#65696c" d="M2 8l6-6h92l6 6M2 106h104" />
            <path stroke="#08090a" d="M2 104h104M8 207h92" />
            {[9, 99].map((x) =>
              [9, 198].map((y) => (
                <circle
                  key={x + "-" + y}
                  cx={x}
                  cy={y}
                  r="2.1"
                  stroke="#747577"
                  fill="#0b0c0e"
                />
              )),
            )}
          </g>
          <g id={id + "reflector"}>
            <circle r="47" fill="#090a0c" stroke="#424548" />
            <path fill="#303337" d="M-45-8a46 46 0 0190 0Q0-35-45-8" />
            <circle
              cy="2"
              r="40"
              fill="#120e10"
              stroke="#020204"
              strokeWidth="3"
            />
            <path
              d="M-38 22a44 44 0 0076 0"
              stroke="#55575a"
              strokeWidth="1.5"
            />
          </g>
          <g id={id + "diodes"} stroke="currentColor" strokeWidth="3.2">
            {[6, 11, 16, 21, 26, 31, 36].map((r) => (
              <circle key={r} cy="2" r={r} strokeDasharray="3.3 1.8" />
            ))}
            <circle r="1" cy="2" />
          </g>
          <g id={id + "lit"}>
            <circle cy="2" r="40" fill="#c30905" stroke="#fc3821" />
            <use href={"#" + id + "diodes"} color="#ff6143" />
            <path d="M-44-7a45 45 0 0188 0Q0-34-44-7" fill="#771407" />
            <path d="M-42 25a49 49 0 0084 0" stroke="#9e1c0e" strokeWidth="2" />
          </g>
        </defs>
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i} transform={`translate(${5 + i * 118} 2)`}>
            <use href={"#" + id + "housing"} />
            {[53, 154].map((y) => (
              <g key={y} transform={`translate(54 ${y})`}>
                <use href={"#" + id + "reflector"} />
                <use href={"#" + id + "diodes"} color="#372325" />
              </g>
            ))}
          </g>
        ))}
        <g className="fw-start__cut">
          {[0, 1, 2, 3, 4].map((i) => (
            <g
              key={i}
              className="fw-start__lamps"
              style={{ "--arm": 215 + 255 * i + "ms" }}
            >
              <use href={"#" + id + "lit"} x={59 + i * 118} y="55" />
              <use href={"#" + id + "lit"} x={59 + i * 118} y="156" />
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
}

function Grid() {
  return (
    <div className="fw-start__asphalt">
      <svg
        width="100%"
        height="100%"
        viewBox="0 0 1200 440"
        preserveAspectRatio="none"
        fill="none"
      >
        <path d="M580 0 0 336V0zm40 0 580 336V0Z" fill="#101113" />
        <path d="M0 336 580 0m40 0 580 336" stroke="#a9a7a0" strokeWidth="3" />
        <path d="M0 331 580 0 0 282zm1200 0L620 0l580 282Z" fill="#b0140d" />
        <path
          d="M598 0 365 440M602 0l233 440"
          stroke="#252629"
          strokeWidth="15"
        />
        <g stroke="#87878a">
          <path d="M532 85l9-7h36l-4 7m62 27-4-10h56l14 10" strokeWidth="2" />
          <path
            d="m414 185 30-24h101l-13 24m147 52-16-32h137l43 32"
            strokeWidth="4"
          />
          <path
            d="m202 372 76-64h210l-30 64m252 68-19-50h308l57 50"
            strokeWidth="7"
          />
        </g>
        <path d="M382 124h436" stroke="#d6d5d0" strokeWidth="3" />
      </svg>
    </div>
  );
}

const REDUCED = "(prefers-reduced-motion: reduce)";
export function StartLights({ onFinish, quiet }) {
  const callback = useRef(onFinish);
  const done = useRef(false);
  const skip = quiet || window.matchMedia(REDUCED).matches;
  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    callback.current();
  }, []);
  useEffect(() => {
    callback.current = onFinish;
  }, [onFinish]);
  useEffect(() => {
    if (skip) {
      finish();
      return;
    }
    // No scrolling or focus trap. The first user action goes straight through
    // to the page. The timeout also works if CSS animations were suppressed.
    const life = new AbortController();
    const options = { signal: life.signal, passive: true };
    const timer = window.setTimeout(finish, 2460);
    for (const event of ["wheel", "touchmove", "scroll", "keydown"]) {
      window.addEventListener(event, finish, options);
    }
    window.matchMedia(REDUCED).addEventListener("change", finish, options);
    return () => {
      window.clearTimeout(timer);
      life.abort();
    };
  }, [skip, finish]);
  if (skip) return null;
  return createPortal(
    <div className="fw-start">
      <div className="fw-start__scene" aria-hidden="true">
        <div className="fw-start__sky">
          <div className="fw-start__truss" />
        </div>
        <Grid />
        <Signals />
      </div>
      <button type="button" className="fw-start__skip" onClick={finish}>
        Skip intro
        <svg
          viewBox="0 0 20 14"
          width="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="m2 1 6 6-6 6m8-12 6 6-6 6" />
        </svg>
      </button>
    </div>,
    document.body,
  );
}
