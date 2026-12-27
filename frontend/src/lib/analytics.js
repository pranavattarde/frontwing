export const productionHost = (name) =>
  name === "frontwing.pancred.space" || name === "frontwing.pranavattarde.in";

// Count page views, never questions, thread IDs, share parameters or fragments.
export function analyticsPage(event) {
  if (event.type !== "pageview") return null;
  let url;
  try {
    url = new URL(event.url, globalThis.location?.origin);
  } catch {
    return null;
  }
  if (!productionHost(url.hostname) || url.protocol !== "https:") return null;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  let page;
  if (/^\/(?:briefing|paddock|history|strategy|strategy-engineer|ghost-battle)?$/.test(path)) {
    page = path;
  } else {
    const route = /^\/(race|strategy|ghost-battle|investigate)\/[^/]+(\/laps|\/race)?$/.exec(path);
    if (!route) return null;
    page = "/" + route[1] + (route[2] || "");
  }
  return { type: "pageview", url: url.origin + page };
}
