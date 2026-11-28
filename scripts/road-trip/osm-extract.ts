/**
 * Road Trip America — read a Geofabrik OSM extract (.osm.pbf) locally, no API calls.
 *
 * Why: the public Overpass API now refuses automated imports ("intended for browser-based and human-operated
 * tools; for automated use run a local instance"), so imports read the regional extract instead, as the
 * OSM wiki recommends for bulk use. Geofabrik extracts are free downloads of OpenStreetMap data (ODbL 1.0).
 *
 * Three streaming passes over the file (nodes come before ways, ways before relations):
 *   A. junction nodes, place nodes (with coordinates), place ways, motorway ramps, route + place relations
 *   B. node lists of the route's member ways and of the place relations' member ways
 *   C. coordinates of every node needed for geometry and centers
 * The result (Overpass-shaped elements) is cached as JSON next to the extract, keyed by its MD5 and the
 * matching rules, so re-runs skip the passes entirely.
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createOSMStream } from "osm-pbf-parser-node";
import { RAW_DIR, USER_AGENT } from "../ingest/lib";

export type OsmElement = {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  geometry?: { lat: number; lon: number }[];
  nodes?: number[];
  members?: { type: string; ref: number; role: string }[];
  tags?: Record<string, string>;
};
export type Extract = {
  source: { region: string; file: string; md5: string; sha256: string; url: string; replicationTimestamp: string | null };
  relations: OsmElement[];
  routeWays: OsmElement[];
  junctions: OsmElement[];
  ramps: OsmElement[];
  places: OsmElement[];
};
type Raw = { type: "node" | "way" | "relation"; id: number; lat?: number; lon?: number; refs?: number[]; members?: { type: string; ref: number; role: string }[]; tags?: Record<string, string> };

const DIR = path.join(RAW_DIR, "geofabrik");
const BASE = "https://download.geofabrik.de";
const hashFile = (file: string) =>
  new Promise<{ md5: string; sha256: string }>((resolve, reject) => {
    const m = createHash("md5");
    const s = createHash("sha256");
    createReadStream(file).on("data", (d) => { m.update(d); s.update(d); }).on("end", () => resolve({ md5: m.digest("hex"), sha256: s.digest("hex") })).on("error", reject);
  });

/** Download (once) and verify a Geofabrik extract, e.g. region "north-america/us/florida". */
export async function ensureExtract(region: string): Promise<{ file: string; md5: string; sha256: string; url: string }> {
  mkdirSync(DIR, { recursive: true });
  const name = `${region.split("/").pop()}-latest.osm.pbf`;
  const file = path.join(DIR, name);
  const url = `${BASE}/${region}-latest.osm.pbf`;
  const md5Path = `${file}.md5`;
  if (!existsSync(md5Path)) {
    const r = await fetch(`${url}.md5`, { headers: { "user-agent": USER_AGENT } });
    if (!r.ok) throw new Error(`Geofabrik MD5 HTTP ${r.status}`);
    writeFileSync(md5Path, await r.text());
  }
  const expected = readFileSync(md5Path, "utf8").trim().split(/\s+/)[0]!;
  if (!existsSync(file)) {
    console.log(`geofabrik: downloading ${url} (one time)`);
    const r = await fetch(url, { headers: { "user-agent": USER_AGENT } });
    if (!r.ok || !r.body) throw new Error(`Geofabrik HTTP ${r.status}`);
    await pipeline(Readable.fromWeb(r.body as never), createWriteStream(`${file}.part`));
    renameSync(`${file}.part`, file);
  }
  const got = await hashFile(file);
  if (got.md5 !== expected) throw new Error(`MD5 mismatch for ${name}: expected ${expected}, got ${got.md5}. Delete the file and re-run.`);
  return { file, ...got, url };
}

async function* stream(file: string, withTags: boolean | { node?: boolean; way?: boolean; relation?: boolean }) {
  for await (const item of createOSMStream(file, { withTags: withTags as never, withInfo: false })) {
    const it = item as Raw | Raw[];
    if (Array.isArray(it)) for (const x of it) yield x;
    else if ((it as Raw).type) yield it as Raw;
  }
}

/** Pick evenly spaced items (keeps relation/way centers cheap to compute). */
const sample = <T>(xs: T[], n: number) => (xs.length <= n ? xs : Array.from({ length: n }, (_, i) => xs[Math.floor((i * xs.length) / n)]!));

export async function extractRoute(opts: {
  region: string;
  /** Unique key of the matching rules (changes invalidate the cache). */
  key: string;
  isRoute: (tags: Record<string, string>) => boolean;
  isPlace: (tags: Record<string, string>) => boolean;
}): Promise<Extract> {
  const pbf = await ensureExtract(opts.region);
  const cacheFile = path.join(DIR, `extract-${createHash("sha256").update(`${pbf.md5}|${opts.key}`).digest("hex").slice(0, 20)}.json`);
  if (existsSync(cacheFile)) {
    const cached = JSON.parse(readFileSync(cacheFile, "utf8")) as Extract;
    return { ...cached, source: { ...cached.source, sha256: pbf.sha256 } };
  }
  const t0 = Date.now();
  let header: { osmosis_replication_timestamp?: number } | null = null;

  // ---- pass A
  const junctions = new Map<number, Raw>();
  const placeNodes: Raw[] = [];
  const placeWays = new Map<number, Raw>();
  const ramps: Raw[] = [];
  const routeRels: Raw[] = [];
  const placeRels: Raw[] = [];
  let n = 0;
  for await (const it of createOSMStream(pbf.file, { withInfo: false })) {
    const x = it as Raw & { osmosis_replication_timestamp?: number };
    if (!x.type) {
      header = x;
      continue;
    }
    if (++n % 20_000_000 === 0) console.log(`  pass A: ${n / 1e6}M elements, ${Math.round((Date.now() - t0) / 1000)} s`);
    const t = x.tags;
    if (!t) continue;
    if (x.type === "node") {
      if (t.highway === "motorway_junction") junctions.set(x.id, x);
      if (t.name && opts.isPlace(t)) placeNodes.push(x);
    } else if (x.type === "way") {
      if (t.highway === "motorway_link") ramps.push({ type: "way", id: x.id, refs: x.refs?.slice(0, 1), tags: { highway: t.highway, ...(t.destination ? { destination: t.destination } : {}), ...(t["destination:ref"] ? { "destination:ref": t["destination:ref"] } : {}) } });
      if (t.name && opts.isPlace(t)) placeWays.set(x.id, { type: "way", id: x.id, refs: sample(x.refs ?? [], 24), tags: t });
    } else {
      if (opts.isRoute(t)) routeRels.push(x);
      else if (t.name && opts.isPlace(t)) placeRels.push(x);
    }
  }
  console.log(`  pass A done: ${n} elements, ${junctions.size} junctions, ${placeNodes.length} place nodes, ${placeWays.size} place ways, ${placeRels.length} place relations, ${routeRels.length} route relations (${Math.round((Date.now() - t0) / 1000)} s)`);

  // ---- pass B: node lists of route member ways and place-relation member ways
  const routeWayIds = new Set(routeRels.flatMap((r) => (r.members ?? []).filter((m) => m.type === "way").map((m) => m.ref)));
  const relWayIds = new Set(placeRels.flatMap((r) => sample((r.members ?? []).filter((m) => m.type === "way"), 12).map((m) => m.ref)));
  const wayRefs = new Map<number, number[]>();
  for await (const x of stream(pbf.file, { node: false, way: false, relation: false })) {
    if (x.type !== "way") continue;
    if (routeWayIds.has(x.id)) wayRefs.set(x.id, x.refs ?? []);
    else if (relWayIds.has(x.id)) wayRefs.set(x.id, sample(x.refs ?? [], 4));
  }
  console.log(`  pass B done: ${wayRefs.size} member ways (${Math.round((Date.now() - t0) / 1000)} s)`);

  // ---- pass C: coordinates
  const need = new Set<number>();
  for (const refs of wayRefs.values()) for (const r of refs) need.add(r);
  for (const w of placeWays.values()) for (const r of w.refs ?? []) need.add(r);
  const lat = new Map<number, number>();
  const lon = new Map<number, number>();
  for await (const x of stream(pbf.file, { node: false, way: false, relation: false })) {
    if (x.type !== "node") continue;
    if (need.has(x.id)) {
      lat.set(x.id, x.lat!);
      lon.set(x.id, x.lon!);
    }
  }
  console.log(`  pass C done: ${lat.size}/${need.size} coordinates (${Math.round((Date.now() - t0) / 1000)} s)`);

  const center = (ids: number[]) => {
    const pts = ids.filter((i) => lat.has(i));
    return pts.length ? { lat: pts.reduce((s, i) => s + lat.get(i)!, 0) / pts.length, lon: pts.reduce((s, i) => s + lon.get(i)!, 0) / pts.length } : null;
  };
  const routeWays: OsmElement[] = [...routeWayIds].filter((id) => wayRefs.has(id)).map((id) => {
    const refs = wayRefs.get(id)!;
    return { type: "way", id, nodes: refs, geometry: refs.filter((r) => lat.has(r)).map((r) => ({ lat: lat.get(r)!, lon: lon.get(r)! })) };
  });
  const onRoute = new Set(routeWays.flatMap((w) => w.nodes ?? []));
  const places: OsmElement[] = [
    ...placeNodes.map((x) => ({ type: "node" as const, id: x.id, lat: x.lat!, lon: x.lon!, tags: x.tags! })),
    ...[...placeWays.values()].map((w) => ({ type: "way" as const, id: w.id, center: center(w.refs ?? []) ?? undefined, tags: w.tags! })).filter((w) => w.center),
    ...placeRels.map((r) => {
      const ids = (r.members ?? []).filter((m) => m.type === "way").flatMap((m) => wayRefs.get(m.ref) ?? []);
      return { type: "relation" as const, id: r.id, center: center(ids) ?? undefined, tags: r.tags! };
    }).filter((r) => r.center),
  ];
  const result: Extract = {
    source: { region: opts.region, file: path.basename(pbf.file), md5: pbf.md5, sha256: pbf.sha256, url: pbf.url, replicationTimestamp: header?.osmosis_replication_timestamp ? new Date(header.osmosis_replication_timestamp * 1000).toISOString() : null },
    relations: routeRels.map((r) => ({ type: "relation", id: r.id, members: r.members, tags: r.tags })),
    routeWays,
    junctions: [...junctions.values()].filter((j) => onRoute.has(j.id)).map((j) => ({ type: "node", id: j.id, lat: j.lat!, lon: j.lon!, tags: j.tags! })),
    ramps: ramps.filter((w) => onRoute.has(w.refs?.[0] ?? -1)).map((w) => ({ type: "way", id: w.id, nodes: w.refs, tags: w.tags })),
    places,
  };
  const tmp = `${cacheFile}.tmp`;
  writeFileSync(tmp, JSON.stringify(result));
  renameSync(tmp, cacheFile);
  console.log(`  extract cached (${places.length} places statewide, ${Math.round((Date.now() - t0) / 1000)} s)`);
  return result;
}
