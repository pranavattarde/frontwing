import { useEffect, useMemo, useState } from "react";
import { prepareMotion } from "./replayMath";
import { prepareCircuit } from "./replayCircuit";
import { hydrateField } from "./replayPerformance";

export function useReplayField(circuit, drivers, raceMode) {
  const [answer, setAnswer] = useState(null);
  const segmented = drivers.some((d) => d.segment);
  const large =
    !segmented && drivers.length > 4 && typeof Worker === "function";
  const ready =
    large && answer?.circuit === circuit && answer.drivers === drivers;
  const local = !large || (ready && answer.failed);
  useEffect(() => {
    if (!large) {
      setAnswer(null);
      return;
    }
    let stopped = false,
      worker;
    function finish(data, failed) {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      worker?.terminate();
      setAnswer({ circuit, drivers, data, failed });
    }
    const fallback = () => finish(null, true);
    const timer = setTimeout(fallback, 12000);
    try {
      worker = new Worker(
        new URL("./prepareField.worker.js", import.meta.url),
        { type: "module" },
      );
      worker.onmessage = ({ data }) => finish(data, false);
      worker.onerror = fallback;
      worker.onmessageerror = fallback;
      worker.postMessage({
        circuit,
        drivers: drivers.map(({ telemetry, car_samples, quality }) => ({
          telemetry,
          car_samples,
          quality,
        })),
      });
    } catch {
      fallback();
    }
    return () => {
      stopped = true;
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [large, circuit, drivers]);

  const motions = useMemo(() => {
    if (!local) return [];
    const race = raceMode || drivers.some((d) => d.start_offset_s > 0);
    return drivers
      .map((driver) => ({
        driver,
        race,
        points: prepareMotion(driver.telemetry, driver.car_samples),
      }))
      .filter((m) => m.points.length);
  }, [local, drivers, raceMode]);
  // Segments share a stable road across race-window boundaries.
  const traces = segmented ? null : motions;
  const track = useMemo(
    () =>
      local
        ? prepareCircuit({ racingLine: true, ...circuit }, traces || [])
        : null,
    [local, circuit, traces],
  );
  return useMemo(() => {
    if (local) return { motions, track };
    if (!ready) return { motions: [], pending: true };
    return hydrateField(answer.data, drivers, raceMode);
  }, [local, motions, track, ready, answer, drivers, raceMode]);
}
