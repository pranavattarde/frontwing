// Braking is a switch in FastF1. Only the throttle is a measured percentage.
export function PedalMeter({ label, sample }) {
  if (label !== "Throttle" && label !== "Brake") return null;
  const brake = label === "Brake";
  const value = brake ? sample?.br : sample?.th;
  const level = brake
    ? Number(Boolean(value))
    : Math.min(1, Math.max(0, value / 100));
  return (
    <span className="replay-pedal" data-pedal={label} aria-hidden="true">
      {value != null && <i style={{ transform: "scaleX(" + level + ")" }} />}
    </span>
  );
}
