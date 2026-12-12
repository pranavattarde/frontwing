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
