import test from "node:test";
import assert from "node:assert/strict";
import { clipElapsed, recordingFormat, startClip } from "./clipRecorder.js";

function clockHarness(t, mp4, options = {}) {
  const title = "Test GP / Ghost Battle";
  let now = 0,
    stopped = 0,
    closed = 0,
    surface,
    result,
    taps = 0,
    releases = 0,
    completed,
    retry,
    encoder,
    failed;
  const labels = [],
    frames = [];
  const original = {};
  const install = (name, value) => {
    original[name] = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
  };
  t.after(() => {
    for (const [key, prev] of Object.entries(original)) {
      if (prev) Object.defineProperty(globalThis, key, prev);
      else delete globalThis[key];
    }
  });
  class Surface {
    getContext() {
      surface = this;
      return {
        canvas: this,
        fillRect() {},
        fillText(text) {
          labels.push(text);
        },
        drawImage(source) {
          frames.push(source);
        },
        measureText() {
          return { width: 40 };
        },
      };
    }
    captureStream() {
      const tracks = new Set([
        {
          stop: () => {
            closed++;
          },
        },
      ]);
      return {
        getTracks: () => [...tracks],
        addTrack: (track) => tracks.add(track),
        removeTrack: (track) => tracks.delete(track),
      };
    }
  }
  install("HTMLCanvasElement", Surface);
  install("document", { createElement: () => new Surface() });
  install("performance", { now: () => now });
  install(
    "MediaRecorder",
    class {
      static isTypeSupported(name) {
        return (mp4 && name.startsWith("video/mp4")) || name === "video/webm";
      }
      constructor(stream, options) {
        this.mimeType = options.mimeType;
        this.hasAudio = stream
          .getTracks()
          .some((track) => track.kind === "audio");
        if (mp4 === "video-only" && this.hasAudio)
          throw Error("No audio encoder");
      }
      start() {
        if (mp4 === "unavailable" && this.mimeType.startsWith("video/mp4"))
          throw new Error("Encoder cannot open stream");
        encoder = this;
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["clip"]) });
        this.onstop?.();
      }
    },
  );
  const rec = startClip({
    type: recordingFormat(),
    title,
    duration: 5,
    initial: 0,
    ...options,
    onStop() {
      stopped++;
    },
    onError(reason, fallback) {
      failed = reason;
      retry = fallback;
    },
    onComplete(file, details) {
      result = details;
      completed = file;
    },
  });
  const source = { width: 1400, height: 730 };
  const points = [0, 1, 2, 3, 4, 5].map((t) => ({
    t,
    s: 180 + t,
    g: 5,
    th: 80,
  }));
  const motion = (code) => ({ driver: { code, telemetry: points }, points });
  const frame = { canvas: source, first: motion("AAA"), second: motion("BBB") };
  const engine = {
    recordTap() {
      taps++;
      return {
        track: { kind: "audio" },
        release: () => {
          releases++;
        },
      };
    },
  };
  function render(time, elapsed = time) {
    now = elapsed * 1000;
    rec.draw({ ...frame, time, engine });
  }
  return {
    render,
    rec,
    read: () => ({
      stopped,
      surface,
      taps,
      releases,
      result,
      closed,
      failed,
      retry,
      encoder,
      completed,
      labels,
      source,
      frames,
    }),
  };
}

test("Video export draws changing measured samples and closes the stream", (t) => {
  const h = clockHarness(t);
  for (let s = 0; s <= 5; s++) h.render(s);
  const { completed, stopped, closed, labels, frames, source } = h.read();
  assert.equal(stopped, 1);
  assert.equal(closed, 1);
  assert.equal(completed.type, "video/webm");
  assert.equal(completed.size, 4);
  assert.equal(frames.length, 6);
  assert.ok(frames.every((x) => x === source));
  assert.ok(labels.includes("AAA") && labels.includes("BBB"));
  assert.ok(labels.some((x) => x.startsWith("185 km/h")));
});
test("H.264 is preferred where available", (t) => {
  const h = clockHarness(t, "supported");
  for (let s = 0; s <= 5; s++) h.render(s);
  const { encoder, completed } = h.read();
  assert.match(encoder.mimeType, /^video\/mp4;codecs=avc1/);
  assert.equal(completed.type, "video/mp4");
  assert.match(completed.name, /\.mp4$/);
});
test("If MP4 startup fails, the same stream is recorded as WebM", (t) => {
  const h = clockHarness(t, "unavailable");
  for (let s = 0; s <= 5; s++) h.render(s);
  const { completed, closed } = h.read();
  assert.equal(completed.type, "video/webm");
  assert.equal(closed, 1);
});
test("A late MP4 encoder failure offers a WebM retry", (t) => {
  const h = clockHarness(t, "supported");
  h.render(0);
  h.read().encoder.onerror();
  const { retry, closed, failed, completed } = h.read();
  assert.equal(retry, "video/webm");
  assert.equal(closed, 1);
  assert.match(failed, /MP4/);
  assert.equal(completed, undefined);
});
test("Interrupted playback does not publish a broken clip", (t) => {
  const h = clockHarness(t);
  h.render(0);
  h.render(1);
  h.render(0.5);
  const { closed, failed, completed } = h.read();
  assert.equal(closed, 1);
  assert.match(failed, /jumped/);
  assert.equal(completed, undefined);
});
test("Leaving a recording releases the stream without callbacks", (t) => {
  const h = clockHarness(t);
  h.render(0);
  h.rec.dispose();
  h.render(1);
  const { closed, failed, completed, stopped } = h.read();
  assert.equal(closed, 1);
  assert.equal(stopped, 0);
  assert.equal(completed, undefined);
  assert.equal(failed, undefined);
});
test("Browsers without recording support are handled", () =>
  assert.equal(recordingFormat(), null));

test("9:16 broadcast preserves both drivers and the full scene during a half-speed cut", (t) => {
  const slowMo = { start: 1, end: 3 };
  const rates = [];
  const h = clockHarness(t, "supported", {
    slowMo,
    portrait: true,
    onRate: (rate) => rates.push(rate),
  });
  for (let s = 0; s <= 5; s++) h.render(s, clipElapsed(s, slowMo));
  const { labels, frames, surface, completed, taps, result } = h.read();
  assert.equal(clipElapsed(5, slowMo), 7);
  assert.equal(clipElapsed(5, { start: 4, end: 3 }), 5);
  assert.deepEqual(rates, [0.5, 1]);
  assert.equal(completed.type, "video/mp4");
  assert.deepEqual([surface.width, surface.height], [720, 1280]);
  assert.equal(frames.length, 6);
  for (const label of [
    "AAA  /  BBB",
    "END OF REPLAY",
    "0.5× REPLAY",
    "185 km/h",
  ]) {
    assert.ok(labels.includes(label));
  }
  assert.equal(taps, 0);
  assert.equal(result.audio, false);
});

test("opt-in synthesis uses a single encoder and is released after capture", (t) => {
  const h = clockHarness(t, "supported", { audio: true });
  for (let s = 0; s <= 5; s++) h.render(s);
  h.rec.dispose();
  const { result, encoder, taps, releases, closed } = h.read();
  assert.match(encoder.mimeType, /mp4a/);
  assert.ok(encoder.hasAudio && result.audio);
  assert.deepEqual([taps, releases, closed], [1, 1, 1]);
});

test("video-only encoders automatically retry without the audio track", (t) => {
  const h = clockHarness(t, "video-only", { audio: true, broadcast: false });
  for (let s = 0; s <= 5; s++) h.render(s);
  const { result, encoder, labels, releases, completed } = h.read();
  assert.ok(!encoder.hasAudio && !result.audio);
  assert.equal(completed.type, "video/mp4");
  assert.equal(releases, 1);
  assert.ok(!labels.includes("END OF REPLAY"));
});

test("cancelling a take frees its engine tap", (t) => {
  const h = clockHarness(t, "supported", { audio: true });
  h.render(0);
  h.rec.dispose();
  h.rec.dispose();
  assert.equal(h.read().releases, 1);
});
