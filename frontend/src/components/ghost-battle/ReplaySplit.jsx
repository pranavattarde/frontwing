import { useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import { createSplitPass } from "./splitCamera.js";

// Two viewports share one scene and GPU context. Finish both before StudioFrame
// copies the drawing buffer for the current race clock.
export function ReplaySplit({
  primary,
  secondary,
  models,
  track,
  cockpit = false,
}) {
  const draw = useMemo(createSplitPass, []);
  useFrame((state) => {
    draw(state, models.current, primary, secondary, track.scale, cockpit);
  }, 1);
  return null;
}
