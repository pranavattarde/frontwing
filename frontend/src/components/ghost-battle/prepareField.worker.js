import { prepareField } from "./replayPerformance.js";
self.onmessage = ({ data }) => self.postMessage(prepareField(data));
