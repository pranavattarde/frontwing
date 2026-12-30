import {
  chapterAt,
  clamp,
  finish,
  mix,
  ramp,
  restingPoint,
  shotAt,
  storyPoint,
} from "./sequence.js";
import { createMechanics } from "../studio/mechanics.js";
import { inspectionShot } from "./inspection.js";

// Use the document's scroll position as the playhead. No wheel interception,
// snapping or frame loop when the user stops interacting.
export function directTour(root, publish, initialChapter) {
  const element = root.querySelector(".tour-stage");
  const canvas = root.querySelector("canvas");
  const header = document.querySelector(".desk-mast");
  const handle = root.querySelector(".tour-control");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const life = new AbortController(),
    { signal } = life;
  const quiet = () =>
    motion.matches || document.documentElement.dataset.motion === "paused";
  const mechanics = createMechanics(wake, quiet(), "front");
  const inspect = inspectionShot();
  let renderer,
    raf = 0,
    time = 0,
    visible = true,
    down,
    dragged = false,
    handled = false,
    chapter = -1,
    loading = false;
  let top = 0,
    extent = 0,
    target = 0,
    lastTarget = 0,
    position = 0,
    start = 1,
    dx = 0,
    dy = 0,
    hover = 0;
  let x = 0,
    y = 0,
    hot = 0,
    rotation = 0,
    twist = 0,
    throttle = 0,
    impulse = 0,
    option = 0;
  let lastLayout = "",
    width = 0,
    height = 0,
    settle = 0,
    selection = 0;
  let lab = "",
    level = 0,
    flow = 0,
    section = 0,
    wing = 0,
    flap = 0,
    distance = 0;
  const posters = [0, 2, 0, 3, 2, 1];
  function poster() {
    root.querySelector(".tour-still").src =
      "/studio/view-" + posters[Math.max(0, chapter)] + ".webp";
  }
  function stop() {
    cancelAnimationFrame(raf);
    raf = time = 0;
  }
  function wake() {
    if (!signal.aborted && visible && !document.hidden && !raf)
      raf = requestAnimationFrame(tick);
  }
  function fallback() {
    if (signal.aborted) return;
    renderer?.dispose();
    renderer = null;
    clearParts();
    root.dataset.graphics = "still";
    poster();
  }
  async function load() {
    if (loading || signal.aborted) return;
    loading = true;
    if (!window.WebGL2RenderingContext || navigator.connection?.saveData)
      return fallback();
    try {
      const { stageRenderer } = await import("./stage");
      if (signal.aborted) return;
      const scene = await stageRenderer(canvas, signal);
      if (signal.aborted) return scene.dispose();
      renderer = scene;
      wake();
    } catch {
      fallback();
    }
  }
  function resize() {
    const nav = header?.offsetHeight || 0;
    root.style.setProperty("--mast", nav + "px");
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    top = root.getBoundingClientRect().top + window.scrollY - nav;
    extent = root.offsetHeight - element.offsetHeight;
    lastLayout = "";
    scroll();
  }
  function scroll() {
    const next = storyPoint(window.scrollY, top, extent);
    if (next !== lastTarget) {
      mechanics.wide();
      rotation = 0;
      target = lastTarget = next;
      clearTimeout(settle);
      if (!quiet() && Math.abs(next - chapterAt(next)) > 0.18) {
        settle = setTimeout(() => {
          target = restingPoint(next);
          wake();
        }, 175);
      }
    }
    wake();
  }
  function go(index) {
    const value = clamp(index, 0, finish);
    window.scrollTo({
      top: top + (extent * value) / finish,
      behavior: quiet() ? "instant" : "smooth",
    });
  }
  function tick(now) {
    raf = 0;
    const ms = time ? clamp(now - time, 1, 160) : 16;
    time = now;
    const still = quiet();
    mechanics.setQuiet(still);
    const previous = position;
    const ease = (a, b, response) =>
      still || Math.abs(a - b) < 0.0006
        ? b
        : a + (b - a) * (1 - Math.exp(-ms / response));
    position = ease(position, target, 62);
    start = still ? 1 : clamp(start + ms / 820);
    dx = ease(dx, still ? 0 : x, 100);
    dy = ease(dy, still ? 0 : y, 100);
    hover = ease(hover, still ? 0 : hot, 95);
    twist = ease(twist, rotation, 66);
    selection = ease(selection, option, 108);
    impulse = ease(impulse, 0, 290);
    throttle += impulse * ms * 0.016;
    const i = chapterAt(position);
    if (i !== chapter) {
      if (chapter === 0) clearParts();
      chapter = i;
      if (chapter !== 0) lab = "";
      root.dataset.chapter = String(i);
      publish(i);
      if (!renderer) poster();
    }
    const p = still ? i : position;
    const departure = p - i;
    const fade = 1 - ramp(Math.abs(departure), 0.24, 0.53) * 0.94;
    const velocity = still ? 0 : clamp((position - previous) * 32, -1, 1);
    const mobile = width <= 720 && height > 355;
    const shot = shotAt(p, mobile, ramp(start));
    // Return to the original camera as soon as the car enters the next
    // chapter. Dragging stays additive throughout either inspection.
    const experiment =
      i === 0 && renderer && root.dataset.start !== "waiting" ? lab : "";
    const viewWeight = 1 - ramp(p, 0.03, 0.42);
    const airGoal = experiment === "air" ? viewWeight : 0;
    const scanGoal = experiment === "scan" ? viewWeight : 0;
    const wingGoal = experiment === "front" ? viewWeight : 0;
    flow = ease(flow, airGoal, 105);
    section = ease(section, scanGoal, 105);
    wing = ease(wing, wingGoal, 105);
    if (wingGoal > 0) flap = ease(flap, level, 75);
    const weight = flow + section;
    const blowing = experiment === "air" && airGoal > 0 && level > 0 && !still;
    if (blowing) distance = (distance + (ms * level) / 475) % 1;
    const studying = wingGoal > 0 && !still;
    if (studying) distance = (distance + ms / 1050) % 1;
    shot.yaw = shot.yaw * (1 - weight) - 0.25 * flow - 0.46 * section;
    shot.pitch = shot.pitch * (1 - weight) + 0.15 * flow + 0.32 * section;
    shot.bank = mix(shot.bank, -0.012, weight);
    shot.y = mix(shot.y, 0.47, weight);
    shot.w *= 1 - 0.05 * weight;
    shot.h *= 1 - 0.1 * weight;
    shot.yaw += twist;
    const state = mechanics.snapshot();
    const inspection =
      wingGoal > 0
        ? "front"
        : interactive() && state.inspect
          ? state.selected
          : null;
    const zooming = inspect(
      shot,
      inspection,
      ease,
      viewWeight,
      mobile,
      lab === "front" ? twist : 0,
    );
    const manual = interactive() && mechanics.advance(ms);
    const moving =
      blowing ||
      studying ||
      manual ||
      zooming ||
      wing !== wingGoal ||
      (wingGoal > 0 && flap !== level) ||
      flow !== airGoal ||
      section !== scanGoal ||
      position !== target ||
      selection !== option ||
      dx !== (still ? 0 : x) ||
      dy !== (still ? 0 : y) ||
      hover !== (still ? 0 : hot) ||
      twist !== rotation ||
      impulse !== 0 ||
      start < 1;
    const layout = [
      p,
      dx,
      dy,
      shot.yaw,
      weight,
      velocity,
      fade,
      shot.h,
      shot.w,
    ].join(",");
    if (lastLayout !== layout) {
      lastLayout = layout;
      const style = root.style;
      style.setProperty("--travel", String(p));
      style.setProperty("--percent", String(p / finish));
      style.setProperty("--depart", String(departure));
      style.setProperty("--visibility", String(fade));
      style.setProperty("--pan-x", String(dx));
      style.setProperty("--pan-y", String(dy));
      style.setProperty("--drift", String(velocity));
      style.setProperty("--car-x", shot.x * 100 + "%");
      style.setProperty("--car-y", shot.y * 100 + "%");
      style.setProperty("--car-w", shot.w * 100 + "%");
      style.setProperty("--car-h", shot.h * 100 + "%");
      style.setProperty("--bank", shot.bank + "rad");
      style.setProperty("--gear", String(i));
    }
    if (renderer) {
      try {
        renderer.draw({
          shot,
          ms,
          progress: p,
          dx,
          dy,
          velocity,
          moving,
          dark: document.documentElement.dataset.theme === "dark",
          option,
          selection,
          hover,
          throttle,
          experiment,
          weight,
          level,
          distance,
          wing,
          flap,
          mechanics: interactive() ? mechanics : null,
        });
        if (root.dataset.graphics !== "model") root.dataset.graphics = "model";
      } catch {
        fallback();
      }
    }
    if (moving) wake();
    else time = 0;
  }
  function on(source, name, func) {
    source.addEventListener(name, func, { signal, passive: true });
  }
  function interactive() {
    return (
      chapter === 0 && !lab && !!renderer && root.dataset.start !== "waiting"
    );
  }
  function pick(e) {
    if (!interactive()) return null;
    const state = mechanics.snapshot();
    if (state.inspect) return state.selected;
    // The transparent drag target follows the silhouette. Only the canvas
    // covers the camera's actual (off-axis) projection.
    const r = canvas.getBoundingClientRect();
    return renderer.pick(
      (2 * (e.clientX - r.left)) / r.width - 1,
      1 - (2 * (e.clientY - r.top)) / r.height,
    );
  }
  function over(part) {
    if (part) handle.dataset.part = part;
    else delete handle.dataset.part;
    mechanics.preview(part);
  }
  function clearParts() {
    over(null);
    mechanics.reset();
    down = null;
    handled = false;
  }
  on(window, "scroll", scroll);
  on(window, "resize", resize);
  on(document, "visibilitychange", () => (document.hidden ? stop() : wake()));
  on(motion, "change", wake);
  on(canvas, "webglcontextlost", fallback);
  on(element, "pointermove", (e) => {
    if (e.pointerType !== "mouse" || down || quiet()) return;
    const r = canvas.getBoundingClientRect();
    x = clamp((e.clientX - r.left) / r.width) * 2 - 1;
    y = 1 - clamp((e.clientY - r.top) / r.height) * 2;
    wake();
  });
  on(element, "pointerleave", () => {
    x = y = 0;
    wake();
  });
  on(handle, "pointerenter", () => {
    hot = 1;
    wake();
  });
  on(handle, "pointerleave", () => {
    hot = 0;
    over(null);
    wake();
  });
  on(handle, "pointerdown", (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    dragged = handled = false;
    down = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      part: pick(e),
      rotation,
    };
    handle.setPointerCapture(e.pointerId);
  });
  on(handle, "pointermove", (e) => {
    if (!down && e.pointerType === "mouse" && !e.buttons) over(pick(e));
    if (e.pointerId !== down?.id || chapter === 4 || !renderer) return;
    const diff = e.clientX - down.x;
    if (Math.hypot(diff, e.clientY - down.y) < 5 && !dragged) return;
    if (!dragged) {
      over(null);
      mechanics.wide();
    }
    dragged = true;
    rotation = down.rotation - (5 * diff) / Math.max(260, handle.clientWidth);
    if (lab === "front") rotation = clamp(rotation, -1.0, 0.42);
    wake();
  });
  for (const type of ["pointercancel", "lostpointercapture", "pointerup"])
    on(handle, type, (e) => {
      if (e.pointerId !== down?.id) return;
      if (
        e.type === "pointerup" &&
        down.part &&
        interactive() &&
        !dragged &&
        Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5
      ) {
        handled = true;
        mechanics.toggle(down.part);
      }
      down = null;
    });
  on(window, "blur", () => {
    down = null;
    over(null);
  });
  const theme = new MutationObserver(wake);
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-motion"],
  });
  const sizes = window.ResizeObserver ? new ResizeObserver(resize) : null;
  sizes?.observe(header);
  sizes?.observe(canvas);
  const observer = window.IntersectionObserver
    ? new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        if (visible) {
          load();
          wake();
        } else stop();
      })
    : null;
  observer?.observe(element);
  if (!observer) load();
  resize();
  window.scrollTo({
    top: top + (extent * initialChapter) / finish,
    behavior: "instant",
  });
  scroll();
  position = target;
  return {
    mechanics,
    currentChapter() {
      return chapterAt(position);
    },
    go,
    launch() {
      clearParts();
      start = 0;
      wake();
    },
    choose(value) {
      option = value;
      wake();
    },
    examine(mode, fraction) {
      if (lab !== mode) {
        rotation = 0;
        clearParts();
      }
      lab = mode;
      level = clamp(fraction);
      wake();
    },
    activate(event) {
      if ((dragged || handled) && event.detail) {
        dragged = handled = false;
        return false;
      }
      if (lab) return false;
      if (!quiet()) impulse = 1;
      else if (chapter === 0 || chapter === finish) rotation += Math.PI / 6;
      wake();
      return true;
    },
    destroy() {
      clearTimeout(settle);
      life.abort();
      stop();
      theme.disconnect();
      observer?.disconnect();
      sizes?.disconnect();
      renderer?.dispose();
    },
  };
}
