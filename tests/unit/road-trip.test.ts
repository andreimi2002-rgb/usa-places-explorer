import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadRoute, routeSummary } from "@/features/road-trip/data";
import { arrive, counters, emptyProgress, emptySave, importSave, nextStop, reachable, setNote, type RouteProgress } from "@/features/road-trip/progress";
import { CATEGORIES } from "@/features/road-trip/types";

const ROUTE = "i95-fl";
const hasData = existsSync(path.join(process.cwd(), "seed", "routes", ROUTE, "stops.json"));

describe.runIf(hasData)("I-95 Florida data (Phase 1 gate)", () => {
  const { route, stops } = loadRoute(ROUTE)!;
  const exitByNode = new Map(route.exits.map((e) => [e.osmNode, e]));

  it("route geometry and exits come from OSM, ordered from Miami north", () => {
    expect(route.lengthMiles).toBeGreaterThan(370);
    expect(route.lengthMiles).toBeLessThan(395);
    expect(route.line.length).toBeGreaterThan(100);
    expect(route.exits.length).toBeGreaterThan(100);
    expect(route.line[0]![1]).toBeLessThan(route.line.at(-1)![1]); // south → north
    const miles = route.exits.map((e) => e.mile);
    expect([...miles].sort((a, b) => a - b)).toEqual(miles);
    expect(route.sources.osm.license).toMatch(/ODbL/);
  });

  it("30–40 stops, every stop exit exists in OSM with its exit number", () => {
    expect(stops.length).toBeGreaterThanOrEqual(30);
    expect(stops.length).toBeLessThanOrEqual(40);
    for (const s of stops) {
      expect(s.exits.length).toBeGreaterThan(0);
      for (const e of s.exits) {
        const osm = exitByNode.get(e.osmNode);
        expect(osm, `${s.id} exit node ${e.osmNode}`).toBeDefined();
        expect(osm!.ref).toBe(e.ref);
      }
    }
    expect(stops[0]!.stage).toBe("miami");
    expect(stops.at(-1)!.finish).toBe(true);
    const order = stops.map((s) => s.mile);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("every place has an OSM source, a category, coordinates and is within the stop radius; no duplicates", () => {
    const seen = new Set<string>();
    let total = 0;
    for (const s of stops) {
      for (const c of CATEGORIES) {
        for (const p of s.places[c]?.items ?? []) {
          total++;
          expect(p.osm).toMatch(/^(node|way|relation)\/\d+$/);
          expect(p.category).toBe(c);
          expect(p.name.length).toBeGreaterThan(0);
          expect(p.distanceKm).toBeLessThanOrEqual(s.radiusKm * 1.05 + 0.1);
          expect(seen.has(p.osm), `duplicate ${p.osm}`).toBe(false);
          seen.add(p.osm);
        }
      }
    }
    expect(total).toBeGreaterThan(300);
  });

  it("stop towns are Census places with sourced population", () => {
    for (const s of stops.filter((x) => !x.finish)) {
      expect(s.town.slug).toMatch(/-fl$/);
      if (s.town.population) expect(s.town.population.sourceId).toMatch(/^census-/);
    }
  });

  it("the draft stop list is marked as a draft", () => {
    const file = JSON.parse(readFileSync(path.join(process.cwd(), "data", "routes", ROUTE, "stops.json"), "utf8")) as { status: string };
    expect(["draft", "reviewed"]).toContain(file.status);
    expect(route.status).toBe(file.status);
  });
});

describe.runIf(hasData)("road trip progress", () => {
  const route = routeSummary(ROUTE)!;
  const driveAll = (n: number) => {
    let p: RouteProgress = emptyProgress();
    for (let i = 0; i < n; i++) p = arrive(route, p, nextStop(route, p)!.id, new Date("2026-11-28")).progress;
    return p;
  };

  it("drives stop by stop: only the next stop can be reached; visited stops stay open", () => {
    let p = emptyProgress();
    expect(nextStop(route, p)!.id).toBe(route.stops[0]!.id);
    expect(reachable(route, p, route.stops[1]!.id)).toBe(false);
    expect(arrive(route, p, route.stops[2]!.id).progress.visited).toEqual([]); // out of order is refused
    p = arrive(route, p, route.stops[0]!.id).progress;
    expect(reachable(route, p, route.stops[0]!.id)).toBe(true);
    expect(reachable(route, p, route.stops[1]!.id)).toBe(true);
    expect(reachable(route, p, route.stops[2]!.id)).toBe(false);
  });

  it("stamps: every stop, a stage when complete, a city when all its stops are done, state and chapter at the end", () => {
    const firstStage = route.stops.filter((s) => s.stage === route.stages[0]!.id).length;
    const p = driveAll(firstStage);
    expect(p.stamps.filter((s) => s.kind === "stop")).toHaveLength(firstStage);
    expect(p.stamps.some((s) => s.kind === "stage" && s.label === route.stages[0]!.name)).toBe(true);
    expect(p.stamps.some((s) => s.kind === "city" && s.label === "Miami")).toBe(true);
    const all = driveAll(route.stops.length);
    expect(nextStop(route, all)).toBeNull();
    expect(all.stamps.some((s) => s.kind === "chapter")).toBe(true);
    expect(all.stamps.some((s) => s.kind === "state" && s.label === "Florida")).toBe(true);
    expect(all.stamps.filter((s) => s.kind === "stage")).toHaveLength(route.stages.length);
    expect(new Set(all.stamps.map((s) => s.id)).size).toBe(all.stamps.length); // no duplicates
  });

  it("counters: miles, stops, stages, cities, states", () => {
    const c0 = counters(route, emptyProgress());
    expect(c0).toMatchObject({ miles: 0, stops: 0, stages: 0, cities: 0, states: 0, totalStops: route.stops.length });
    const c = counters(route, driveAll(route.stops.length));
    expect(c.stops).toBe(route.stops.length);
    expect(c.stages).toBe(route.stages.length);
    expect(c.miles).toBeGreaterThan(370);
    expect(c.states).toBe(1);
    expect(c.cities).toBeGreaterThan(20);
  });

  it("journal notes and save import/export round-trip; bad files are rejected", () => {
    const p = setNote(driveAll(2), route.stops[1]!.id, { liked: "Beach", wantToSee: "Art Deco" });
    const save = { ...emptySave(), routes: { [ROUTE]: p } };
    expect(importSave(JSON.stringify(save))).toEqual(save);
    expect(importSave("{\"hello\":1}")).toBeNull();
    expect(importSave("not json")).toBeNull();
  });
});
