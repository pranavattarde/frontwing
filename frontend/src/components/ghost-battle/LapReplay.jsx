import { useEffect, useMemo, useState } from "react";
import { fetchGhostBattleRoster } from "@/lib/api";
import { atPoint } from "@/lib/raceEvidence";
import { lapCompound, replayEntry } from "../race-clock/replayEntry";
import { CircuitCanvas3D } from "./CircuitCanvas3D";
import { sampleAtTime } from "./replayMath";

// Distance comparisons have separate clocks and XY-only archive traces.
// Use one common transform for both drivers so real offsets (including pit
// exits) survive. Prefer a complete racing lap to an open pit entry/exit.
function sceneFor(session, entries, laps) {
  const traced = laps.filter(({ data }) => data.xy?.length >= 3);
  if (!traced.length) return null;
  function seam({ data: { xy } }) {
    return Math.hypot(xy[0][1] - xy.at(-1)[1], xy[0][2] - xy.at(-1)[2]);
  }
  const { data: reference } = traced.reduce((a, b) =>
    seam(a) <= seam(b) ? a : b,
  );
  const xs = reference.xy.map((p) => p[1]),
    zs = reference.xy.map((p) => p[2]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
  let length = 0;
  for (let i = 1; i < reference.xy.length; i++) {
    length += Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  }
  const distance = reference.car.at(-1)[0] - reference.car[0][0];
  if (!length || distance < 500) return null;
  const units = 0.14,
    factor = (units * distance) / length;
  const convert = ([, x, z]) => [(x - cx) * factor, 0, (z - cz) * factor];
  const circuit = {
    name: session.circuit || session.name,
    centerline: reference.xy.map(convert),
    units_per_metre: units,
  };
  const same = laps[0].code === laps[1].code;
  const drivers = traced.map(({ code, lap, data }) => {
    const result = session.drivers?.find((d) => d.code === code);
    const entry = entries?.find((d) => d.code === code);
    const label = code + " L" + lap;
    const motor = data.powertrain?.map(([t,g,rpm,drs])=>({t,g,rpm,drs}));
    return {
      code: same ? label : code,
      label,
      ...replayEntry(code, data, entry, result),
      name: result?.name || code,
      lap_time_s: data.car.at(-1)[1],
      compound: lapCompound(data.compound, lap, result?.stints ?? entry?.archivedStints),
      telemetry: data.xy.map((point) => {
        const [x, y, z] = convert(point);
        return { t: point[0], x, y, z };
      }),
      car_samples: data.car.map(([d, t, s, th, br]) => {
        const reading=sampleAtTime(motor,t);
        return { d, t, s, th, br, g:reading?.g,rpm:reading?.rpm,drs:reading?.drs };
      }),
      timeAtDistance: (metres) => atPoint(data.car, metres)[1],
    };
  });
  return { circuit, drivers };
}

export default function LapReplay({
  session,
  a,
  b,
  la,
  lb,
  first,
  second,
  distance,
  playing,
  clock,
}) {
  const [roster, setRoster] = useState(null);
  const entries = roster?.id === session.id ? roster.drivers : null;
  useEffect(() => {
    const request = new AbortController();
    fetchGhostBattleRoster(session.id, request.signal)
      .then((v) => {
        if (!request.signal.aborted && v?.drivers)
          setRoster({ id: session.id, drivers: v.drivers, weather: v.weather });
      })
      .catch(() => {}); // Optional numbers and colours. The classification still identifies the team.
    return () => request.abort();
  }, [session.id]);
  const scene = useMemo(
    () =>
      sceneFor(session, entries, [
        { code: a, lap: la, data: first },
        { code: b, lap: lb, data: second },
      ]),
    [session, entries, a, b, la, lb, first, second],
  );
  if (!scene)
    return (
      <p className="ev-note">
        Position traces unavailable. The comparison uses recorded car telemetry.
      </p>
    );
  return (
    <div className="lap-viewport">
      <CircuitCanvas3D
        {...scene}
        sessionId={session.id}
        weather={roster?.id === session.id ? roster.weather : null}
        currentTime={distance}
        clockRef={clock}
        isPlaying={playing}
      />
      {scene.drivers.length < 2 && (
        <p className="ev-note">
          Only {scene.drivers[0].label} has a position trace.
        </p>
      )}
    </div>
  );
}
