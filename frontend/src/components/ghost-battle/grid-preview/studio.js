import { garageSpec } from "../garageModels";
import { createScene } from "../../studio/scene";
import { worksBlue } from "../../studio/finish";

// Garage and briefing use the same lightweight renderer. Repaint without
// decoding another car on every selection. The garage's zero faces the nose.
export async function createStudio(canvas, fallback, signal) {
  const context = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  if (!context) throw new Error("WebGL unavailable");
  const model = await createScene(canvas, signal, context);
  let frame,
    target,
    failed = false,
    colour;
  let yaw = 54,
    pitch = 13;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const motionAllowed = () =>
    !reduced.matches && document.documentElement.dataset.motion !== "paused";
  function fail() {
    failed = true;
    cancelAnimationFrame(frame);
    fallback();
  }
  function draw() {
    if (failed || !colour) return;
    try {
      model.draw(
        { yaw: ((yaw - 90) * Math.PI) / 180, pitch: (pitch * Math.PI) / 180 },
        colour,
        Boolean(target),
        document.documentElement.dataset.theme === "dark",
      );
    } catch {
      fail();
    }
  }
  function settle() {
    if (!target) return;
    cancelAnimationFrame(frame);
    yaw = target.yaw;
    pitch = target.pitch;
    target = null;
    draw();
  }
  function aim(nextYaw, nextPitch, animate) {
    cancelAnimationFrame(frame);
    target = { yaw: nextYaw, pitch: nextPitch };
    if (
      !animate ||
      !motionAllowed() ||
      (nextYaw === yaw && nextPitch === pitch)
    )
      return settle();
    const start = performance.now();
    const from = { yaw, pitch };
    const arc = ((nextYaw - yaw + 540) % 360) - 180;
    function advance(time) {
      if (failed) return;
      const t = Math.max(0, (time - start) / 390);
      if (t >= 1 || !motionAllowed()) return settle();
      const mix = t * t * (3 - 2 * t);
      yaw = from.yaw + mix * arc;
      pitch = from.pitch + mix * (nextPitch - from.pitch);
      draw();
      if (!failed) frame = requestAnimationFrame(advance);
    }
    frame = requestAnimationFrame(advance);
  }

  const theme = new MutationObserver(draw);
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  const resize = new ResizeObserver(draw);
  resize.observe(canvas);
  canvas.addEventListener("webglcontextlost", fail);
  reduced.addEventListener("change", settle);
  window.addEventListener("frontwing-motion-changed", settle);
  return {
    parts: model.parts,
    aim,
    setTeam(name, paint) {
      if (failed) return false;
      if (!name) {
        colour = worksBlue;
        model.livery();
        draw();
        return !failed;
      }
      const spec = garageSpec(name, paint);
      const rb22 = /red bull|rbr/i.test(name);
      colour = rb22 ? worksBlue : spec.base;
      const label = name.replace(
        /-AMG Petronas F1 Team| Formula 1 Team| F1 Team$/gi,
        "",
      );
      if (rb22) model.livery(label, "#ed2016", "#0b1225", 0);
      else
        model.livery(
          label,
          spec.accent,
          spec.detail,
          (spec.sweep - 0.17) * 3.6,
        );
      draw();
      return !failed;
    },
    dispose() {
      cancelAnimationFrame(frame);
      resize.disconnect();
      canvas.removeEventListener("webglcontextlost", fail);
      reduced.removeEventListener("change", settle);
      window.removeEventListener("frontwing-motion-changed", settle);
      theme.disconnect();
      model.dispose();
    },
  };
}
