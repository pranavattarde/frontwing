import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { Analytics } from "@vercel/analytics/react";
import { analyticsPage, productionHost } from "./lib/analytics";
import "./index.css";
import "./styles/racing.css";
import "./styles/briefing.css";
import "./styles/race-desk.css";
import "./styles/studio.css";
import "./styles/interaction.css";
import "./styles/race-edition.css";
ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
    {import.meta.env.PROD && productionHost(window.location.hostname) && (
      <Analytics beforeSend={analyticsPage} />
    )}
  </React.StrictMode>,
);
