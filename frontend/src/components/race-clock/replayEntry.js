// Keep recorded identity separate from the scene key (for example "HAM L23"
// and "HAM L42" are two traces of the same car). Never infer a number from
// grid order, lap number, or a driver's current profile.
export function replayEntry(code, ...records) {
  let number = null;
  let team_name, team_color;
  for (const row of records) {
    if (!row) continue;
    const n = Number(row.number ?? row.driver_number);
    if (Number.isInteger(n) && n > 0 && n < 100) number ??= n;
    const team = row.team_name || row.team;
    if (team && team !== "Unknown Team") team_name ||= team;
    team_color ||= row.team_color;
  }
  return { driver_code: code, number, team_name, team_color };
}

export function lapCompound(value, lap, stints) {
  const recorded = value?.trim().toUpperCase();
  if (recorded && recorded !== "UNKNOWN") return recorded;
  const stint = stints?.find((s) => s.first <= lap && s.last >= lap);
  const compound = stint?.compound?.trim().toUpperCase();
  return compound && compound !== "UNKNOWN" ? compound : null;
}
