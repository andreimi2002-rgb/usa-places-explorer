/** Leisure system: getting places (car, bus, Uber, rental car), real places and trips, local team games. */
import { ASSUME, act, begin, blocked, bump, done, fail, fmtMoney, metroOf, px, spend, type Result } from "./core";
import type { Rng } from "./rng";
import type { GameActivity, GameData, GameTeam, Life } from "./types";

export type Trip = { total: number; entry: number; travel: number; lodging: number; how: string; minutes: number };
/** Cost and mode of getting to a place `roadKm` away, given whether you own a car (estimates, in this year's prices). */
export function travel(l: Life, roadKm: number, driveMin: number): Omit<Trip, "entry" | "total"> {
  const overnight = roadKm > 250;
  const lodging = overnight ? Math.round(px(l, ASSUME.lodgingPerNight)) : 0;
  if (l.car) return { travel: Math.round(px(l, roadKm * 2 * ASSUME.gasPerKm)), lodging, how: "your car", minutes: driveMin };
  if (roadKm <= 15) return { travel: Math.round(px(l, ASSUME.busTrip)), lodging: 0, how: "the bus", minutes: Math.round(driveMin * 2.5) };
  if (roadKm <= 60) return { travel: Math.round(px(l, roadKm * 2 * ASSUME.rideSharePerKm)), lodging: 0, how: "Uber/Lyft", minutes: driveMin };
  const days = overnight ? 2 : 1;
  return { travel: Math.round(px(l, ASSUME.rentalCarPerDay * days + roadKm * 2 * ASSUME.gasPerKm)), lodging, how: "a rental car", minutes: driveMin };
}
export function tier(roadKm: number): "in town" | "nearby" | "day trip" | "overnight" {
  return roadKm <= 20 ? "in town" : roadKm <= 60 ? "nearby" : roadKm <= 250 ? "day trip" : "overnight";
}
export function activityQuote(l: Life, a: GameActivity): Trip {
  const entry = Math.round(px(l, a.kind === "trip" ? ASSUME.nationalParkEntry : ASSUME.activityCost[a.costBand]));
  const t = travel(l, a.distance.roadKm, a.distance.driveMin);
  return { ...t, entry, total: entry + t.travel + t.lodging };
}
export function doActivity(data: GameData, life: Life, slug: string): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const m = metroOf(data, l);
  const a = m.activities.find((x) => x.slug === slug) ?? m.trips.find((x) => x.slug === slug);
  if (!a) return fail(l, "Not available here.");
  const q = activityQuote(l, a);
  const why = blocked(l, q.total);
  if (why) return fail(l, why);
  spend(l, q.total, a.kind === "trip" ? "Trips" : "Outings");
  const firstTime = !l.visited.includes(a.slug);
  if (firstTime) l.visited.push(a.slug);
  bump(l, { mood: Math.round(a.effects.mood * (firstTime ? 1 : 0.5)) + rng.int(-1, 2), vitality: a.effects.vitality });
  done(l, rng);
  const verb = a.kind === "trip" ? `You took a trip to ${a.name}` : `You spent a day at ${a.name}`;
  return act(l, `${verb} (${a.distance.roadKm} km by ${q.how}${q.lodging ? ", one night in a hotel" : ""}) — ${fmtMoney(q.total)}.${firstTime ? " First visit!" : ""}`, "good");
}

export function gameQuote(l: Life, t: GameTeam): Trip {
  const roadKm = Math.round((t.distanceKm ?? 12) * 1.3);
  const tr = travel(l, roadKm, Math.round((roadKm / (roadKm < 25 ? 40 : 75)) * 60));
  const entry = Math.round(px(l, t.ticket + ASSUME.gameExtras));
  return { ...tr, lodging: 0, entry, total: entry + tr.travel };
}
function score(rng: Rng, sport: GameTeam["sport"]): [number, number] {
  const f = {
    football: () => rng.pick([0, 3, 6, 7, 10, 13, 14, 17, 20, 21, 23, 24, 27, 28, 30, 31, 34, 35, 38]),
    basketball: () => rng.int(92, 128),
    baseball: () => rng.int(0, 9),
    hockey: () => rng.int(0, 6),
    soccer: () => rng.int(0, 4),
  }[sport];
  let a = f();
  let b = f();
  if (a === b && sport !== "soccer") a++;
  if (a < b) [a, b] = [b, a];
  return [a, b];
}
export function attendGame(data: GameData, life: Life, team: string): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const t = metroOf(data, l).teams.find((x) => x.name === team);
  if (!t) return fail(l, "No such team here.");
  const q = gameQuote(l, t);
  const why = blocked(l, q.total);
  if (why) return fail(l, why);
  spend(l, q.total, "Games & tickets");
  const [hi, lo] = score(rng, t.sport);
  const won = rng.chance(0.5);
  const first = !l.gamesSeen.includes(t.name);
  if (first) l.gamesSeen.push(t.name);
  bump(l, { mood: won ? rng.int(6, 10) : rng.int(1, 4), charisma: 1 });
  done(l, rng);
  const result = hi === lo ? `It ended in a ${hi}–${lo} draw.` : won ? `They won ${hi}–${lo}!` : `They lost ${hi}–${lo}.`;
  return act(l, `You went to a ${t.name} game${t.venue ? ` at ${t.venue}` : ""} (${fmtMoney(q.total)}). ${result}${first ? " Your first one!" : ""}`, won ? "good" : "neutral");
}
