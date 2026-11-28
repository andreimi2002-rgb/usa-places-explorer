/**
 * Road Trip America — progress, passport stamps and journal (pure functions; the browser stores the result).
 * Rules: you drive stop by stop (only the next stop can be reached); visited stops stay open to revisit.
 * Stamps: every stop; a stage when all its stops are visited; a city when all stops in that town are visited;
 * the state when every stop in it is visited; the chapter at the finish with every stop visited.
 */
import { z } from "zod";
import type { RouteSummary } from "./types";

export const SAVE_KEY = "rta-save-v1";
export type StampKind = "stop" | "stage" | "city" | "state" | "chapter";
export type Stamp = { id: string; kind: StampKind; label: string; earnedAt: string; atStop: string };
export type Note = { liked: string; wantToSee: string };
export type RouteProgress = { visited: string[]; notes: Record<string, Note>; stamps: Stamp[] };
export type SaveData = { version: 1; app: "road-trip-america"; routes: Record<string, RouteProgress> };

const noteSchema = z.object({ liked: z.string().max(5000), wantToSee: z.string().max(5000) });
const stampSchema = z.object({ id: z.string(), kind: z.enum(["stop", "stage", "city", "state", "chapter"]), label: z.string(), earnedAt: z.string(), atStop: z.string() });
export const saveSchema = z.object({
  version: z.literal(1),
  app: z.literal("road-trip-america"),
  routes: z.record(z.string(), z.object({ visited: z.array(z.string()), notes: z.record(z.string(), noteSchema), stamps: z.array(stampSchema) })),
});

export const emptySave = (): SaveData => ({ version: 1, app: "road-trip-america", routes: {} });
export const emptyProgress = (): RouteProgress => ({ visited: [], notes: {}, stamps: [] });
export const progressOf = (save: SaveData, routeId: string): RouteProgress => save.routes[routeId] ?? emptyProgress();

/** The next stop to drive to (the first not yet visited, in route order), or null at the end. */
export function nextStop(route: RouteSummary, p: RouteProgress) {
  return route.stops.find((s) => !p.visited.includes(s.id)) ?? null;
}
/** Can this stop be shown? Visited stops, and the next one. */
export function reachable(route: RouteSummary, p: RouteProgress, stopId: string) {
  return p.visited.includes(stopId) || nextStop(route, p)?.id === stopId;
}

/** Arrive at a stop: mark it visited and award any new stamps. Arriving out of order is refused. */
export function arrive(route: RouteSummary, p: RouteProgress, stopId: string, now = new Date()): { progress: RouteProgress; newStamps: Stamp[] } {
  if (p.visited.includes(stopId)) return { progress: p, newStamps: [] };
  if (nextStop(route, p)?.id !== stopId) return { progress: p, newStamps: [] };
  const visited = [...p.visited, stopId];
  const has = new Set(visited);
  const earned = new Set(p.stamps.map((s) => s.id));
  const date = now.toISOString().slice(0, 10);
  const add: Stamp[] = [];
  const give = (id: string, kind: StampKind, label: string) => {
    if (!earned.has(id)) {
      earned.add(id);
      add.push({ id, kind, label, earnedAt: date, atStop: stopId });
    }
  };
  const stop = route.stops.find((s) => s.id === stopId)!;
  give(`stop:${route.id}:${stop.id}`, "stop", stop.title);
  const stage = route.stages.find((s) => s.id === stop.stage);
  if (stage && route.stops.filter((s) => s.stage === stage.id).every((s) => has.has(s.id))) give(`stage:${route.id}:${stage.id}`, "stage", stage.name);
  if (!stop.finish && route.stops.filter((s) => !s.finish && s.town.name === stop.town.name).every((s) => has.has(s.id))) give(`city:${route.state}:${stop.town.slug}`, "city", stop.town.name);
  if (route.stops.every((s) => has.has(s.id))) {
    give(`state:${route.id}:${route.state}`, "state", route.stateName);
    give(`chapter:${route.id}`, "chapter", `${route.title}: ${route.subtitle}`);
  }
  return { progress: { ...p, visited, stamps: [...p.stamps, ...add] }, newStamps: add };
}

export function counters(route: RouteSummary, p: RouteProgress) {
  const visited = route.stops.filter((s) => p.visited.includes(s.id));
  const stagesDone = route.stages.filter((st) => route.stops.filter((s) => s.stage === st.id).every((s) => p.visited.includes(s.id))).length;
  return {
    miles: visited.length ? Math.max(...visited.map((s) => s.mile)) : 0,
    totalMiles: route.lengthMiles,
    stops: visited.length,
    totalStops: route.stops.length,
    stages: stagesDone,
    totalStages: route.stages.length,
    cities: new Set(visited.filter((s) => !s.finish).map((s) => s.town.name)).size,
    states: visited.length ? 1 : 0,
    travelCenters: visited.reduce((t, s) => t + (s.travelCenters ?? 0), 0),
  };
}

export function setNote(p: RouteProgress, stopId: string, note: Partial<Note>): RouteProgress {
  const cur = p.notes[stopId] ?? { liked: "", wantToSee: "" };
  return { ...p, notes: { ...p.notes, [stopId]: { ...cur, ...note } } };
}

// ------------------------------------------------------------------ browser storage
export function readSave(): SaveData {
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return emptySave();
    const parsed = saveSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : emptySave();
  } catch {
    return emptySave();
  }
}
export function writeSave(s: SaveData) {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable (private mode): progress lasts for this visit only */
  }
}
export function importSave(text: string): SaveData | null {
  try {
    const parsed = saveSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
