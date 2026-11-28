/**
 * America 360: Life — the year loop. Creates lives, upgrades old saves and runs "age up", which ties the systems
 * together: close the books, school, the new year's economy, work, health, family, random and chosen events,
 * hurricanes, mortality, and the free time you will have next year.
 *
 * Real data: wages (BLS OEWS), entry education (BLS EP), rents (HUD FMR FY2026), taxes (IRS TY2026), mortality
 * (SSA period life table), hurricane odds (NOAA HURDAT2), economy history (FRED, Damodaran), places and species
 * (Wikidata), licenses (FWC). Everything else is a labeled game assumption (`ASSUME`).
 */
import { jobYear } from "./career";
import { ACUTE, ASSUME, START_YEAR, begin, bill, bump, done, earn, fail, fmtMoney, freeTimeBlocks, insured, log, metroOf, px, type Result } from "./core";
import { advanceEconomy, initialEconomy } from "./economy";
import { heavyStudy, studyYear } from "./education";
import { pickYearEvent } from "./events";
import { settleYear } from "./finance";
import { makeFamily, peopleYear } from "./people";
import { Rng } from "./rng";
import type { Difficulty, GameData, GameMetro, Life, Stats } from "./types";

export function newLife(data: GameData, opts: { name: string; gender: "male" | "female"; metro: string; seed: number; difficulty?: Difficulty }): Life {
  const difficulty = opts.difficulty ?? "relaxed";
  const rng = new Rng(opts.seed);
  const stats: Stats = { vitality: rng.int(55, 90), mood: rng.int(45, 80), smarts: rng.int(30, 90), drive: rng.int(30, 85), charisma: rng.int(30, 85) };
  const metro = data.metros.find((m) => m.slug === opts.metro) ?? data.metros[0]!;
  const cash = difficulty === "relaxed" ? rng.int(2000, 4500) : rng.int(400, 2500);
  const l: Life = {
    version: 3, economy: initialEconomy(data), people: [], flags: [], scheduled: [], pending: null, eventYears: {}, recurring: [], month: 0, actionsTotal: 6,
    seed: opts.seed, rngState: 0, name: opts.name.trim() || "Alex Rivera", gender: opts.gender,
    birthYear: START_YEAR - 18, year: START_YEAR, age: 18, metro: metro.slug, alive: true,
    stats, education: 1, credentials: [], study: null, job: null, workYears: 0, cash, loans: { student: 0, card: 0 }, repayment: "balanced",
    home: { kind: "parents" }, actionsLeft: 6, ledger: [], ytd: { wages: 0, rentMonths: 0, carMonths: 0 }, openingCash: cash, statements: [],
    log: [], visited: [], licenses: {}, hunterSafety: false, lifeList: {}, conditions: [], record: { arrests: 0, tickets: 0 },
    retirementIncome: 0, brightFutures: stats.smarts >= ASSUME.brightFuturesSmarts, lifestyle: "normal", difficulty, car: null, gamesSeen: [],
  };
  makeFamily(data, l, metro, rng);
  l.actionsTotal = l.actionsLeft = freeTimeBlocks(l);
  l.rngState = rng.state;
  const parents = l.people.filter((p) => p.role !== "sibling").map((p) => `${p.name.split(" ")[0]} (${p.job ? p.job.title.toLowerCase() : "not working"})`);
  const sibs = l.people.filter((p) => p.role === "sibling").length;
  log(l, `You turn 18 in ${metro.name}, Florida. High school is behind you; you still live with your parents, ${parents.join(" and ")}${sibs ? `, and ${sibs === 1 ? "a sibling" : `${sibs} siblings`}` : ""}.`, "neutral");
  if (l.brightFutures) log(l, "Your grades and test scores qualify you for the Florida Bright Futures scholarship (tuition at Florida public colleges).", "good");
  return l;
}

/** Upgrade saves from older versions of the game (v1 → v2 → v3). */
export function normalizeLife(raw: Life, data: GameData): Life {
  let x = raw as Life & { version?: number; debt?: number; lastYear?: unknown; spentThisYear?: number };
  if (!x.version || x.version < 2) {
    const oldLic = (x.licenses ?? {}) as { fishing?: number | null; hunting?: number | null };
    const lic: Life["licenses"] = {};
    if (oldLic.fishing) Object.assign(lic, { freshwater: oldLic.fishing, saltwater: oldLic.fishing });
    if (oldLic.hunting) Object.assign(lic, { hunting: oldLic.hunting, wma: oldLic.hunting });
    const home = x.home as { kind: string; monthlyRent?: number };
    x = {
      ...x, credentials: x.credentials ?? [], loans: { student: x.debt ?? 0, card: 0 }, repayment: "balanced", ledger: [],
      ytd: { wages: 0, rentMonths: 0, carMonths: 0 }, openingCash: x.cash, statements: [], licenses: lic,
      lifestyle: x.lifestyle ?? "normal", difficulty: x.difficulty ?? "relaxed", gamesSeen: x.gamesSeen ?? [],
      job: x.job ? { ...x.job, employer: x.job.employer ?? "a local employer", startMonth: 0 } : null,
      car: x.car ? { ...x.car, startMonth: 0 } : null,
      home: home.kind === "rent" ? ({ ...(x.home as object), deposit: home.monthlyRent ?? 0, startMonth: 0 } as Life["home"]) : { kind: "parents" },
    };
    delete x.debt;
    delete x.lastYear;
    delete x.spentThisYear;
  }
  if (x.version !== 3) {
    const left = x.actionsLeft ?? 4;
    x = {
      ...x, version: 3, economy: initialEconomy(data), people: [], flags: [], scheduled: [], pending: null, eventYears: {}, recurring: [],
      month: Math.min(11.99, 3 * (4 - left)), actionsTotal: 4, actionsLeft: left,
      statements: (x.statements ?? []).map((s) => ({ ...s, netWorth: s.netWorth ?? s.closing - s.loans.student - s.loans.card, economy: s.economy ?? { inflation: 0.03, unemployment: 0.04, like: null } })),
    };
  }
  return x as Life;
}

// ------------------------------------------------------------------ the year passes
const STORM_NAMES = ["Arthur", "Bertha", "Cristobal", "Dolly", "Edouard", "Fay", "Gonzalo", "Hanna", "Isaias", "Josephine", "Kyle", "Marco", "Nana", "Omar", "Paulette", "Rene", "Sally", "Teddy", "Vicky", "Wilfred"];

function causeOfDeath(rng: Rng, l: Life): string {
  const a = l.age;
  const pills = l.flags.includes("using-pills");
  const table: [string, number][] =
    a < 25 ? [["a car crash", 4], ["an accidental drug overdose", pills ? 9 : 3], ["drowning", 1], ["suicide", 2], ["a shooting", 2], ["cancer", 1]]
    : a < 45 ? [["an accidental drug overdose", pills ? 10 : 4], ["a car crash", 3], ["heart disease", 2], ["cancer", 2], ["suicide", 2], ["liver disease", 1]]
    : a < 65 ? [["cancer", 5], ["heart disease", 4], ["an accident", 2], ["a stroke", 1], ["liver disease", 1], ["diabetes complications", 1]]
    : [["heart disease", 5], ["cancer", 4], ["a stroke", 2], ["COPD", 1], ["Alzheimer's disease", 2], ["diabetes complications", 1], ["a fall", 1]];
  return rng.weighted(table, (t) => t[1])![0];
}

export function ageUp(data: GameData, life: Life): Result {
  const { l, rng, err } = begin(life, false);
  if (err) return fail(l, err);
  const m = metroOf(data, l);

  // --- close the year
  l.statements.push(settleYear(data, l));
  if (l.statements.length > 120) l.statements.shift();
  const hadJob = !!l.job;
  studyYear(l, rng);

  // --- the calendar turns; the new year's economy
  l.year++;
  l.age++;
  l.ledger = [];
  l.ytd = { wages: 0, rentMonths: 0, carMonths: 0 };
  l.openingCash = l.cash;
  l.month = 0;
  if (l.job) l.job.startMonth = 0;
  if (l.home.kind !== "parents") l.home.startMonth = 0;
  if (l.car) l.car.startMonth = 0;
  advanceEconomy(data, l, rng);

  // --- work (the year-end review lands in the new year)
  if (hadJob) jobYear(l, m, rng, heavyStudy(l));

  // --- body and mind
  for (const r of l.recurring) if (r.stats) bump(l, r.stats);
  const aging = l.age > 75 ? -2.5 : l.age > 60 ? -1.5 : l.age > 45 ? -0.8 : l.age > 30 ? -0.3 : 0;
  bump(l, { vitality: aging + rng.int(-2, 2) - 0.5 * l.conditions.filter((c) => !ACUTE.has(c)).length - (l.flags.includes("using-pills") ? 4 : 0) });
  l.conditions = l.conditions.filter((c) => !ACUTE.has(c) || rng.chance(0.3));
  const debt = (l.loans.student + l.loans.card) / l.economy.price;
  const moodTarget = 55 + (l.job ? 4 : l.age < 65 && !l.study ? -6 : 0) - (debt > 25000 ? 6 : debt > 5000 ? 3 : 0) - (l.home.kind === "parents" && l.age > 25 ? 5 : 0) - (l.home.kind === "temp" ? 6 : 0);
  bump(l, { mood: Math.round((moodTarget - l.stats.mood) * 0.25) + rng.int(-3, 3) + ASSUME.lifestyleMood[l.lifestyle] });
  if (l.age > 60) bump(l, { smarts: rng.int(-2, 0) });
  const addCondition = (c: string, p: number) => {
    if (!l.conditions.includes(c) && rng.chance(p)) {
      l.conditions.push(c);
      log(l, `Your doctor diagnosed you with ${c.toLowerCase()}.`, "bad");
    }
  };
  if (l.age >= 35) addCondition("High blood pressure", 0.02 + (100 - l.stats.vitality) / 2500);
  if (l.age >= 40) addCondition("Type 2 diabetes", l.stats.vitality < 45 ? 0.025 : 0.008);
  if (l.age >= 50) addCondition("Heart disease", 0.004 + (100 - l.stats.vitality) / 6000);

  // --- family, home, the world
  peopleYear(data, l, rng);
  const parentsAlive = l.people.some((p) => p.role !== "sibling" && p.alive);
  if (l.home.kind === "parents" && !parentsAlive && l.people.length) {
    l.home = { kind: "temp", label: "Your late parents' house (until it is sold)", monthlyRent: 0, startMonth: 0 };
  }
  if (l.home.kind === "temp" && l.home.monthlyRent === 0 && rng.chance(0.5)) {
    l.home = parentsAlive ? { kind: "parents" } : { kind: "temp", label: "Extended-stay motel", monthlyRent: Math.round(px(l, ASSUME.motelMonthly) * m.costIndex), startMonth: 0 };
    log(l, parentsAlive ? "You had to leave where you were staying and moved back in with your parents." : "You had to leave where you were staying. You checked into an extended-stay motel.", "bad");
  }
  yearEvents(l, m, rng);
  if (rng.chance(m.hurricaneAnnualProbability)) hurricane(l, m, rng);

  // --- mortality: SSA q(age) adjusted by health (adjustment is a game assumption)
  const q = (l.gender === "male" ? data.lifeTable.male : data.lifeTable.female)[Math.min(l.age, 119)] ?? 1;
  const health = (0.6 + (100 - l.stats.vitality) / 100) * Math.pow(1.12, l.conditions.filter((c) => !ACUTE.has(c)).length) * (l.flags.includes("using-pills") ? 2.5 : 1);
  if (rng.chance(Math.min(1, q * health))) {
    l.alive = false;
    l.causeOfDeath = causeOfDeath(rng, l);
    log(l, `${l.name} died at age ${l.age} of ${l.causeOfDeath}.`, "bad");
  } else {
    pickYearEvent(data, l, rng);
  }
  l.actionsTotal = l.actionsLeft = freeTimeBlocks(l);
  done(l, rng, false);
  return { life: l, ok: true, message: l.alive ? `${l.year}: you are ${l.age}.` : `Died at ${l.age}` };
}

function yearEvents(l: Life, m: GameMetro, rng: Rng) {
  const p = (n: number) => Math.round(px(l, n));
  const events: { p: number; run: () => void; when?: boolean }[] = [
    { p: 0.12, run: () => { l.conditions.push("Flu"); bump(l, { vitality: -4, mood: -2 }); log(l, "You came down with the flu and missed a week.", "bad"); } },
    { p: l.car?.used ? 0.14 : 0.04, when: !!l.car, run: () => { const c = p(rng.int(400, 1800)); bill(l, c, "Car repairs"); log(l, `Your ${l.car!.name.replace(/ \(.*\)$/, "")} broke down in the Florida heat. Repair bill: ${fmtMoney(c)}.`, "bad"); } },
    { p: 0.035, when: !!l.car, run: () => { if (l.car) l.car.value = Math.round(l.car.value * 0.8); const c = p(1000 + (insured(l) ? ASSUME.erBillInsured : ASSUME.erBillUninsured)); bill(l, c, "Car crash: deductible and medical bills"); bump(l, { vitality: -rng.int(8, 20), mood: -6 }); l.conditions.push(rng.pick(["Broken wrist", "Back injury"])); log(l, `You were in a car crash. Insurance deductible plus medical bills: ${fmtMoney(c)}.`, "bad"); } },
    { p: 0.04, run: () => { const c = p(450); bill(l, c, "Gifts & celebrations"); bump(l, { mood: 5, charisma: 1 }); log(l, `You went to a friend's wedding (gift, outfit and travel: ${fmtMoney(c)}).`, "good"); } },
    { p: 0.04, run: () => { log(l, "An alligator wandered into your neighborhood retention pond. FWC sent a trapper."); } },
    { p: 0.05, run: () => { const w = rng.int(20, 500); earn(l, w, "Lottery winnings"); bump(l, { mood: 3 }); log(l, `You won ${fmtMoney(w)} on a Florida Lottery scratch-off.`, "good"); } },
    { p: 0.08, when: m.slug === "tampa" || m.slug === "destin", run: () => { bump(l, { mood: -2 }); log(l, "Red tide closed the beaches for weeks; the air made everyone cough."); } },
    { p: 0.1, when: m.slug === "miami", run: () => { const c = l.car && rng.chance(0.5) ? p(rng.int(300, 1500)) : 0; if (c) bill(l, c, "Flood damage"); log(l, `King tide flooding hit your street${c ? `; salt water damaged your car (${fmtMoney(c)})` : ""}.`, c ? "bad" : "neutral"); } },
  ];
  let n = 0;
  for (const e of events) {
    if (n >= 2) break;
    if (e.when === false) continue;
    if (rng.chance(e.p)) {
      e.run();
      n++;
    }
  }
}

function hurricane(l: Life, m: GameMetro, rng: Rng) {
  const name = rng.pick(STORM_NAMES);
  const ready = l.flags.includes("storm-ready");
  const k = (ready ? 0.6 : 1) * l.economy.price;
  const note = ready ? " Your shutters and generator helped." : "";
  const r = rng.next();
  if (r < 0.7) {
    const c = Math.round(rng.int(300, 900) * k);
    bill(l, c, "Hurricane costs");
    bump(l, { mood: -4 });
    log(l, `Hurricane ${name} brushed ${m.name}. Days without power, spoiled food, generator gas: ${fmtMoney(c)}.${note}`, "bad");
  } else if (r < 0.95) {
    const c = Math.round(rng.int(1500, 4000) * k);
    bill(l, c, "Hurricane costs");
    bump(l, { mood: -8, vitality: -2 });
    log(l, `Hurricane ${name} made landfall near ${m.name}. You evacuated; storm damage and hotels cost ${fmtMoney(c)}.${note}`, "bad");
  } else {
    const c = Math.round(rng.int(6000, 15000) * k);
    bill(l, c, "Hurricane damage");
    bump(l, { mood: -15, vitality: -5 });
    if (l.job && rng.chance(0.25)) {
      log(l, `Your workplace was destroyed and you lost your job as ${l.job.title}.`, "bad");
      l.job = null;
    }
    log(l, `Major Hurricane ${name} hit ${m.name} directly. Your home was badly damaged; you lost ${fmtMoney(c)} in belongings and repairs.${note}`, "bad");
  }
}
