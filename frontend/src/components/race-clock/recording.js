function delay(signal, ms) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    signal.addEventListener("abort", cancel, { once: true });
  });
}

// The archive normally responds immediately with either a cached recording
// or a pending job. Bound network failures separately from job polling.
async function fetchDocument(path, signal) {
  const request = new AbortController();
  const stop = () => request.abort();
  signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, 45000);
  try {
    const res = await fetch(path, { signal: request.signal });
    const body = await res.json().catch(() => null);
    return { res, body };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

export async function readDocument(path, session, signal, wait = delay) {
  let failures = 0;
  let polls = 0;
  for (;;) {
    signal.throwIfAborted();
    const { res, body } = await fetchDocument(path, signal).catch(() => ({}));
    signal.throwIfAborted();
    if (res?.status === 429)
      throw Error("The timing service is busy. Retry shortly.");
    if (res?.ok && body?.pending) {
      if (++polls >= 10)
        throw Error(
          "The archive is taking longer than usual. Retry to resume.",
        );
      const seconds = Number(
        body.retry_after || res.headers.get("Retry-After"),
      );
      // Space out polling as the same job ages. One cold recording should
      // never consume dozens of requests while waiting for the data source.
      await wait(
        signal,
        1000 * Math.max(Math.min(12, polls * 3), seconds || 0),
      );
      continue;
    }
    if (res?.ok && body?.session_id === session) return body;
    if (!res || res.status === 408 || res.status >= 500 || (res.ok && !body)) {
      if (++failures <= 2) {
        await wait(signal, failures * 1500);
        continue;
      }
      throw Error("The race archive did not respond. Retry to resume.");
    }
    throw Error(body?.error || "Race recording unavailable.");
  }
}

export function canLookAhead(network, hidden, online) {
  const link = network?.effectiveType;
  return (
    !hidden &&
    online !== false &&
    !network?.saveData &&
    link !== "2g" &&
    link !== "slow-2g"
  );
}

export function approachingBoundary(manifest, number, time, speed) {
  const boundary = (number + 1) * manifest.chunk_s;
  // About twelve seconds of playback, capped at one window at high speed.
  return boundary < manifest.duration_s && boundary - time <= 12 * speed;
}

export function verifyWindow(manifest, n, data) {
  if (data.revision !== manifest.revision)
    throw Object.assign(Error("Recording revised. Refresh the race timing."), {
      revised: true,
    });
  if (
    data.session_id !== manifest.session_id ||
    data.index !== n ||
    data.start !== n * manifest.chunk_s ||
    data.end !== Math.min((n + 1) * manifest.chunk_s, manifest.duration_s) ||
    !Array.isArray(data.drivers)
  )
    throw Error("This interval did not match the race clock. Retry to resume.");
}
