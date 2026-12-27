import { useSyncExternalStore } from "react";
import "./parts.css";

const labels = {
  wheels: "Wheels",
  steering: "Steering",
  front: "Front wing",
  rear: "Rear wing",
};
const icons = {
  wheels: (
    <>
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="12" r="6.8" />
      <circle cx="12" cy="12" r="1.9" />
      <path d="M12 5.2v4.9m0 3.8v4.9M5.2 12h4.9m3.8 0h4.9M7.2 7.2l3.5 3.5m2.6 2.6 3.5 3.5m-9.6 0 3.5-3.5m2.6-2.6 3.5-3.5" />
    </>
  ),
  steering: (
    <>
      <path d="M7.5 6h9L18 4h2.8L22 8v9l-2 3h-2l-2-3H8l-2 3H4l-2-3V8l1.2-4H6zM8 6l-.5 7h9L16 6M4 10h1m14 0h1M11 15h2" />
      <path strokeWidth="2.5" d="M5 14h.1M19 14h.1" />
    </>
  ),
  front: (
    <path d="M10 3h4l1 12H9zM2 10v10m20-10v10M2 17l7-1.7m6 0 7 1.7M2 20l7-1.8h6l7 1.8M2 14l7-1.7m6 0 7 1.7" />
  ),
  rear: (
    <path d="M2 4v11m20-11v11M2 6h20M2 10h20M2 13h20M10 13l-1 7m5-7 1 7M6 20h12" />
  ),
};

function describe(state, part) {
  if (part === "wheels")
    return state.quiet
      ? "Step 90°"
      : state.wheels
        ? "Spinning"
        : state.preview === part
          ? "Spin"
          : "Stopped";
  if (part === "steering")
    return state.steering === 1
      ? "Left"
      : state.steering === -1
        ? "Right"
        : state.preview === part
          ? "Turn"
          : "Straight";
  if (part === "front")
    return state.front ? "Raised" : state.preview === part ? "Raise" : "Normal";
  return state.rear ? "Open" : state.preview === part ? "Open flap" : "Closed";
}

export function CarControls({ parts }) {
  const state = useSyncExternalStore(parts.subscribe, parts.snapshot);
  const active = state.hover || state.selected;
  return (
    <div
      className="car-parts"
      role="group"
      aria-label="Car mechanisms"
      onKeyDown={(e) => {
        if (e.key === "Escape") parts.reset();
      }}
    >
      {Object.entries(labels).map(([id, label]) => (
        <button
          key={id}
          type="button"
          data-control={id}
          title={
            id === "steering"
              ? "Steer left, right, then centre"
              : id === "wheels"
                ? state.quiet
                  ? "Turn 90°"
                  : state.wheels
                    ? "Stop wheels"
                    : "Spin wheels"
                : (state[id] ? "Reset " : "Adjust ") + label.toLowerCase()
          }
          aria-label={
            id === "steering"
              ? "Steering, cycle left, right, straight"
              : id === "wheels" && state.quiet
                ? "Rotate wheels a quarter turn"
                : label
          }
          aria-pressed={
            id === "wheels" && state.quiet ? undefined : !!state[id]
          }
          data-lit={state.preview === id}
          onPointerEnter={(e) => {
            if (e.pointerType === "mouse") parts.preview(id);
          }}
          onPointerLeave={() => parts.preview(null)}
          onFocus={(e) => {
            if (e.target.matches(":focus-visible")) parts.preview(id);
          }}
          onBlur={() => parts.preview(null)}
          onClick={() => parts.toggle(id)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {icons[id]}
          </svg>
        </button>
      ))}
      <button
        className="part-inspect"
        type="button"
        onClick={parts.inspect}
        aria-label={
          state.inspect
            ? "Show whole car"
            : "Inspect " + labels[state.selected].toLowerCase()
        }
        aria-pressed={state.inspect}
        title={
          state.inspect
            ? "Show whole car"
            : "Close-up of " + labels[state.selected].toLowerCase()
        }
      >
        <span aria-live="polite" aria-atomic="true">
          {labels[active]}
          <small>{describe(state, active)}</small>
        </span>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2 9V3h6m8 0h6v6m0 6v6h-6m-8 0H2v-6M7 12h10" />
          {!state.inspect && <path d="M12 7v10" />}
        </svg>
      </button>
    </div>
  );
}
