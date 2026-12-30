const key = "frontwing.paddock.v1";
export function parsePreferences(raw) {
  let p;
  try {
    p = JSON.parse(raw);
  } catch {
    p = null;
  }
  const list = (name) => (Array.isArray(p?.[name]) ? p[name] : []);
  const strings = (name) =>
    [
      ...new Set(
        list(name).filter(
          (v) => typeof v === "string" && v.length > 0 && v.length <= 120,
        ),
      ),
    ].slice(0, 80);
  return {
    drivers: strings("drivers"),
    teams: strings("teams"),
    saved: list("saved")
      .filter(
        (item) =>
          typeof item?.label === "string" &&
          typeof item?.url === "string" &&
          item.url.length < 1000 &&
          /^\/ghost-battle\/[a-zA-Z0-9_-]+(\/race)?\?[a-zA-Z0-9%_&=.,-]+$/.test(
            item.url,
          ),
      )
      .slice(0, 25),
  };
}
export function preferences() {
  try {
    return parsePreferences(localStorage.getItem(key));
  } catch {
    return parsePreferences(null);
  }
}
export function savePreferences(p) {
  try {
    localStorage.setItem(key, JSON.stringify(p));
    return true;
  } catch {
    return false;
  }
}
export function toggleChoice(list, v) {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}
export function chooseField(drivers, prefs) {
  return drivers.filter(
    (d) => prefs.drivers.includes(d.code) || prefs.teams.includes(d.team),
  );
}
export function sceneFrom(params) {
  const against = params?.get("against");
  const light = params?.get("light");
  return {
    rival: /^[A-Z0-9]{2,4}$/.test(against || "") ? against : null,
    light: ["night", "dusk"].includes(light) ? light : "day",
    lines: params?.get("lines") === "1",
    ...(params?.get("cockpit") === "1" ? { cockpit: true } : {}),
    ...(params?.get("motion") === "0" ? { motion: false } : {}),
    ...(params?.get("visor") === "0" ? { visor: false } : {}),
    ...(params?.get("mirrors") === "0" ? { mirrors: false } : {}),
    ...(params?.get("surface") === "wet" ? { wet: true } : {}),
  };
}
export function sceneUrl(url, scene) {
  const extras = new URLSearchParams();
  if (scene.rival) extras.set("against", scene.rival);
  if (scene.light !== "day") extras.set("light", scene.light);
  if (scene.lines) extras.set("lines", "1");
  if (scene.wet) extras.set("surface", "wet");
  if (scene.cockpit) extras.set("cockpit", "1");
  for (const k of ["motion", "visor", "mirrors"])
    if (scene[k] === false) extras.set(k, "0");
  return extras.size ? url + "&" + extras : url;
}
export function ghostUrl(
  session,
  drivers,
  time = 0,
  driver = drivers[0],
  view = "follow",
) {
  const args = new URLSearchParams({
    drivers: drivers.join(","),
    t: time.toFixed(3),
    driver,
    view,
    open: "1",
  });
  return "/ghost-battle/" + encodeURIComponent(session) + "?" + args;
}
