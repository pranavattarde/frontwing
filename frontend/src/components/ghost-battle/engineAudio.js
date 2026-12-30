import { nearbyEngines } from "./spatialAudio.js";

// Original cockpit sound design. The colours of these voices are illustrative.
// The same RPM must give the same firing frequency in every car.
//                               Bank   Edge   Intake Hz  Whine order
const voices = [
  [/mclaren/i, 0.48, 0.96, 1850, 9.6],
  [
    /racing bulls|\brb\b|vcarb|alpha.?tauri|toro.?rosso/i,
    0.67,
    0.89,
    1460,
    10.7,
  ],
  [/red bull|\brbr\b/i, 0.94, 0.81, 1080, 8.2],
  [/haas/i, 0.98, 0.66, 940, 10.1],
  [/alpine|renault/i, 0.57, 0.75, 1670, 11.5],
  [/williams/i, 0.72, 0.68, 1220, 9.1],
  [/aston martin|force india|racing point/i, 0.86, 0.73, 1320, 7.7],
  [/audi/i, 0.54, 0.83, 2010, 8.7],
  [/sauber|alfa romeo/i, 0.75, 0.84, 1360, 10.2],
  [/cadillac/i, 1.02, 0.56, 850, 8.5],
  [/ferrari/i, 0.81, 0.98, 1580, 7.4],
  [/mercedes|brawn/i, 0.36, 0.77, 2180, 11.8],
  [/.*/, 0.65, 0.75, 1480, 9.5],
];

// One fixed graph per player. Use native audio nodes to keep generating
// continuous sound between graphics frames, including on slower phones.
export function createEngineAudio(context) {
  const nodes = [];
  function route(node, destination) {
    nodes.push(node);
    node.connect(destination);
    return node;
  }
  function gain(destination, amount = 0) {
    const node = route(context.createGain(), destination);
    node.gain.value = amount;
    return node;
  }
  function filter(destination, type, hz) {
    const node = route(context.createBiquadFilter(), destination);
    node.type = type;
    node.frequency.value = hz;
    node.Q.value = 0.65;
    return node;
  }
  function voice(destination, partials) {
    const node = route(context.createOscillator(), destination);
    if (partials) {
      node.setPeriodicWave(
        context.createPeriodicWave(
          new Float32Array(partials.length),
          Float32Array.from(partials),
        ),
      );
    }
    return node;
  }

  // Soft saturation catches coincident exhaust and gearbox peaks. Leave
  // headroom even at full throttle and while changing down multiple gears.
  const master = gain(context.destination);
  const limiter = route(context.createWaveShaper(), master);
  limiter.curve = Float32Array.from({ length: 513 }, (_, i) =>
    Math.tanh(1.35 * (i / 256 - 1)),
  );
  const cut = gain(limiter, 1);
  const pipe = filter(cut, "lowpass", 3200);
  const intake = gain(pipe);
  const exhaust = gain(pipe);
  // Both oscillators share one four-stroke cycle (two crank revolutions).
  // The two banks contribute three pulses each, six at the collector.
  const bank = voice(
    intake,
    [0, 0.46, 0.89, 1, -0.48, 0.17, 0, 0.13, 0, -0.29, 0, 0.06, 0, 0, 0, 0.16],
  );
  const pulses = new Float32Array(61);
  for (let n = 1; n <= 10; n++) {
    pulses[6 * n] = 1 / n ** 0.82;
    pulses[6 * n - 2] = 0.28 / n;
  }
  const collector = voice(exhaust, pulses);
  const whine = gain(limiter);
  const turbo = voice(whine);

  // The same broadband source drives intake hiss, combustion irregularity
  // and the short low-frequency transmission impact. No per-shift nodes.
  const air = gain(limiter);
  const inlet = filter(air, "bandpass", 1500);
  const impact = gain(limiter);
  const knock = filter(impact, "lowpass", 430);
  const flutter = filter(gain(exhaust.gain, 3.6), "lowpass", 145);
  // Low-frequency wind over the helmet follows car speed, independently
  // of the torque cut. Add a short chassis rumble over the modelled bevel.
  const wind = gain(limiter);
  const buffeting = filter(wind, "lowpass", 285);
  const rumble = gain(limiter);
  const road = filter(rumble, "bandpass", 125);
  road.Q.value = 1.8;
  const noise = route(context.createBufferSource(), inlet);
  noise.connect(knock);
  noise.connect(flutter);
  noise.connect(buffeting);
  noise.connect(road);
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.floor(rate * 1.7), rate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  noise.buffer = buffer;
  noise.loop = true;
  const sources = [bank, collector, turbo, noise];
  // The whole field shares two lightweight exhaust voices. Keep the original
  // cockpit usable on browsers missing StereoPannerNode.
  const rivals = [];
  if (context.createStereoPanner) {
    for (let i = 0; i < 2; i++) {
      const stereo = route(context.createStereoPanner(), limiter);
      const volume = gain(stereo);
      const tone = filter(volume, "lowpass", 2000);
      const motor = voice(tone, pulses);
      sources.push(motor);
      rivals.push({
        pan: stereo.pan,
        level: volume.gain,
        pitch: motor.frequency,
        cutoff: tone.frequency,
      });
    }
  }
  const start = context.currentTime;
  for (const node of sources) node.start(start);

  let last,
    profile,
    disposed = false;
  let traffic = true;
  let sampled = -Infinity;
  function fade(slot, now) {
    if (!slot.code) return;
    slot.level.cancelScheduledValues(now);
    slot.level.setTargetAtTime(0, now, 0.006);
    slot.code = null;
  }
  function quietTraffic() {
    sampled = -Infinity;
    for (const slot of rivals) fade(slot, context.currentTime);
  }
  function mix(field, code, pose, kph, clock, scale, now, continuous) {
    if (!rivals.length || !traffic) return;
    if (!continuous) quietTraffic();
    if (!field || !pose || !Number.isFinite(clock) || !(scale > 0))
      return quietTraffic();
    // Web Audio smooths the parameters between 25 Hz spatial updates.
    if (now - sampled < 0.04) return;
    sampled = now;
    const nearby = nearbyEngines(field, code, pose, kph, clock, scale, rivals);
    for (const slot of rivals)
      if (!nearby.some(({ driver }) => driver.code === slot.code))
        fade(slot, now);
    for (const { driver, reading, cue } of nearby) {
      const slot =
        rivals.find((s) => s.code === driver.code) ||
        rivals.find((s) => !s.code);
      const fresh = !slot.code;
      if (fresh) {
        slot.code = driver.code;
        slot.edge = voices.find(([match]) =>
          match.test(driver.team_name || driver.team || ""),
        )[2];
      }
      // Let the previous voice decay before re-tuning a vacated slot.
      const at = fresh ? now + 0.018 : now;
      const load = Math.min(1, Math.max(0, (reading.th || 0) / 100));
      slot.pitch.setTargetAtTime(
        (reading.rpm / 120) * cue.doppler,
        at,
        fresh ? 0.002 : 0.02,
      );
      slot.pan.setTargetAtTime(cue.pan, at, 0.024);
      slot.cutoff.setTargetAtTime(
        (1500 + 4200 * load * slot.edge) * cue.brightness,
        at,
        0.03,
      );
      slot.level.setTargetAtTime(
        (0.18 + 0.3 * load) * cue.level * slot.edge,
        at,
        0.022,
      );
    }
  }
  function silence() {
    if (!last || disposed) return;
    quietTraffic();
    last = null;
    const now = context.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setTargetAtTime(0, now, 0.006);
  }
  function update(driver, reading, contact = 0, field, pose, clock, scale) {
    if (disposed) return;
    if (
      !driver ||
      !reading?.measured ||
      !Number.isFinite(reading.t) ||
      !Number.isFinite(reading.rpm) ||
      reading.rpm <= 0 ||
      reading.rpm > 25000
    )
      return silence();
    const { t, g, rpm, th } = reading;
    const team = driver.team_name || driver.team || "";
    const code = driver.code || driver.driver_code;
    const now = context.currentTime;
    const dt = last && t - last.t;
    const elapsed = last && now - last.now;
    // The player supports up to 4x. A seek, missing channel, driver swap or
    // stopped frame clock must never be heard as a gearbox event.
    const continuous =
      last &&
      code === last.code &&
      team === last.team &&
      dt >= 0 &&
      dt <= Math.min(0.45, 4 * elapsed + 0.055) &&
      elapsed < 0.22;
    if (!last || last.team !== team)
      profile = voices.find(([match]) => match.test(team));
    const [, body, edge, resonance, order] = profile;
    const load = Number.isFinite(th) ? Math.min(1, Math.max(0, th / 100)) : 0;
    const cycle = rpm / 120;
    const speed = Number.isFinite(reading.s)
      ? Math.min(1, Math.max(0, reading.s / 320))
      : 0;
    wind.gain.setTargetAtTime(1.8 * speed ** 2, now, 0.04);
    rumble.gain.setTargetAtTime(
      4 * Math.abs(contact) * Math.min(1, 3 * speed),
      now,
      0.012,
    );
    const gear = Number.isInteger(g) && g > 0 && g <= 8 ? g : null;
    const shift =
      continuous && dt > 0 && gear && last.gear && gear !== last.gear;
    if (!continuous || shift) {
      for (const node of [cut, impact]) node.gain.cancelScheduledValues(now);
      cut.gain.setValueAtTime(1, now);
      impact.gain.setValueAtTime(0, now);
      if (shift) {
        const up = gear > last.gear;
        // One torque cut or blip per measured gear transition, even when
        // the samples straddle several gears. Never synthesize an RPM jump.
        cut.gain.linearRampToValueAtTime(up ? 0.15 : 1.48, now + 0.005);
        cut.gain.setTargetAtTime(1, now + 0.021, 0.017);
        impact.gain.linearRampToValueAtTime(up ? 2.2 : 3.1, now + 0.004);
        impact.gain.setTargetAtTime(0, now + 0.005, up ? 0.013 : 0.023);
      }
    }
    const response = continuous ? 0.009 : 0.001;
    bank.frequency.setTargetAtTime(cycle, now, response);
    collector.frequency.setTargetAtTime(cycle, now, response);
    intake.gain.setTargetAtTime(body * (0.3 + load * 0.44), now, 0.014);
    exhaust.gain.setTargetAtTime(edge * (0.13 + load * 0.49), now, 0.012);
    pipe.frequency.setTargetAtTime(1150 + edge * 4300 * load, now, 0.024);
    inlet.frequency.setTargetAtTime(resonance + 5 * cycle, now, 0.044);
    air.gain.setTargetAtTime(0.13 + load * 0.43, now, 0.028);
    turbo.frequency.setTargetAtTime(
      2 * cycle * order,
      now,
      continuous ? 0.082 : 0.001,
    );
    whine.gain.setTargetAtTime(0.008 + 0.031 * load, now, 0.07);
    // Fade out if the render loop stalls instead of droning at stale RPM.
    master.gain.cancelScheduledValues(now);
    master.gain.setTargetAtTime(0.3, now, 0.012);
    master.gain.setTargetAtTime(0, now + 0.22, 0.016);
    mix(field, code, pose, reading.s, clock, scale, now, continuous);
    last = { t, now, team, code, gear };
  }
  // This optional branch taps only the generated engine mix. Do not change
  // speaker routing, request microphone access or retain a completed take.
  let releaseTap = null;
  function recordTap() {
    if (
      disposed ||
      releaseTap ||
      !last ||
      context.state !== "running" ||
      !context.createMediaStreamDestination
    )
      return null;
    const output = context.createMediaStreamDestination();
    const [track] = output.stream.getAudioTracks();
    if (!track) return null;
    try {
      master.connect(output);
    } catch {
      track.stop();
      return null;
    }
    function release() {
      if (releaseTap !== release) return;
      releaseTap = null;
      master.disconnect(output);
      track.stop();
    }
    releaseTap = release;
    return { track, release };
  }
  return {
    update,
    silence,
    recordTap,
    setRivals(enable) {
      traffic = enable;
      if (!enable) quietTraffic();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      releaseTap?.();
      for (const node of sources) node.stop();
      for (const node of nodes) node.disconnect();
    },
  };
}
