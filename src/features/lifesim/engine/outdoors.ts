/** Fishing and hunting under Florida FWC rules: licenses, exemptions, hunter safety, WMA permits, charters. */
import { ASSUME, act, begin, bill, blocked, bump, done, earn, fail, fmtMoney, insured, log, metroOf, px, spend, type Result } from "./core";
import { travel, type Trip } from "./leisure";
import type { GameData, GameLicense, GameSpot, Life } from "./types";

export type Outing = "freshwater" | "shore" | "charter" | "hunt";
/** Florida residents under 16 or 65+ don't need fishing or hunting licenses. */
export const licenseExempt = (l: Life) => l.age < 16 || l.age >= 65;
export const hasLicense = (l: Life, g: keyof Life["licenses"]) => licenseExempt(l) || l.licenses[g] === l.year;
export const licensePrice = (l: Life, x: GameLicense) => px(l, x.cost);
export function spotSpecies(data: GameData, spot: GameSpot, outing: Outing) {
  const regionOk = (rs: string[]) => rs.includes("all") || rs.includes(spot.region) || (spot.region === "keys" && rs.includes("south"));
  const habitat = outing === "freshwater" ? "freshwater" : outing === "shore" ? "inshore" : outing === "charter" ? "offshore" : "hunting";
  return data.species.filter((s) => s.mode === (outing === "hunt" ? "hunt" : "fish") && s.habitats.includes(habitat) && regionOk(s.regions) && !/alligator/i.test(s.common));
}
export function outingsAt(spot: GameSpot): Outing[] {
  const o: Outing[] = [];
  if (spot.habitats.includes("freshwater")) o.push("freshwater");
  if (spot.habitats.includes("inshore")) o.push("shore");
  if (spot.habitats.includes("offshore")) o.push("charter");
  if (spot.habitats.includes("hunting")) o.push("hunt");
  return o;
}
/** What the player still needs before this outing (licenses/permits), or null. */
export function outingNeeds(data: GameData, l: Life, spot: GameSpot, outing: Outing): string | null {
  if (outing === "freshwater" && !hasLicense(l, "freshwater")) return "Needs a freshwater fishing license";
  if (outing === "shore" && !hasLicense(l, "saltwater") && !hasLicense(l, "shoreline")) return "Needs a saltwater or free shoreline license";
  if (outing === "hunt") {
    if (l.birthYear > data.hunterSafetyBornAfter && !l.hunterSafety) return "Needs the hunter safety course";
    if (!hasLicense(l, "hunting")) return "Needs a hunting license";
    if (spot.publicHuntingLand && !hasLicense(l, "wma")) return "Needs a management area permit (public land)";
  }
  return null;
}
export function outingQuote(l: Life, spot: GameSpot, outing: Outing): Trip {
  const d = spot.distance ?? { roadKm: 30, driveMin: 30, straightKm: 23 };
  const t = travel(l, d.roadKm, d.driveMin);
  const entry = Math.round(px(l, outing === "charter" ? ASSUME.charterShare : outing === "hunt" ? ASSUME.huntingTripCost : ASSUME.baitAndTackle));
  return { ...t, lodging: 0, entry, total: entry + t.travel };
}
export function buyLicense(data: GameData, life: Life, id: GameLicense["id"]): Result {
  const { l, rng, err } = begin(life, false);
  if (err) return fail(l, err);
  const lic = data.licenses.find((x) => x.id === id);
  if (!lic) return fail(l, "Unknown license.");
  if (lic.grants.every((g) => l.licenses[g] === l.year)) return fail(l, "You already have this for this year.");
  if (lic.grants.includes("hunting") && l.birthYear > data.hunterSafetyBornAfter && !l.hunterSafety) return fail(l, `Florida requires a hunter safety course for anyone born after ${data.hunterSafetyBornAfter}.`);
  const cost = licensePrice(l, lic);
  const why = blocked(l, cost, false);
  if (why) return fail(l, why);
  if (cost) spend(l, cost, "Fishing & hunting licenses");
  for (const g of lic.grants) l.licenses[g] = l.year;
  done(l, rng, false);
  return act(l, `You got a Florida ${lic.label.toLowerCase()} for ${l.year} (${cost ? fmtMoney(cost) : "free"}).`, "good");
}
export function takeHunterSafety(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  if (l.hunterSafety) return fail(l, "You are already certified.");
  const cost = px(l, ASSUME.hunterSafetyCourse);
  const why = blocked(l, cost);
  if (why) return fail(l, why);
  spend(l, cost, "Courses");
  l.hunterSafety = true;
  bump(l, { smarts: 1 });
  done(l, rng);
  return act(l, "You passed the Florida hunter safety course (online course + field day).", "good");
}
export function goOutdoors(data: GameData, life: Life, spotName: string, outing: Outing): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const spot = metroOf(data, l).spots.find((s) => s.name === spotName);
  if (!spot) return fail(l, "Unknown spot.");
  if (!outingsAt(spot).includes(outing)) return fail(l, "You can't do that here.");
  const need = outingNeeds(data, l, spot, outing);
  if (need) return fail(l, `${need}.`);
  const q = outingQuote(l, spot, outing);
  const why = blocked(l, q.total);
  if (why) return fail(l, why);
  spend(l, q.total, outing === "hunt" ? "Hunting trips" : "Fishing trips");
  done(l, rng);
  const experience = Object.values(l.lifeList).reduce((s, n) => s + n, 0);
  const pool = spotSpecies(data, spot, outing);
  const tries = outing === "hunt" ? 1 : 3;
  const caught: string[] = [];
  for (let i = 0; i < tries; i++) {
    const s = rng.weighted(pool, (x) => x.rarity);
    if (!s) break;
    const p = outing === "hunt"
      ? 0.15 + Math.min(0.25, experience * 0.03) + s.rarity * 0.5 + (l.stats.vitality - 50) / 300
      : (outing === "charter" ? 0.45 : 0.25) + Math.min(0.3, experience * 0.015) + s.rarity * 0.3;
    if (rng.chance(p)) caught.push(s.common);
  }
  const newOnes = [...new Set(caught.filter((c) => !l.lifeList[c]))];
  for (const c of caught) l.lifeList[c] = (l.lifeList[c] ?? 0) + 1;
  bump(l, { mood: caught.length ? 6 + caught.length : 2, vitality: outing === "hunt" ? 2 : 1 });
  const where = `${spot.name}${spot.distance ? ` (${spot.distance.roadKm} km by ${q.how})` : ""}`;
  if (outing === "hunt" && rng.chance(0.015)) {
    const er = px(l, insured(l) ? ASSUME.erBillInsured : ASSUME.erBillUninsured);
    bill(l, er, "Medical");
    l.conditions.push("Back injury");
    bump(l, { vitality: -15, mood: -8 });
    log(l, `You fell from a tree stand. ER visit: ${fmtMoney(er)}.`, "bad");
  } else if (rng.chance(0.03)) {
    l.conditions.push("Bad sunburn");
    bump(l, { vitality: -3 });
  }
  const how = { freshwater: "You fished", shore: "You fished from shore at", charter: "You went offshore on a charter from", hunt: "You hunted" }[outing];
  if (!caught.length) return act(l, outing === "hunt" ? `You hunted ${where} from dawn. You saw sign, but no shot.` : `${how} ${where}. Nothing bit.`);
  const list = [...new Set(caught)].map((c) => `${c}${caught.filter((x) => x === c).length > 1 ? ` ×${caught.filter((x) => x === c).length}` : ""}`).join(", ");
  if (outing === "hunt" && caught.some((c) => /deer|hog/i.test(c))) earn(l, Math.round(px(l, 250)), "Game meat in the freezer (grocery savings)");
  return act(l, `${how} ${where} and ${outing === "hunt" ? "harvested" : "caught"}: ${list}.${newOnes.length ? ` New on your life list: ${newOnes.join(", ")}!` : ""}`, "good");
}
