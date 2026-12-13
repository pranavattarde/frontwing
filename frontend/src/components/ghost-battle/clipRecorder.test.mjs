import test from "node:test";
import assert from "node:assert/strict";
import { recordingFormat, startClip } from "./clipRecorder.js";

function clockHarness(t, mp4) {
  const title = "Test GP / Ghost Battle";
  let now = 0,
    stopped = 0,
    closed = 0,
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
      return {
        getTracks: () => [
          {
            stop() {
              closed++;
            },
          },
        ],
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
    onStop() {
      stopped++;
    },
    onError(reason, fallback) {
      failed = reason;
      retry = fallback;
    },
    onComplete(file) {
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
  function render(time) {
    now = time * 1000;
    rec.draw({ ...frame, time });
  }
  return {
    render,
    rec,
    read: () => ({
      stopped,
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
