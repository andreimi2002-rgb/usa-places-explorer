/** Housing system: renting (HUD rents, grown with inflation), roommates, deposits, moving between metros, temporary housing. */
import { endJob } from "./career";
import { ASSUME, MONTHS, act, begin, bill, bump, done, earn, fail, fmtMoney, log, metroOf, monthOf, px, recomputeTime, spend, type Result } from "./core";
import type { Rng } from "./rng";
import type { GameData, GameMetro, Life } from "./types";

export const BEDROOMS = [
  { bedrooms: 0 as const, key: "studio" as const, label: "Studio" },
  { bedrooms: 1 as const, key: "br1" as const, label: "1-bedroom" },
  { bedrooms: 2 as const, key: "br2" as const, label: "2-bedroom" },
  { bedrooms: 3 as const, key: "br3" as const, label: "3-bedroom" },
];
/** This year's market rent for a unit (HUD FY2026 FMR grown with inflation). */
export const rentOf = (l: Life, m: GameMetro, key: keyof GameMetro["rent"]) => Math.round(px(l, m.rent[key]));

/** Leave the current place mid-year: rent paid so far, deposit back minus wear. */
export function endHome(l: Life, rng?: Rng) {
  const h = l.home;
  if (h.kind === "parents") return;
  const months = Math.max(0, monthOf(l) - h.startMonth);
  if (months) bill(l, h.monthlyRent * months, `Rent: previous place (${months} mo)`);
  l.ytd.rentMonths += months;
  if (h.kind === "rent" && h.deposit) {
    const back = Math.round(h.deposit * (rng ? rng.range(0.75, 1) : 1));
    earn(l, back, "Security deposit returned");
    if (back < h.deposit) log(l, `Your landlord kept ${fmtMoney(h.deposit - back)} of the deposit for cleaning and wear.`);
  }
  l.home = { kind: "parents" };
}

/** Landlord screening (income 3× rent, or a year of rent saved) plus move-in money (deposit + first month). */
export function rentCheck(l: Life, monthly: number, incomeOverride?: number, extraCash = 0): { ok: boolean; reason?: string } {
  const income = incomeOverride ?? l.job?.salary ?? 0;
  if (income < monthly * 36 && l.cash - extraCash < monthly * 12) return { ok: false, reason: `Landlords want income of 3× rent (${fmtMoney(monthly * 36)}/yr) or a year of rent saved (${fmtMoney(monthly * 12)}).` };
  if (l.cash - extraCash < monthly * 2) return { ok: false, reason: `Move-in needs ${fmtMoney(monthly * 2)} (deposit + first month); you have ${fmtMoney(l.cash - extraCash)}.` };
  return { ok: true };
}
export function rentHome(data: GameData, life: Life, bedrooms: 0 | 1 | 2 | 3, roommate = false): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const b = BEDROOMS.find((x) => x.bedrooms === bedrooms)!;
  const monthly = Math.round(rentOf(l, metroOf(data, l), b.key) / (roommate ? 2 : 1));
  const c = rentCheck(l, monthly);
  if (!c.ok) return fail(l, c.reason!);
  const first = l.home.kind === "parents";
  const start = monthOf(l);
  endHome(l, rng);
  spend(l, monthly, "Security deposit");
  l.home = { kind: "rent", bedrooms, monthlyRent: monthly, deposit: monthly, startMonth: start, ...(roommate ? { roommate: true } : {}) };
  bump(l, { mood: first ? 8 : 3 });
  done(l, rng);
  return act(l, `You signed a lease on a ${b.label.toLowerCase()} apartment in ${metroOf(data, l).name}${roommate ? " with a roommate" : ""}: ${fmtMoney(monthly)}/month${roommate ? " for your half" : ""}, from ${MONTHS[start]}. Deposit paid: ${fmtMoney(monthly)}.`, "good");
}
export function moveBackHome(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  if (l.home.kind === "parents") return fail(l, "You already live with your parents.");
  if (!l.people.some((p) => (p.role === "mother" || p.role === "father") && p.alive)) return fail(l, "Your parents are no longer alive.");
  endHome(l, rng);
  bump(l, { mood: l.age > 25 ? -6 : -2 });
  done(l, rng);
  return act(l, "You moved back in with your parents to save money.");
}

export type MoveHousing = "studio" | "roommate" | "motel" | "couch";
export function moveQuote(data: GameData, l: Life, metro: string, housing: MoveHousing): { cost: number; monthly: number; ok: boolean; reason?: string; label: string } {
  const to = data.metros.find((m) => m.slug === metro)!;
  const moving = Math.round(px(l, ASSUME.movingCost));
  if (housing === "couch") return { cost: Math.round(moving / 2), monthly: 0, ok: l.cash >= moving / 2, reason: `Needs ${fmtMoney(moving / 2)}`, label: "A friend's couch (free, for a while)" };
  if (housing === "motel") {
    const monthly = Math.round(px(l, ASSUME.motelMonthly) * to.costIndex);
    const cost = moving + monthly;
    return { cost, monthly, ok: l.cash >= cost, reason: `Needs ${fmtMoney(cost)} (movers + first month)`, label: "Extended-stay motel (no credit check)" };
  }
  const monthly = housing === "roommate" ? Math.round(rentOf(l, to, "br2") / 2) : rentOf(l, to, "studio");
  const cost = moving + monthly;
  // you leave your job when you move, so landlords judge you on savings
  const c = rentCheck(l, monthly, 0, moving);
  return { cost, monthly, ok: c.ok, ...(c.ok ? {} : { reason: c.reason! }), label: housing === "roommate" ? "Half of a 2-bedroom with a roommate" : "Studio apartment" };
}
export function moveCity(data: GameData, life: Life, metro: string, housing: MoveHousing = "studio"): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const to = data.metros.find((m) => m.slug === metro);
  if (!to || to.slug === l.metro) return fail(l, "Pick a different city.");
  const q = moveQuote(data, l, metro, housing);
  if (!q.ok) return fail(l, q.reason!);
  const from = metroOf(data, l).name;
  const lostJob = l.job?.title;
  endJob(l);
  if (l.study) {
    log(l, `You withdrew from ${l.study.label}.`, "bad");
    if (l.study.target && l.education < 2) l.education = 2;
    l.study = null;
    recomputeTime(l);
  }
  const start = monthOf(l);
  endHome(l, rng);
  const moving = Math.round(px(l, ASSUME.movingCost) / (housing === "couch" ? 2 : 1));
  spend(l, moving, "Moving costs");
  if (housing === "studio" || housing === "roommate") {
    spend(l, q.monthly, "Security deposit");
    l.home = { kind: "rent", bedrooms: housing === "studio" ? 0 : 2, monthlyRent: q.monthly, deposit: q.monthly, startMonth: start, ...(housing === "roommate" ? { roommate: true } : {}) };
  } else if (housing === "motel") {
    l.home = { kind: "temp", label: "Extended-stay motel", monthlyRent: q.monthly, startMonth: start };
  } else {
    l.home = { kind: "temp", label: "A friend's couch", monthlyRent: 0, startMonth: start };
    bump(l, { mood: -5 });
  }
  l.metro = to.slug;
  bump(l, { mood: 4 });
  done(l, rng);
  return act(l, `You moved from ${from} to ${to.name}. ${lostJob ? `You left your job as ${lostJob}. ` : ""}Home: ${q.label}${q.monthly ? `, ${fmtMoney(q.monthly)}/month` : ""}.`, "good");
}
