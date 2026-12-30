// This endpoint returns public laps. Persist only racing fields, even if a
// later gateway version adds request metadata or personalised information.
const fields = [
  "status",
  "year",
  "session_id",
  "grand_prix",
  "fetched_at",
  "published_at",
  "circuit",
  "key",
  "name",
  "centerline",
  "total_points",
  "units_per_metre",
  "fastest_lap_time_s",
  "unavailable_drivers",
  "drivers",
  "driver_id",
  "code",
  "number",
  "team_name",
  "team_color",
  "compound",
  "lap_number",
  "lap_time_s",
  "lap_time_str",
  "sector_1",
  "sector_2",
  "sector_3",
  "rank",
  "delta",
  "avg_speed",
  "top_speed",
  "source",
  "telemetry",
  "t",
  "s",
  "d",
  "th",
  "br",
  "g",
  "rpm",
  "drs",
  "x",
  "y",
  "z",
];
const maxRawBytes = 6 * 1024 * 1024;
const maxStoredBytes = 1024 * 1024;

export async function encodeReplay(data) {
  const blob = new Blob([JSON.stringify(data, fields)]);
  if (blob.size > maxRawBytes) return null;
  const gzip =
    typeof CompressionStream !== "undefined" &&
    typeof DecompressionStream !== "undefined";
  const bytes = gzip
    ? await new Response(
        blob.stream().pipeThrough(new CompressionStream("gzip")),
      ).arrayBuffer()
    : await blob.arrayBuffer();
  return bytes.byteLength <= maxStoredBytes ? { bytes, gzip } : null;
}

export async function decodeReplay({ bytes, gzip }) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > maxStoredBytes)
    return null;
  let source = new Blob([bytes]).stream();
  if (gzip) source = source.pipeThrough(new DecompressionStream("gzip"));
  const reader = source.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxRawBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return JSON.parse(await new Blob(chunks).text());
}
