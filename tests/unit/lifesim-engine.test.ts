import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { validateEvents } from "@/features/lifesim/content";
import { buildGameData } from "@/features/lifesim/data";
import {
  activityQuote, ageUp, applyForJob, attendGame, buyCar, buyLicense, choiceBlocked, enroll, freeTimeBlocks, goOutdoors, jobCheck, moveCity, moveQuote,
  netWorth, newLife, normalizeLife, outingNeeds, previewYear, rentHome, resolveEvent, setRepayment, sideGig, startEvent, takeHunterSafety, totalDebt,
} from "@/features/lifesim/engine";
import type { Life, Statement } from "@/features/lifesim/engine/types";

const data = buildGameData();
const start = (seed = 42, metro = "jacksonville") => newLife(data, { name: "Test Person", gender: "female", metro, seed });
const job = (metro: string, soc: string) => data.metros.find((m) => m.slug === metro)!.jobs.find((j) => j.soc === soc)!;
/** Answer any pending decision with the first available choice. */
function decide(l: Life): Life {
  if (!l.pending) return l;
  const i = l.pending.choices.findIndex((_, k) => !choiceBlocked(l, k));
  return resolveEvent(data, l, i < 0 ? 0 : i).life;
}
const year = (l: Life) => decide(ageUp(data, decide(l)).life);
/** Retry an RNG-dependent action with different RNG states until it succeeds. */
function untilOk(l: Life, f: (x: Life) => { ok: boolean; life: Life; message: string }, pred = (r: { ok: boolean; message: string; life: Life }) => r.ok) {
  for (let i = 0; i < 80; i++) {
    const r = f({ ...l, rngState: (l.rngState + i * 7919) | 0 });
    if (pred(r)) return r.life;
  }
  throw new Error("never succeeded");
}
const balances = (s: Statement) => {
  const sum = s.lines.reduce((t, x) => t + (x.kind === "income" || x.kind === "financing" ? x.amount : -x.amount), 0);
  return Math.abs(s.opening + sum - s.closing);
};

describe("life sim engine", () => {
  it("builds a game snapshot from the real data for all six metros", () => {
    expect(data.metros).toHaveLength(6);
    for (const m of data.metros) {
      expect(m.jobs.length).toBeGreaterThan(150);
      expect(m.spots.length).toBeGreaterThanOrEqual(3);
      expect(m.activities.every((a) => a.distance.roadKm >= a.distance.straightKm)).toBe(true);
    }
    expect(data.economy.years.length).toBeGreaterThan(40);
    expect(data.economy.years.find((y) => y.year === 2008)!.stocks).toBeLessThan(-0.3);
    expect(data.events.length).toBeGreaterThanOrEqual(30);
    expect(JSON.stringify(data).length).toBeLessThan(1_300_000);
  });

  it("event content is valid: schema, unique ids, follow-ups reachable", () => {
    const raw = JSON.parse(readFileSync(path.join(process.cwd(), "seed", "lifesim", "events.json"), "utf8"));
    expect(validateEvents(raw).length).toBe(data.events.length);
    expect(() => validateEvents({ ...raw, events: [...raw.events, raw.events[0]] })).toThrow(/duplicate/);
  });

  it("places are cleaned: no duplicate sites, whole sentences, current venue names", () => {
    const all = data.metros.flatMap((m) => [...m.activities, ...m.trips]);
    expect(data.metros[0]!.trips.filter((t) => t.name.startsWith("Fort Matanzas")).length).toBeLessThanOrEqual(1);
    expect(all.some((a) => /\bSt\.$|\bU\.S\.$/.test(a.summary ?? ""))).toBe(false);
    expect(all.some((a) => a.name === "EverBank Field")).toBe(false);
  });

  it("is deterministic for a seed", () => {
    let a = start(7);
    let b = start(7);
    for (let i = 0; i < 20; i++) {
      a = year(a);
      b = year(b);
    }
    expect(a).toEqual(b);
  });

  it("every yearly statement balances: opening + lines = closing (full simulated lives, with inflation)", () => {
    for (let seed = 1; seed <= 12; seed++) {
      let l = newLife(data, { name: "x y", gender: seed % 2 ? "male" : "female", metro: data.metros[seed % 6]!.slug, seed: seed * 101, difficulty: seed % 3 ? "relaxed" : "realistic" });
      for (let y = 0; y < 60 && l.alive; y++) {
        if (!l.job) {
          const j = data.metros.find((m) => m.slug === l.metro)!.jobs.find((x) => jobCheck(l, x).ok);
          if (j) l = applyForJob(data, l, j.soc).life;
        }
        if (y === 2) l = rentHome(data, l, 1).life;
        if (y === 3) l = buyCar(data, l, "civic-2016", true).life;
        if (y === 5) l = sideGig(l).life;
        l = year(l);
        const s = l.statements.at(-1)!;
        expect(balances(s), `seed ${seed} year ${s.year}`).toBeLessThanOrEqual(2);
        expect(l.cash).toBeGreaterThanOrEqual(0);
      }
      if (l.year - 2026 >= 20) expect(l.economy.price).toBeGreaterThan(1.2); // decades of real inflation
    }
  });

  it("the economy replays real years: prices and wages grow, the job market moves", () => {
    let l = start(21);
    expect(l.economy.like).toBeNull();
    const seen = new Set<number>();
    for (let i = 0; i < 15; i++) {
      l = year(l);
      seen.add(l.economy.like!);
      const real = data.economy.years.find((y) => y.year === l.economy.like)!;
      expect(l.economy.inflation).toBe(real.inflation);
    }
    expect(seen.size).toBeGreaterThan(5);
    expect(l.economy.price).toBeGreaterThan(1);
  });

  it("family: parents with real local jobs, siblings, aging and death over a long life", () => {
    let l = start(33);
    const mom = l.people.find((p) => p.role === "mother")!;
    expect(mom.birthYear).toBeLessThanOrEqual(l.birthYear - 20);
    const jobTitles = new Set(data.metros[0]!.jobs.map((j) => j.title));
    for (const p of l.people.filter((x) => x.job)) expect(jobTitles.has(p.job!.title)).toBe(true);
    for (let i = 0; i < 50 && l.alive; i++) l = year(l);
    expect(l.people.filter((p) => p.role !== "sibling").some((p) => !p.alive)).toBe(true);
  });

  it("free time depends on commitments: job and full-time school leave less", () => {
    const l = start(4);
    expect(freeTimeBlocks(l)).toBe(6);
    const withJob = { ...l, job: { soc: "41-2011", title: "Cashiers", employer: "Publix", salary: 30000, years: 0, performance: 55, startMonth: 0 } };
    expect(freeTimeBlocks(withJob)).toBe(3);
    expect(freeTimeBlocks({ ...withJob, study: { label: "x", target: 5, yearsLeft: 4, tuitionPerYear: 0, partTime: false } })).toBe(1);
  });

  it("decisions: a pending event blocks actions and age-up until chosen; follow-ups fire later", () => {
    let l = start(8);
    l.cash = 5000;
    startEvent(data, l, data.events.find((e) => e.id === "friend-loan")!);
    expect(ageUp(data, l).ok).toBe(false);
    expect(sideGig(l).ok).toBe(false);
    l = resolveEvent(data, l, 0).life; // lend $600
    expect(l.pending).toBeNull();
    expect(l.scheduled.some((s) => s.event === "friend-repays")).toBe(true);
    l = ageUp(data, l).life;
    expect(l.pending?.id).toBe("friend-repays");
  });

  it("recurring costs from choices show up in the statement (a dog)", () => {
    let l = start(10);
    startEvent(data, l, data.events.find((e) => e.id === "shelter-dog")!);
    l = resolveEvent(data, l, 0).life;
    expect(l.flags).toContain("has-dog");
    const s = previewYear(data, l);
    expect(s.lines.find((x) => x.label.startsWith("Dog"))!.amount).toBeGreaterThan(1000);
  });

  it("gates jobs by real requirements: education, credentials and Florida minimum ages", () => {
    const l = start();
    expect(jobCheck(l, job("jacksonville", "41-2011")).ok).toBe(true);
    expect(jobCheck(l, job("jacksonville", "29-1141")).reason).toMatch(/RN license/);
    expect(jobCheck(l, job("jacksonville", "33-3051")).reason).toMatch(/age 19/);
    expect(jobCheck({ ...l, age: 19 }, job("jacksonville", "33-3051")).reason).toMatch(/law enforcement certification/);
  });

  it("police academy at 18 leads to a sworn job at 19", () => {
    let l = start(9);
    l.cash = 10000;
    l = untilOk(l, (x) => enroll(x, "le-cert"));
    l = untilOk(l, (x) => ageUp(data, x), (r) => r.life.credentials.includes("le-cert"));
    expect(l.age).toBe(19);
    expect(jobCheck(l, job("jacksonville", "33-3051")).ok).toBe(true);
  });

  it("pay is prorated from the hire month", () => {
    let l = start(3);
    l = sideGig(l).life;
    l = untilOk(l, (x) => applyForJob(data, x, "41-2011"), (r) => r.message.startsWith("Hired"));
    const { startMonth, salary } = l.job!;
    expect(startMonth).toBeGreaterThan(0);
    l = ageUp(data, l).life;
    const wages = l.statements.at(-1)!.lines.find((x) => x.label.startsWith("Wages:"))!;
    expect(wages.amount).toBe(Math.round((salary * (12 - startMonth)) / 12));
  });

  it("renting needs move-in money; no negative cash from a deposit", () => {
    const l = start(5);
    l.cash = 435;
    l.job = { soc: "33-3051", title: "Police", employer: "JSO", salary: 54700, years: 0, performance: 55, startMonth: 0 };
    const r = rentHome(data, l, 1);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/Move-in needs/);
  });

  it("moving applies rental rules (you leave your job) and offers temporary housing", () => {
    const l = start(6);
    l.cash = 10807;
    l.job = { soc: "33-3051", title: "Police", employer: "JSO", salary: 59800, years: 2, performance: 60, startMonth: 0 };
    expect(moveQuote(data, l, "miami", "studio").ok).toBe(false);
    const motel = moveCity(data, l, "miami", "motel");
    expect(motel.ok).toBe(true);
    expect(motel.life.home.kind).toBe("temp");
    expect(motel.life.job).toBeNull();
  });

  it("debt totals include the car loan; statements keep the city of that year", () => {
    let l = start(11);
    l.cash = 5000;
    l.job = { soc: "41-2011", title: "Cashiers", employer: "Publix", salary: 40000, years: 0, performance: 55, startMonth: 0 };
    l = buyCar(data, l, "corolla", true).life;
    expect(totalDebt(l)).toBe(l.car!.loan);
    l = ageUp(data, l).life;
    expect(l.statements.at(-1)!.metroName).toBe("Jacksonville");
    expect(l.statements.at(-1)!.netWorth).toBeTypeOf("number");
    expect(netWorth(l)).toBe(l.cash - l.loans.student - l.loans.card + l.car!.value - l.car!.loan);
  });

  it("repayment policy: minimum keeps cash, aggressive pays it down", () => {
    const base = start(12);
    base.loans.student = 15000;
    base.cash = 20000;
    base.job = { soc: "29-2061", title: "LPN", employer: "Baptist Health", salary: 50800, years: 1, performance: 60, startMonth: 0 };
    const min = previewYear(data, setRepayment(base, "minimum").life);
    const agg = previewYear(data, setRepayment(base, "aggressive").life);
    expect(min.closing).toBeGreaterThan(agg.closing);
    expect(agg.loans.student).toBeLessThan(min.loans.student);
  });

  it("FWC licenses: freshwater, free shoreline, charter covers you, hunting needs safety + license + WMA permit", () => {
    let l = start(5, "tallahassee");
    l.cash = 5000;
    const spots = data.metros.find((m) => m.slug === "tallahassee")!.spots;
    const lake = spots.find((s) => s.name === "Lake Talquin")!;
    const bay = spots.find((s) => s.name.startsWith("St. Marks"))!;
    const forest = spots.find((s) => s.name === "Apalachicola National Forest")!;
    expect(outingNeeds(data, l, lake, "freshwater")).toMatch(/freshwater/);
    l = buyLicense(data, l, "shoreline").life;
    expect(outingNeeds(data, l, bay, "shore")).toBeNull();
    l = buyLicense(data, l, "freshwater").life;
    expect(goOutdoors(data, l, "Lake Talquin", "freshwater").ok).toBe(true);
    expect(buyLicense(data, l, "hunting").ok).toBe(false);
    l = takeHunterSafety(l).life;
    l = buyLicense(data, l, "hunting").life;
    expect(outingNeeds(data, l, forest, "hunt")).toMatch(/management area permit/);
    l = buyLicense(data, l, "wma").life;
    expect(goOutdoors(data, l, forest.name, "hunt").ok).toBe(true);
  });

  it("travel without a car costs more; games cost money", () => {
    const l = start(2, "orlando");
    l.cash = 5000;
    expect(activityQuote(l, data.metros.find((m) => m.slug === "orlando")!.trips.at(-1)!).how).toBe("a rental car");
    const r = attendGame(data, l, "Orlando Magic");
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/Kia Center/);
  });

  it("old saves (v1 and v2) are upgraded", () => {
    const v1 = { ...start(), version: undefined, debt: 7681, licenses: { fishing: 2026, hunting: null } } as unknown as Life;
    delete (v1 as Partial<Life>).loans;
    const l = normalizeLife(v1, data);
    expect(l.version).toBe(3);
    expect(l.loans.student).toBe(7681);
    expect(l.licenses.freshwater).toBe(2026);
    expect(l.economy.price).toBe(1);
    expect(ageUp(data, l).ok).toBe(true);
  });
});
