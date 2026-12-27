import { useEffect, useRef, useState } from "react";
import { drawPoster, paintRim, printSidewall } from "./sidewall";
import "./tyre-studio.css";

const slicks = [
  {
    name: "Soft",
    colour: "#ff3027",
    detail: "Quick warm-up and high grip for a short attack.",
  },
  {
    name: "Medium",
    colour: "#ffcb21",
    detail: "Balanced grip and wear for a flexible pit window.",
  },
  {
    name: "Hard",
    colour: "#f1eee7",
    detail: "Slower to warm up, but built for longer stints.",
  },
];

function attachStudio(button) {
  const [poster, canvas] = button.querySelectorAll("canvas");
  const plate = document.createElement("canvas");
  plate.width = plate.height = 1024;
  let wheel,
    frame,
    drag,
    stopped = false,
    angle = 0;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const saveData = navigator.connection?.saveData;
  const motion = () =>
    !saveData &&
    !reduce.matches &&
    document.documentElement.dataset.motion !== "paused";

  function draw(repaint = false) {
    if (wheel) wheel.draw(angle, repaint);
    else drawPoster(poster, plate, angle);
  }
  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    poster.width = Math.max(1, Math.round(button.clientWidth * ratio));
    poster.height = Math.max(1, Math.round(button.clientHeight * ratio));
    wheel?.resize(poster.width, poster.height);
    draw();
  }
  function pause() {
    cancelAnimationFrame(frame);
  }
  function spin(delta) {
    pause();
    if (!motion()) {
      angle += delta;
      draw();
      return;
    }
    const start = performance.now();
    const initial = angle;
    function animate(now) {
      const t = Math.max(0, Math.min(1, (now - start) / 630));
      angle = initial + delta * (1 - (1 - t) ** 4);
      draw();
      if (t < 1 && motion()) frame = requestAnimationFrame(animate);
    }
    frame = requestAnimationFrame(animate);
  }
  function start(event) {
    if (!event.isPrimary || event.button !== 0) return;
    pause();
    button.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, angle };
  }
  function move(event) {
    if (
      drag?.id !== event.pointerId ||
      !button.hasPointerCapture(event.pointerId)
    )
      return;
    const distance = event.clientX - drag.x;
    if (Math.abs(distance) > 4) drag.moved = true;
    angle = drag.angle - (distance * 2 * Math.PI) / button.clientWidth;
    draw();
  }
  function step(event) {
    if (!event.detail || !drag?.moved) spin(-Math.PI / 2);
    drag = null;
  }
  function preview(event) {
    if (event.pointerType === "mouse" && !drag && motion()) spin(-Math.PI / 3);
  }
  function cancel() {
    drag = null;
  }
  function usePoster() {
    pause();
    canvas.hidden = true;
    poster.hidden = false;
    wheel?.dispose();
    wheel = null;
    draw();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(button);
  button.addEventListener("pointerdown", start);
  button.addEventListener("pointerenter", preview);
  button.addEventListener("pointermove", move);
  button.addEventListener("click", step);
  button.addEventListener("pointercancel", cancel);
  window.addEventListener("frontwing-motion-changed", pause);
  reduce.addEventListener("change", pause);
  canvas.addEventListener("webglcontextlost", usePoster);
  if (!saveData && window.WebGL2RenderingContext) {
    import("./wheel")
      .then(({ createWheel }) => {
        if (stopped) return;
        wheel = createWheel(canvas, plate);
        if (!wheel) return;
        resize();
        canvas.hidden = false;
        poster.hidden = true;
        if (!drag && !angle && motion()) {
          angle = 0.9;
          spin(-0.9);
        }
      })
      .catch(() => {
        if (!stopped) usePoster();
      });
  }
  return {
    select(compound) {
      printSidewall(plate, compound);
      paintRim(plate);
      draw(true);
      if (wheel && motion() && !drag) spin(-Math.PI);
    },
    dispose() {
      stopped = true;
      pause();
      observer.disconnect();
      button.removeEventListener("pointerdown", start);
      button.removeEventListener("pointerenter", preview);
      button.removeEventListener("pointermove", move);
      button.removeEventListener("click", step);
      button.removeEventListener("pointercancel", cancel);
      window.removeEventListener("frontwing-motion-changed", pause);
      reduce.removeEventListener("change", pause);
      canvas.removeEventListener("webglcontextlost", usePoster);
      wheel?.dispose();
    },
  };
}

export function TyreStudio() {
  const [compound, select] = useState(slicks[0]);
  const holder = useRef(null);
  const studio = useRef(null);
  useEffect(() => {
    studio.current = attachStudio(holder.current);
    return () => studio.current.dispose();
  }, []);
  useEffect(() => studio.current.select(compound), [compound]);

  return (
    <figure className="tyre-studio" aria-label="Dry tyre compound guide">
      <button
        ref={holder}
        type="button"
        className="ts-wheel"
        aria-label={`Rotate the ${compound.name.toLowerCase()} tyre a quarter turn or drag horizontally to spin`}
      >
        <svg
          viewBox="-168 -168 336 336"
          className="ts-instrument"
          aria-hidden="true"
          fill="none"
        >
          <circle
            r="158"
            stroke="currentColor"
            opacity=".48"
            strokeDasharray="1 7.273"
            strokeWidth="6"
          />
          <circle r="151" stroke="currentColor" opacity=".28" />
          <circle
            r="151"
            stroke={compound.colour}
            pathLength="3"
            strokeDasharray=".96 2.04"
            strokeWidth="4"
            className="ts-sector"
            style={{ rotate: slicks.indexOf(compound) * 120 - 150 + "deg" }}
          />
          <path
            d="M0 -167v10M0 167v-10M167 0h-10M-167 0h10"
            stroke="currentColor"
            strokeWidth="2"
          />
        </svg>
        <canvas aria-hidden="true" />
        <canvas aria-hidden="true" hidden />
        <span>Drag to spin</span>
      </button>
      <figcaption>
        <span className="ts-label">Dry tyres</span>
        <div aria-live="polite" aria-atomic="true" key={compound.name}>
          <strong style={{ color: compound.colour }}>{compound.name}</strong>
          <p>{compound.detail}</p>
        </div>
        <div
          className="ts-options"
          role="group"
          aria-label="Choose a tyre compound"
        >
          {slicks.map((option) => (
            <button
              key={option.name}
              type="button"
              aria-label={option.name}
              title={option.name}
              aria-pressed={compound === option}
              style={{ "--compound": option.colour }}
              onClick={() => select(option)}
            >
              {option.name[0]}
            </button>
          ))}
        </div>
      </figcaption>
    </figure>
  );
}
