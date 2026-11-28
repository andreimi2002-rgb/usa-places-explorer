/**
 * Road Trip America — route import (generic; one run per route folder).
 *
 *   npx tsx scripts/road-trip/import-route.ts --route=i95-fl
 *
 * Reads   data/routes/<route>/route.json   (configuration)
 *         data/routes/<route>/stops.json   (curated stop list; a DRAFT is generated from real exits if missing)
 * Writes  seed/routes/<route>/route.json   (route geometry, exits with mile positions, stages, sources)
 *         seed/routes/<route>/stops.json   (resolved stops: exits, town facts, nearby places by category)
 *
 * Sources: OpenStreetMap from the Geofabrik regional extract, read locally (ODbL; no API calls; downloaded once and
 * MD5-verified), Census places and population already in America 360, America 360 entity pages
 * (Wikidata/Wikipedia/Commons) linked by Wikidata ID.
 * Idempotent: re-runs use the cached extract and rewrite identical output (no duplicates).
 */
import { readdirSync, readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { haversineKm } from "../../src/lib/data/fixture-provider";
import { loadSeedInputs } from "../../src/lib/data/inputs";
import { sourceSchema } from "../../src/lib/domain/schemas";
import { SEED_DIR } from "../ingest/lib";
import { extractRoute, type OsmElement } from "./osm-extract";

// ------------------------------------------------------------------ configuration
const RouteConfig = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string(),
  subtitle: z.string(),
  chapter: z.number(),
  state: z.string().length(2),
  stateName: z.string(),
  direction: z.enum(["north", "south", "east", "west"]),
  description: z.string(),
  osm: z.object({ extract: z.string(), routeTags: z.record(z.string(), z.string()), stateTag: z.string(), preferRelationDirection: z.string() }),
  placeRadiusMeters: z.number().min(500).max(10000),
  maxPlacesPerCategory: z.number().int().min(1),
  finish: z.object({ name: z.string(), note: z.string() }),
  stages: z.array(z.object({ id: z.string(), name: z.string(), towns: z.array(z.object({ name: z.string(), stops: z.number().int().min(1).optional() })), finish: z.boolean().optional() })).min(1),
});
type RouteConfig = z.infer<typeof RouteConfig>;

const StopsFile = z.object({
  status: z.enum(["draft", "reviewed"]),
  note: z.string().optional(),
  stops: z.array(z.object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    order: z.number().int(),
    stage: z.string(),
    title: z.string(),
    /** OSM node ids of the exit(s) (motorway_junction) this stop uses. */
    exitNodes: z.array(z.number().int()).min(1),
    /** Exit numbers as signed in OSM, for humans editing the file (checked against the nodes). */
    exitRefs: z.array(z.string()),
    town: z.string().optional(),
    finish: z.boolean().optional(),
    /** Optional: OSM element ids ("node/123", "way/456") to always feature first. */
    pinned: z.array(z.string()).optional(),
    /** Optional: OSM element ids to hide. */
    hidden: z.array(z.string()).optional(),
    /** Optional: search radius for this stop (default: placeRadiusMeters), e.g. when the town center is far from the exit. */
    radiusMeters: z.number().min(500).max(12000).optional(),
  })).min(1),
});
type StopsFile = z.infer<typeof StopsFile>;

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const routeId = arg("route") ?? "i95-fl";
const CONFIG_DIR = path.join(process.cwd(), "data", "routes", routeId);
const OUT_DIR = path.join(SEED_DIR, "routes", routeId);
const config = RouteConfig.parse(JSON.parse(readFileSync(path.join(CONFIG_DIR, "route.json"), "utf8")));
const MI = 0.621371;
const writeJson = (file: string, data: unknown) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(data, null, 1)}\n`);
};

// ------------------------------------------------------------------ geometry helpers
type Pt = { lat: number; lon: number };
const km = (a: Pt, b: Pt) => haversineKm(a.lat, a.lon, b.lat, b.lon);
/** Douglas–Peucker simplification in degrees (tolerance ~ meters / 111,000). */
function simplify(pts: Pt[], tolMeters: number): Pt[] {
  if (pts.length < 3) return pts;
  const tol = tolMeters / 111000;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const A = pts[a]!;
    const B = pts[b]!;
    let max = 0;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const P = pts[i]!;
      const dx = B.lon - A.lon;
      const dy = B.lat - A.lat;
      const t = dx || dy ? Math.max(0, Math.min(1, ((P.lon - A.lon) * dx + (P.lat - A.lat) * dy) / (dx * dx + dy * dy))) : 0;
      const d = Math.hypot(P.lon - (A.lon + t * dx), P.lat - (A.lat + t * dy));
      if (d > max) {
        max = d;
        idx = i;
      }
    }
    if (max > tol && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}
const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** Cyrillic/Greek look-alikes that sometimes slip into OSM exit numbers (e.g. "8А" typed with a Cyrillic А). */
const HOMOGLYPHS: Record<string, string> = { "А": "A", "В": "B", "С": "C", "Е": "E", "Н": "H", "К": "K", "М": "M", "О": "O", "Р": "P", "Т": "T", "Х": "X", "Α": "A", "Β": "B" };
const cleanRef = (r: string) => [...r].map((ch) => HOMOGLYPHS[ch] ?? ch).join("");
const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

// ------------------------------------------------------------------ categories (OSM tags → stop sections)
export const CATEGORIES = ["fuel", "food", "stores", "nature", "sports", "history", "rest"] as const;
type Category = (typeof CATEGORIES)[number];
const TRAVEL_CENTER_BRANDS = /^(buc-ee's|love's|pilot|flying j|ta|travelcenters of america|petro|wawa|racetrac|sheetz|circle k|speedway|7-eleven|shell|chevron|exxon|mobil|bp|marathon|sunoco|murphy usa|costco gasoline)$/i;
function categorize(t: Record<string, string>): Category | null {
  if (t.highway === "rest_area" || (t.tourism === "information" && /welcome center/i.test(t.name ?? ""))) return "rest";
  if (t.amenity === "fuel" || t.highway === "services") return "fuel";
  if (["restaurant", "fast_food", "cafe", "food_court", "ice_cream"].includes(t.amenity ?? "")) return "food";
  if (["mall", "department_store", "supermarket", "wholesale", "outlet"].includes(t.shop ?? "") || t.amenity === "marketplace") return "stores";
  if (["stadium", "golf_course"].includes(t.leisure ?? "") || t.highway === "raceway") return "sports";
  if (["museum", "gallery", "attraction", "zoo", "aquarium", "theme_park"].includes(t.tourism ?? "") || t.historic || ["theatre", "arts_centre"].includes(t.amenity ?? "")) return "history";
  if (["park", "nature_reserve", "garden"].includes(t.leisure ?? "") || ["protected_area", "national_park"].includes(t.boundary ?? "") || t.natural === "beach") return "nature";
  return null;
}
function kindLabel(t: Record<string, string>): string {
  const v = t.highway === "services" ? "travel center" : t.amenity ?? t.shop ?? t.leisure ?? t.tourism ?? t.boundary ?? t.natural ?? (t.historic ? `historic ${t.historic}` : null) ?? t.highway ?? "place";
  return v.replace(/_/g, " ");
}

// ------------------------------------------------------------------ main
async function main() {
  // 1) read the regional OSM extract locally: route relations, their ways, exits, ramps and candidate places
  const rt = config.osm.routeTags;
  const ex = await extractRoute({
    region: config.osm.extract,
    key: JSON.stringify({ rt, v: 1, places: "categorize-v1" }),
    isRoute: (t) => Object.entries(rt).every(([k, v]) => t[k] === v),
    isPlace: (t) => categorize(t) !== null,
  });
  console.log(`extract: ${ex.source.file} (md5 ${ex.source.md5.slice(0, 8)}, OSM data as of ${ex.source.replicationTimestamp})`);
  // the relation for this state and direction (extracts include a margin into neighboring states)
  const inState = (t: Record<string, string>) => t["is_in:state"] === config.osm.stateTag || (t.description ?? t.name ?? "").includes(`(${config.osm.stateTag})`);
  const candidates = ex.relations.filter((r) => inState(r.tags ?? {}));
  const relation = candidates.find((e) => e.tags?.direction === config.osm.preferRelationDirection) ?? candidates[0];
  if (!relation) throw new Error("route relation not found in OSM");
  console.log(`relation ${relation.id}: ${relation.tags?.description ?? relation.tags?.name}`);

  // 2) its ways (geometry), exits (motorway_junction nodes on them) and the ramps leaving them (signed destinations)
  const memberIds = new Set((relation.members ?? []).filter((m) => m.type === "way").map((m) => m.ref));
  const ways = new Map(ex.routeWays.filter((w) => memberIds.has(w.id) && w.geometry?.length).map((w) => [w.id, w]));
  const onRoute = new Set([...ways.values()].flatMap((w) => w.nodes ?? []));
  const junctions = ex.junctions.filter((j) => onRoute.has(j.id));
  const ramps = ex.ramps.filter((w) => onRoute.has(w.nodes?.[0] ?? -1));

  // chain the member ways in relation order into one line, flipping ways to keep it continuous
  const line: Pt[] = [];
  let gaps = 0;
  for (const m of relation.members ?? []) {
    if (m.type !== "way") continue;
    const w = ways.get(m.ref);
    if (!w?.geometry?.length) continue;
    let g = w.geometry.map((p) => ({ lat: p.lat, lon: p.lon }));
    if (line.length) {
      const end = line[line.length - 1]!;
      if (km(end, g[g.length - 1]!) < km(end, g[0]!)) g = g.reverse();
      if (km(end, g[0]!) > 0.05) gaps++;
      if (km(end, g[0]!) < 0.001) g = g.slice(1);
    }
    line.push(...g);
  }
  // ensure the line runs in the travel direction (north: increasing latitude)
  if (config.direction === "north" && line[0]!.lat > line[line.length - 1]!.lat) line.reverse();
  const cum: number[] = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1]! + km(line[i - 1]!, line[i]!));
  const totalKm = cum[cum.length - 1]!;
  console.log(`line: ${line.length} points, ${(totalKm * MI).toFixed(1)} miles, ${gaps} gaps between member ways`);
  const mileAt = (p: Pt) => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < line.length; i++) {
      const d = km(p, line[i]!);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return { mile: Math.round(cum[best]! * MI * 10) / 10, offKm: bestD };
  };

  // exits: numbered junctions on the route, with ramp destinations as signed in OSM
  const rampsFrom = new Map<number, OsmElement[]>();
  for (const w of ramps) {
    const first = w.nodes?.[0];
    if (first !== undefined) rampsFrom.set(first, [...(rampsFrom.get(first) ?? []), w]);
  }
  const exits = junctions
    .filter((j) => j.tags?.ref)
    .map((j) => {
      const pos = mileAt({ lat: j.lat!, lon: j.lon! });
      const rs = rampsFrom.get(j.id) ?? [];
      const dest = [...new Set(rs.flatMap((w) => [w.tags?.destination, w.tags?.["destination:ref"]].filter(Boolean) as string[]))];
      return {
        osmNode: j.id, ref: cleanRef(j.tags!.ref!), osmRef: j.tags!.ref!, name: j.tags?.name ?? null, exitTo: j.tags?.exit_to ?? null,
        destinations: dest.slice(0, 4), lat: j.lat!, lon: j.lon!, mile: pos.mile,
      };
    })
    .sort((a, b) => a.mile - b.mile);
  for (const e of exits) if (e.osmRef !== e.ref) console.log(`warning: OSM node ${e.osmNode} has exit ref "${e.osmRef}" with look-alike characters; shown as "${e.ref}" (worth fixing in OSM)`);
  console.log(`exits: ${exits.length} numbered junctions (${junctions.length - exits.length} unnumbered skipped); first ${exits[0]?.ref} at mile ${exits[0]?.mile}, last ${exits.at(-1)?.ref} at mile ${exits.at(-1)?.mile}`);

  // 3) towns (Census places in this state) with population and county
  const inputs = loadSeedInputs();
  const areas = inputs.census.areas;
  const geo = inputs.geography;
  const allAreas = [...areas, ...((geo?.areas ?? []) as typeof areas)];
  const bySlug = new Map(allAreas.map((a) => [a.slug, a]));
  const pop = new Map(inputs.census.facts.filter((f) => f.key === "population-estimate").map((f) => [f.subjectSlug, { value: Number(f.value), asOf: f.asOf, sourceId: f.sourceId }]));
  const towns = areas
    .filter((a) => (a.areaType === "municipality" || a.areaType === "cdp") && a.internalPoint && a.slug.endsWith(`-${config.state.toLowerCase()}`))
    .map((a) => ({ slug: a.slug, name: a.name, typeLabel: a.typeLabel, county: (geo?.parentOverrides as Record<string, string> | undefined)?.[a.slug] ?? a.parentSlug, point: a.internalPoint!, radiusKm: Math.max(1.5, Math.sqrt(((a.landAreaSqMi ?? 1) * 2.59) / Math.PI)), population: pop.get(a.slug) ?? null }));
  const townOf = (p: Pt) => {
    let inside: { t: (typeof towns)[number]; s: number } | null = null;
    let near: { t: (typeof towns)[number]; d: number } | null = null;
    for (const t of towns) {
      const d = km(p, t.point);
      if (d / t.radiusKm <= 1.1 && (!inside || d / t.radiusKm < inside.s)) inside = { t, s: d / t.radiusKm };
      if (!near || d - t.radiusKm < near.d) near = { t, d: d - t.radiusKm };
    }
    return inside ? { town: inside.t, inside: true } : { town: near!.t, inside: false };
  };

  // 4) the stop list: curated file, or a generated DRAFT from real exits
  const stopsPath = path.join(CONFIG_DIR, "stops.json");
  let stopsFile: StopsFile;
  if (existsSync(stopsPath)) {
    stopsFile = StopsFile.parse(JSON.parse(readFileSync(stopsPath, "utf8")));
    console.log(`stops: using ${stopsFile.status} list (${stopsFile.stops.length} stops)`);
  } else {
    stopsFile = draftStops(config, exits, towns, townOf);
    writeJson(stopsPath, stopsFile);
    console.log(`stops: wrote a DRAFT list with ${stopsFile.stops.length} stops to ${path.relative(process.cwd(), stopsPath)}`);
  }
  // gate: every exit of every stop exists in OSM with its exit number
  const exitById = new Map(exits.map((e) => [e.osmNode, e]));
  for (const s of stopsFile.stops) {
    for (const [i, id] of s.exitNodes.entries()) {
      const e = exitById.get(id);
      if (!e) throw new Error(`stop ${s.id}: exit node ${id} is not a numbered I-95 junction in OSM`);
      if (s.exitRefs[i] !== undefined && s.exitRefs[i] !== e.ref) throw new Error(`stop ${s.id}: exit node ${id} is signed "${e.ref}" in OSM, not "${s.exitRefs[i]}"`);
    }
  }

  // 5) places near every stop (named OSM features of the categories below; nodes, or the center of ways/relations)
  const anchor = (s: StopsFile["stops"][number]) => {
    if (s.finish) return line[line.length - 1]!;
    const e = s.exitNodes.map((id) => exitById.get(id)!);
    return { lat: e.reduce((t, x) => t + x.lat, 0) / e.length, lon: e.reduce((t, x) => t + x.lon, 0) / e.length };
  };
  const anchors = stopsFile.stops.map((s) => ({ s, p: anchor(s) }));
  const R = config.placeRadiusMeters;
  const placeElements = new Map<string, OsmElement>(ex.places.map((e) => [`${e.type}/${e.id}`, e]));
  const osmBase = ex.source.replicationTimestamp ?? "unknown";

  // America 360 entities by Wikidata ID (to link places to their encyclopedia pages)
  const entityByQid = new Map<string, { slug: string; name: string; prominence: number; image: { url: string; author?: string; license?: string } | null }>();
  for (const f of readdirSync(path.join(SEED_DIR, "generated")).filter((x) => /^enrich-.*\.json$/.test(x))) {
    const b = JSON.parse(readFileSync(path.join(SEED_DIR, "generated", f), "utf8")) as { entities: { qid: string; slug: string; curatedSlug?: string; name: string; prominence?: number; media?: { url: string; kind: string; author?: string; license?: string }[] }[] };
    for (const e of b.entities) {
      if (!e.qid || entityByQid.has(e.qid)) continue;
      const photo = e.media?.find((m) => m.kind === "photo");
      entityByQid.set(e.qid, { slug: e.curatedSlug ?? e.slug, name: e.name, prominence: e.prominence ?? 0, image: photo ? { url: photo.url, ...(photo.author ? { author: photo.author } : {}), ...(photo.license ? { license: photo.license } : {}) } : null });
    }
  }

  type Place = { osm: string; name: string; category: Category; kind: string; brand: string | null; lat: number; lon: number; distanceKm: number; wikidata: string | null; entity: { slug: string; prominence: number } | null; website: string | null; address: string | null; travelCenter: boolean };
  const perStop = new Map<string, Place[]>(anchors.map(({ s }) => [s.id, []]));
  for (const e of placeElements.values()) {
    const t = e.tags ?? {};
    const cat = categorize(t);
    const p = e.center ?? (e.lat !== undefined ? { lat: e.lat, lon: e.lon! } : null);
    if (!cat || !p || !t.name) continue;
    // assign to the nearest stop within the radius
    let best: { id: string; d: number } | null = null;
    for (const { s, p: a } of anchors) {
      const d = km(p, a);
      if (d * 1000 <= (s.radiusMeters ?? R) * 1.05 && (!best || d < best.d)) best = { id: s.id, d };
    }
    if (!best) continue;
    const qid = t.wikidata ?? null; // the place's own item (a brand's item is not the place)
    const ent = t.wikidata ? entityByQid.get(t.wikidata) ?? null : null;
    const addr = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ");
    perStop.get(best.id)!.push({
      osm: `${e.type}/${e.id}`, name: t.name, category: cat, kind: kindLabel(t), brand: t.brand ?? null, lat: Math.round(p.lat * 1e6) / 1e6, lon: Math.round(p.lon * 1e6) / 1e6,
      distanceKm: Math.round(best.d * 10) / 10, wikidata: qid, entity: ent ? { slug: ent.slug, prominence: ent.prominence } : null,
      website: t.website ?? t["contact:website"] ?? null, address: addr ? `${addr}${t["addr:city"] ? `, ${t["addr:city"]}` : ""}` : null,
      travelCenter: t.highway === "services" || (cat === "fuel" && TRAVEL_CENTER_BRANDS.test(t.brand ?? t.name ?? "") && /buc-ee|love's|pilot|flying j|travelcenters|petro/i.test(t.brand ?? t.name ?? "")),
    });
  }

  // 6) resolve stops: dedupe places, rank, cap per category, attach exits and town facts
  const stages = config.stages.map((st) => ({ id: st.id, name: st.name }));
  const resolved = stopsFile.stops
    .slice()
    .sort((a, b) => a.order - b.order)
    .map((s) => {
      const p = anchors.find((x) => x.s.id === s.id)!.p;
      const ex = s.exitNodes.map((id) => exitById.get(id)!);
      const tw = s.town ? towns.find((t) => t.name === s.town) ?? townOf(p).town : townOf(p).town;
      const hidden = new Set(s.hidden ?? []);
      const pinned = new Set(s.pinned ?? []);
      const raw = perStop.get(s.id)!.filter((x) => !hidden.has(x.osm));
      // duplicates: same name and category within 300 m (e.g. a mall mapped as a node and as an area)
      const kept: Place[] = [];
      for (const x of raw.sort((a, b) => Number(!!b.wikidata) - Number(!!a.wikidata) || a.distanceKm - b.distanceKm)) {
        if (kept.some((k) => k.category === x.category && norm(k.name) === norm(x.name) && km(k, x) < 0.3)) continue;
        kept.push(x);
      }
      const places: Record<string, { total: number; items: Place[] }> = {};
      for (const c of CATEGORIES) {
        const all = kept.filter((x) => x.category === c);
        // featured order: pinned, America 360 entities (by prominence), places with their own Wikidata item,
        // travel centers, local (non-chain) places, then chains; each chain is shown once (its nearest location)
        const ranked = all.sort((a, b) =>
          Number(pinned.has(b.osm)) - Number(pinned.has(a.osm)) ||
          (b.entity?.prominence ?? -1) - (a.entity?.prominence ?? -1) ||
          Number(!!b.wikidata) - Number(!!a.wikidata) ||
          Number(b.travelCenter) - Number(a.travelCenter) ||
          Number(!b.brand) - Number(!a.brand) ||
          a.distanceKm - b.distanceKm,
        );
        const brands = new Set<string>();
        const featured = ranked.filter((x) => {
          if (!x.brand || pinned.has(x.osm)) return true;
          const k = norm(x.brand);
          if (brands.has(k)) return false;
          brands.add(k);
          return true;
        });
        if (all.length) places[c] = { total: all.length, items: featured.slice(0, config.maxPlacesPerCategory) };
      }
      const mile = s.finish ? Math.round(totalKm * MI * 10) / 10 : Math.min(...ex.map((e) => e.mile));
      return {
        id: s.id, order: s.order, stage: s.stage, title: s.title, finish: !!s.finish, mile, radiusKm: (s.radiusMeters ?? R) / 1000,
        exits: ex.map((e) => ({ ref: e.ref, osmNode: e.osmNode, name: e.name, exitTo: e.exitTo, destinations: e.destinations })),
        lat: Math.round(p.lat * 1e6) / 1e6, lon: Math.round(p.lon * 1e6) / 1e6,
        town: {
          slug: tw.slug, name: tw.name, typeLabel: tw.typeLabel, countySlug: tw.county, county: bySlug.get(tw.county ?? "")?.name ?? null,
          population: tw.population, distanceKm: Math.round(km(p, tw.point) * 10) / 10,
        },
        placeCounts: Object.fromEntries(Object.entries(places).map(([c, v]) => [c, v.total])),
        places,
      };
    });
  for (const s of resolved) {
    if (!stages.some((st) => st.id === s.stage)) throw new Error(`stop ${s.id} uses unknown stage ${s.stage}`);
    const n = Object.values(s.places).reduce((t, v) => t + v.items.length, 0);
    console.log(`${String(s.order).padStart(2)} ${s.title.padEnd(40)} exit ${s.exits.map((e) => e.ref).join("/").padEnd(8)} mile ${String(s.mile).padStart(5)} · ${s.town.name} · ${n} places`);
  }

  // 7) outputs (deterministic: no timestamps except the OSM data timestamp)
  const sources = {
    osm: { title: "OpenStreetMap, Geofabrik extract (read locally)", url: ex.source.url, license: "ODbL 1.0 — © OpenStreetMap contributors (https://www.openstreetmap.org/copyright)", dataTimestamp: osmBase, relation: relation.id, wikidata: relation.tags?.wikidata ?? null, md5: ex.source.md5 },
    census: { title: "U.S. Census Bureau: Gazetteer places and Vintage 2025 population estimates (via America 360)", sourceIds: ["census-gazetteer-2026-places", "census-popest-v2025-subcounty-fl"] },
    entities: { title: "America 360 entity pages (Wikidata CC0, Wikipedia CC BY-SA, Commons per-file licenses)" },
  };
  writeJson(path.join(OUT_DIR, "route.json"), {
    id: config.id, title: config.title, subtitle: config.subtitle, chapter: config.chapter, state: config.state, stateName: config.stateName, direction: config.direction,
    description: config.description, finish: config.finish, status: stopsFile.status,
    lengthMiles: Math.round(totalKm * MI * 10) / 10, stages,
    line: simplify(line, 25).map((p) => [Math.round(p.lon * 1e5) / 1e5, Math.round(p.lat * 1e5) / 1e5]),
    exits: exits.map((e) => ({ ref: e.ref, ...(e.osmRef !== e.ref ? { osmRef: e.osmRef } : {}), osmNode: e.osmNode, mile: e.mile, lat: Math.round(e.lat * 1e5) / 1e5, lon: Math.round(e.lon * 1e5) / 1e5 })),
    sources,
  });
  writeJson(path.join(OUT_DIR, "stops.json"), { route: config.id, status: stopsFile.status, placeRadiusMeters: R, stops: resolved });
  console.log(`wrote seed/routes/${config.id}/route.json and stops.json (OSM data as of ${osmBase})`);

  // 8) record the sources in the America 360 source registry (upsert by id: re-runs never duplicate)
  const region = config.osm.extract.split("/").pop()!;
  upsertSources([
    {
      id: `osm-geofabrik-${region}`,
      kind: "dataset",
      title: `OpenStreetMap — Geofabrik extract: ${config.stateName}`,
      publisher: "OpenStreetMap contributors (extract by Geofabrik GmbH)",
      url: ex.source.url,
      datasetVersion: `${ex.source.file} · OSM data as of ${osmBase} · md5 ${ex.source.md5}`,
      license: "ODbL 1.0 — © OpenStreetMap contributors",
      termsUrl: "https://www.openstreetmap.org/copyright",
      redisplayPermitted: true,
      coverage: "Road Trip America: route geometry, exits (motorway_junction refs), ramp destinations and named places near each stop",
      expectedFields: ["route relation", "exit ref", "destination", "name", "amenity/shop/leisure/tourism/historic", "wikidata"],
      retrievalMethod: "Download once (MD5-verified), read locally with scripts/road-trip/import-route.ts; the public Overpass API refuses automated imports",
      refreshInterval: "Per import run (Geofabrik updates daily)",
      limitations: "Volunteer-mapped: coverage of small businesses varies; exit numbers and places are as mapped in OSM.",
      checksumSha256: ex.source.sha256,
      ...(ex.source.replicationTimestamp ? { retrievedAt: ex.source.replicationTimestamp } : {}),
    },
    {
      id: "openfreemap",
      kind: "reference",
      title: "OpenFreeMap vector map tiles (style: Fiord)",
      publisher: "OpenFreeMap (tiles © OpenMapTiles, data © OpenStreetMap contributors)",
      url: "https://openfreemap.org/",
      license: "Free public instance, no key; OpenMapTiles schema; map data ODbL — attribution shown on every map",
      termsUrl: "https://openfreemap.org/tos/",
      redisplayPermitted: true,
      coverage: "Background map tiles for Road Trip America (loaded live by MapLibre GL in the browser)",
      expectedFields: [],
      retrievalMethod: "Live tiles in the browser; no bulk downloads",
      refreshInterval: "Live",
      limitations: "No SLA; the public service may change or stop.",
    },
  ]);
}

/** Insert or replace entries in seed/curated/sources.json by id, validated against the registry schema. */
function upsertSources(entries: Record<string, unknown>[]) {
  const file = path.join(SEED_DIR, "curated", "sources.json");
  const reg = JSON.parse(readFileSync(file, "utf8")) as { sources: Record<string, unknown>[] };
  for (const e of entries) {
    sourceSchema.parse(e);
    const i = reg.sources.findIndex((s) => s.id === e.id);
    if (i >= 0) reg.sources[i] = e;
    else reg.sources.push(e);
  }
  writeFileSync(file, `${JSON.stringify(reg, null, 2)}\n`);
  console.log(`source registry: ${entries.map((e) => e.id).join(", ")} recorded`);
}

/** A draft stop list from real data: for each town in each stage, the numbered exits nearest the town center, spaced ≥ 3 miles apart. */
function draftStops(
  config: RouteConfig,
  exits: { osmNode: number; ref: string; osmRef: string; mile: number; lat: number; lon: number }[],
  towns: { name: string; point: Pt; radiusKm: number }[],
  townOf: (p: Pt) => { town: { name: string }; inside: boolean },
): StopsFile {
  const stops: StopsFile["stops"] = [];
  let order = 1;
  const used = new Set<number>();
  for (const st of config.stages) {
    const picked: { e: (typeof exits)[number]; town: string; centerKm: number; townKm: number }[] = [];
    for (const tw of st.towns) {
      const t = towns.find((x) => x.name === tw.name);
      if (!t) throw new Error(`stage ${st.id}: town "${tw.name}" is not a Census place in ${config.stateName}`);
      const candidates = exits
        .filter((e) => !used.has(e.osmNode) && !(st.finish && e.osmNode === exits[exits.length - 1]!.osmNode))
        .map((e) => ({ e, d: km(e, t.point), inTown: townOf(e).town.name === t.name }))
        .filter((c) => c.inTown || c.d <= t.radiusKm + 16)
        .sort((a, b) => Number(b.inTown) - Number(a.inTown) || a.d - b.d);
      const want = tw.stops ?? 1;
      const mine: (typeof exits)[number][] = [];
      // the very first stop of the route starts at its first exit
      if (stops.length === 0 && picked.length === 0 && exits[0] && !used.has(exits[0].osmNode)) mine.push(exits[0]);
      for (const c of candidates) {
        if (mine.length >= want) break;
        if (mine.some((m) => Math.abs(m.mile - c.e.mile) < 3)) continue;
        mine.push(c.e);
      }
      if (!mine.length) throw new Error(`stage ${st.id}: no I-95 exit found near ${tw.name}`);
      for (const e of mine) {
        used.add(e.osmNode);
        picked.push({ e, town: t.name, centerKm: km(e, t.point), townKm: t.radiusKm });
      }
    }
    picked.sort((a, b) => a.e.mile - b.e.mile);
    const perTown = new Map<string, number>();
    for (const p of picked) {
      const n = (perTown.get(p.town) ?? 0) + 1;
      perTown.set(p.town, n);
      const many = (st.towns.find((x) => x.name === p.town)?.stops ?? 1) > 1;
      // when the exit is outside the town (I-95 bypasses it), widen this stop so it reaches the town center
      const reach = p.centerKm > p.townKm ? Math.min(12000, Math.ceil(((p.centerKm + 2.5) * 1000) / 500) * 500) : 0;
      stops.push({ id: slugify(`${p.town}-exit-${p.e.ref}`), order: order++, stage: st.id, title: many ? `${p.town} (Exit ${p.e.ref})` : p.town, exitNodes: [p.e.osmNode], exitRefs: [p.e.ref], town: p.town, ...(reach > config.placeRadiusMeters ? { radiusMeters: reach } : {}) });
    }
    if (st.finish) {
      const last = exits[exits.length - 1]!;
      stops.push({ id: slugify(config.finish.name), order: order++, stage: st.id, title: config.finish.name, exitNodes: [last.osmNode], exitRefs: [last.ref], finish: true });
    }
  }
  return { status: "draft", note: "DRAFT generated from OpenStreetMap exits and Census places. Edit freely: reorder, retitle, change exitNodes/exitRefs (must match OSM), pin or hide places by OSM id, then re-run the import.", stops };
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
