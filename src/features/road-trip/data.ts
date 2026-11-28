import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { RouteSummary, TripRoute, TripStop } from "./types";

/** Server-only loaders for precomputed route files (seed/routes/<route>/route.json + stops.json). */
const ROOT = () => path.join(process.cwd(), "seed", "routes");
const cache = new Map<string, { route: TripRoute; stops: TripStop[] }>();

export function listRouteIds(): string[] {
  if (!existsSync(ROOT())) return [];
  return readdirSync(ROOT()).filter((d) => existsSync(path.join(ROOT(), d, "route.json")));
}

export function loadRoute(id: string): { route: TripRoute; stops: TripStop[] } | null {
  if (!/^[a-z0-9-]+$/.test(id)) return null;
  if (!cache.has(id)) {
    const dir = path.join(ROOT(), id);
    if (!existsSync(path.join(dir, "route.json"))) return null;
    const route = JSON.parse(readFileSync(path.join(dir, "route.json"), "utf8")) as TripRoute;
    const { stops } = JSON.parse(readFileSync(path.join(dir, "stops.json"), "utf8")) as { stops: TripStop[] };
    cache.set(id, { route, stops: stops.sort((a, b) => a.order - b.order) });
  }
  return cache.get(id)!;
}

export function routeSummary(id: string): RouteSummary | null {
  const r = loadRoute(id);
  if (!r) return null;
  return {
    ...r.route,
    stops: r.stops.map(({ places, ...s }) => ({ ...s, travelCenters: (places.fuel?.items ?? []).filter((p) => p.travelCenter).length })),
  };
}
