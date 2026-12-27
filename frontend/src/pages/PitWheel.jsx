import { useEffect, useRef } from "react";
import { shotAt } from "@/components/landing/sequence";
import { Slipstream } from "@/components/studio/RaceArt";

// Borrow the steering shot from chapter four. Draw only in response to
// movement, so reading a long investigation never needs an animation loop.
export function PitWheel() {
  const canvas = useRef(null);
  useEffect(() => {
    const el = canvas.current;
    const hero = el.closest("header");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const controller = new AbortController();
    const { signal } = controller;
    const shot = { ...shotAt(4), x: 0.5, y: 0.5, w: 0.83, h: 0.79 };
    let frame,
      stage,
      dx = 0,
      dy = 0;
    function release() {
      cancelAnimationFrame(frame);
      frame = 0;
      stage?.dispose();
      stage = null;
      el.removeAttribute("data-ready");
    }
    function render() {
      frame = 0;
      if (!stage || signal.aborted || !el.clientWidth) return;
      try {
        stage.draw({
          shot,
          ms: 16,
          progress: 4,
          dx,
          dy,
          velocity: 0,
          moving: false,
          dark: true,
          option: 1,
          selection: 1,
          hover: 0,
          throttle: 0,
        });
        if (!el.hasAttribute("data-ready")) el.dataset.ready = "true";
      } catch {
        release();
      }
    }
    function schedule() {
      if (stage && !frame) frame = requestAnimationFrame(render);
    }
    function steer(event) {
      if (
        event.pointerType !== "mouse" ||
        !stage ||
        motion.matches ||
        document.documentElement.dataset.motion === "paused"
      )
        return;
      const box = hero.getBoundingClientRect();
      dx = (2 * (event.clientX - box.left)) / box.width - 1;
      dy = 1 - (2 * (event.clientY - box.top)) / box.height;
      schedule();
    }
    function center() {
      dx = dy = 0;
      schedule();
    }
    async function load() {
      if (!window.WebGL2RenderingContext || navigator.connection?.saveData)
        return;
      try {
        const { stageRenderer } = await import("@/components/landing/stage");
        if (signal.aborted) return;
        const next = await stageRenderer(el, signal);
        if (signal.aborted) return next.dispose();
        stage = next;
        schedule();
      } catch {
        release();
      }
    }
    let requested = false;
    const observer = new ResizeObserver(() => {
      if (!el.clientWidth) return;
      if (!requested) {
        requested = true;
        load();
      } else schedule();
    });
    observer.observe(el);
    hero.addEventListener("pointermove", steer, { signal, passive: true });
    hero.addEventListener("pointerleave", center, { signal });
    el.addEventListener("webglcontextlost", release, { signal });
    motion.addEventListener("change", center, { signal });
    window.addEventListener("frontwing-motion-changed", center, { signal });
    return () => {
      controller.abort();
      observer.disconnect();
      release();
    };
  }, []);
  return (
    <div className="pit-wheel" aria-hidden="true">
      <Slipstream />
      <canvas ref={canvas} />
      <img alt="" src="/studio/view-0.webp" />
    </div>
  );
}
