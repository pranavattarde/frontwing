import { useEffect, useRef, useState } from "react";
import { angles, nearestAngle, stepPose } from "./camera";
import { CarControls } from "./CarControls";

const finishes = [
  ["Racing blue", "#123a85"],
  ["Titanium", "#d4d4d0"],
  ["Rosso", "#dc1006"],
  ["Carbon", "#363a43"],
];

function rig(el, canvas, report, setShot, setParts) {
  const life = new AbortController();
  const { signal } = life;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const quiet = () =>
    reduced.matches || document.documentElement.dataset.motion === "paused";
  let scene,
    frame = 0,
    last = 0,
    drag,
    visible = false,
    starting = false;
  let target = { ...angles[0] },
    current = { ...target },
    shot = 0,
    color = 0;
  let intro = true,
    free = false,
    dx = 0,
    dy = 0;
  // Direct manipulation always wins. The opening angle alone responds
  // to fine pointers and scroll, so named inspection views stay precise.
  function follow() {
    if (free || shot !== 0 || drag || !visible) return;
    const scroll = Math.min(1, Math.max(0, window.scrollY / el.clientHeight));
    const yaw = nearestAngle(
      current.yaw,
      angles[0].yaw + (quiet() ? 0 : dx * 0.14 + scroll * 0.31),
    );
    const pitch = angles[0].pitch + (quiet() ? 0 : dy * 0.09 + scroll * 0.28);
    target = { yaw, pitch };
    wake();
  }
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = last = 0;
  };
  const wake = () => {
    if (!visible || document.hidden || signal.aborted) return;
    if (!scene && !starting) start();
    if (!frame && scene) frame = requestAnimationFrame(draw);
  };
  function dispose() {
    stop();
    scene?.dispose();
    scene = null;
  }
  function fallback() {
    dispose();
    if (signal.aborted) return;
    starting = true;
    report("still");
    setShot(shot);
  }
  async function start() {
    starting = true;
    if (navigator.connection?.saveData || !window.WebGL2RenderingContext)
      return fallback();
    try {
      const gl = canvas.getContext("webgl2", {
        alpha: true,
        antialias: true,
        powerPreference: "low-power",
      });
      if (!gl) return fallback();
      const { createScene } = await import("./scene");
      if (signal.aborted) return;
      const result = await createScene(canvas, signal, gl, el);
      if (signal.aborted) return result.dispose();
      scene = result;
      setParts(scene.parts);
      if (!quiet() && intro)
        current = { yaw: target.yaw - 0.11, pitch: target.pitch + 0.09 };
      wake();
    } catch {
      fallback();
    }
  }
  function draw(time) {
    frame = 0;
    const delta = last ? Math.max(1, Math.min(time - last, 65)) : 16;
    last = time;
    current = stepPose(current, target, delta, quiet() || Boolean(drag));
    const moving = current.pitch !== target.pitch || current.yaw !== target.yaw;
    try {
      scene.draw(
        current,
        finishes[color][1],
        moving || Boolean(drag),
        document.documentElement.dataset.theme === "dark",
      );
    } catch {
      return fallback();
    }
    if (intro) {
      intro = false;
      report("interactive");
    }
    if (moving) wake();
    else last = 0;
  }
  function select(i) {
    scene?.parts.wide();
    free = false;
    dx = dy = 0;
    shot = i;
    target = { ...angles[i], yaw: nearestAngle(current.yaw, angles[i].yaw) };
    setShot(i);
    wake();
  }
  function orbit(yaw, pitch) {
    free = true;
    target = { yaw, pitch: Math.min(1.57, Math.max(0.045, pitch)) };
    setShot(-1);
    wake();
  }
  function release(e) {
    if (drag && e.pointerId === drag.id) {
      drag = null;
      wake();
    }
  }
  el.addEventListener(
    "pointerdown",
    (event) => {
      if (!scene || !event.isPrimary || event.button !== 0) return;
      el.setPointerCapture(event.pointerId);
      drag = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        ...current,
      };
    },
    { signal },
  );
  el.addEventListener(
    "pointermove",
    (event) => {
      if (!scene) return;
      if (
        !drag &&
        !free &&
        shot === 0 &&
        event.pointerType === "mouse" &&
        !quiet()
      ) {
        const box = el.getBoundingClientRect();
        dx = (event.clientX - box.left) / box.width - 0.5;
        dy = (event.clientY - box.top) / box.height - 0.5;
        follow();
      }
      if (event.pointerId !== drag?.id) return;
      const moveX = event.clientX - drag.x,
        moveY = event.clientY - drag.y;
      if (Math.hypot(moveX, moveY) > 5)
        orbit(
          drag.yaw - (moveX * 5.5) / el.clientWidth,
          drag.pitch +
            (event.pointerType === "touch"
              ? 0
              : (moveY * 2.2) / el.clientHeight),
        );
    },
    { signal },
  );
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
    el.addEventListener(type, release, { signal });
  el.addEventListener(
    "pointerleave",
    () => {
      dx = dy = 0;
      if (!quiet()) follow();
    },
    { signal },
  );
  window.addEventListener(
    "scroll",
    () => {
      if (!quiet()) follow();
    },
    { passive: true, signal },
  );
  el.addEventListener(
    "keydown",
    (e) => {
      if (
        !scene ||
        !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home"].includes(
          e.key,
        )
      )
        return;
      e.preventDefault();
      if (e.key === "Home") return select(0);
      orbit(
        target.yaw +
          (e.key === "ArrowLeft" ? 0.18 : e.key === "ArrowRight" ? -0.18 : 0),
        target.pitch +
          (e.key === "ArrowUp" ? 0.1 : e.key === "ArrowDown" ? -0.1 : 0),
      );
    },
    { signal },
  );
  el.addEventListener(
    "dblclick",
    () => {
      if (!el.dataset.part) select(0);
    },
    { signal },
  );
  canvas.addEventListener("webglcontextlost", fallback, { signal });
  const sync = () => {
    if (visible && !document.hidden) wake();
    else stop();
  };
  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    follow();
    sync();
  });
  io.observe(el);
  const size = new ResizeObserver(wake);
  size.observe(el);
  const refresh = () => {
    follow();
    wake();
  };
  const theme = new MutationObserver(refresh);
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-motion"],
  });
  document.addEventListener("visibilitychange", sync, { signal });
  reduced.addEventListener("change", refresh, { signal });
  return {
    select,
    paint(i) {
      color = i;
      wake();
    },
    destroy() {
      life.abort();
      io.disconnect();
      size.disconnect();
      theme.disconnect();
      dispose();
    },
  };
}

export function ShowCar() {
  const frame = useRef(),
    canvas = useRef(),
    director = useRef();
  const [mode, setMode] = useState("loading");
  const [shot, setShot] = useState(0);
  const [color, setColor] = useState(0);
  const [parts, setParts] = useState(null);
  const playable = mode === "interactive";
  useEffect(() => {
    if (!window.ResizeObserver || !window.IntersectionObserver) {
      setMode("still");
      director.current = { select: setShot };
      return;
    }
    const controls = rig(
      frame.current,
      canvas.current,
      setMode,
      setShot,
      setParts,
    );
    director.current = controls;
    return () => controls.destroy();
  }, []);
  return (
    <figure
      className="showcar"
      data-mode={mode}
      aria-label="FrontWing concept car"
    >
      <div
        className="showcar-image"
        ref={frame}
        tabIndex={playable ? 0 : undefined}
        role={playable ? "group" : "img"}
        aria-label={
          playable
            ? "Rotate the car with the arrow keys. Home resets the view."
            : "FrontWing single-seater, " +
              angles[Math.max(0, shot)].name +
              " view"
        }
      >
        {!playable && (
          <img
            alt=""
            fetchpriority="high"
            src={"/studio/view-" + Math.max(shot, 0) + ".webp"}
          />
        )}
        <canvas ref={canvas} aria-hidden="true" />
      </div>
      {playable && parts && <CarControls parts={parts} />}
      <figcaption>
        <div className="view-selector" role="group" aria-label="Car camera">
          {angles.map(({ name }, i) => (
            <button
              type="button"
              key={name}
              aria-pressed={shot === i}
              onClick={() => director.current?.select(i)}
            >
              {name}
            </button>
          ))}
        </div>
        {playable && (
          <div className="paint-selector" role="group" aria-label="Car finish">
            {finishes.map(([name, value], i) => (
              <button
                type="button"
                key={name}
                aria-label={name + " finish"}
                title={name}
                aria-pressed={color === i}
                style={{ "--paint": value }}
                onClick={() => {
                  setColor(i);
                  director.current?.paint(i);
                }}
              />
            ))}
          </div>
        )}
      </figcaption>
      <span className="orbit-hint" aria-hidden="true">
        {playable ? (
          <>
            <svg
              viewBox="0 0 40 20"
              width="34"
              fill="none"
              stroke="currentColor"
            >
              <ellipse
                cx="20"
                cy="10"
                rx="18"
                ry="6"
                transform="rotate(-12 20 10)"
              />
              <circle cx="20" cy="10" r="2" fill="currentColor" />
              <path d="m7 9-5 3-1-5" />
            </svg>{" "}
            Drag to rotate
          </>
        ) : (
          "FW / 01"
        )}
      </span>
    </figure>
  );
}
