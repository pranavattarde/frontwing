import { decodeReplay, encodeReplay } from "./replayCacheCodec.js";

// One short-lived worker per cache operation. No credentials, networking or
// database connection cross the worker boundary.
self.onmessage = async ({ data: { action, value } }) => {
  try {
    const result = await (action === "encode"
      ? encodeReplay(value)
      : decodeReplay(value));
    self.postMessage(result, result?.bytes ? [result.bytes] : []);
  } catch {
    self.postMessage(null);
  }
};
