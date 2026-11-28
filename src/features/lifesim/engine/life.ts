/**
 * America 360: Life — the game engine. Pure functions over a serializable `Life`.
 * Real data: wages (BLS OEWS), entry education (BLS EP), rents (HUD FMR FY2026), taxes (IRS TY2026),
 * mortality (SSA period life table), hurricane odds (NOAA HURDAT2), places/species (Wikidata), licenses (FWC).
 * Everything else (event odds, costs not covered by a source, stat effects) is a GAME ASSUMPTION;
 * those constants are grouped in `ASSUME` so they are easy to audit and replace with sourced values.
 *
 * Money model: every cash movement is a ledger line (income, tax, expense, financing). At age-up the year is
 * settled into a Statement: opening cash + lines = closing cash. Jobs, rent and cars count from the month they start.
 */
import { CREDENTIAL_LABELS, JOB_REQUIREMENTS, TRAININGS, type Training } from "./careers";
import { Rng } from "./rng";
import { takeHomePay } from "./tax";
import type {
  Difficulty, EducationLevel, GameActivity, GameData, GameJob, GameLicense, GameMetro, GameSpot, GameTeam, LedgerLine, Life, Lifestyle,
  LineKind, LogEntry, Repayment, Statement, Stats,
} from "./types";
import { EDUCATION_LABELS } from "./types";

export const START_YEAR = 2026;
export const ACTIONS_PER_YEAR = 4;
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Game assumptions (not sourced). Dollar amounts are 2026 estimates. */
export const ASSUME = {
  needsRenting: 10500, // food, phone, clothes, out-of-pocket health for a single adult renting, per year
  needsWithParents: 1500, // parents cover food and housing; you pay phone, clothes, personal costs
  noCarTransport: 1800, // bus passes and occasional rides, per year (renting)
  noCarTransportWithParents: 600, // parents drive you most places
  relaxedCostFactor: 0.85,
  /** Share of what is left after taxes, rent, needs, transport, car, tuition and minimum debt payments that gets spent. */
  lifestyleShare: { frugal: 0.5, normal: 0.82, lavish: 1.05 } as const,
  lifestyleMood: { frugal: -3, normal: 0, lavish: 3 } as const,
  employerHealthSaving: 2000,
  /** Federal Direct undergraduate loan rate for 2025–26 (6.39%) — real; card APRs are typical ranges (estimates). */
  studentLoanRate: 0.0639,
  cardRate: { relaxed: 0.12, realistic: 0.22 } as const,
  carLoanRate: { relaxed: 0.05, realistic: 0.075 } as const,
  emergencyFundMonths: 3,
  aggressiveBuffer: 1500,
  activityCost: { free: 0, low: 15, medium: 75, high: 160 } as const,
  nationalParkEntry: 35,
  gasPerKm: 0.12, // gas and wear for your own car
  busTrip: 6, // round trip in town
  rideSharePerKm: 1.1, // Uber/Lyft, each way
  rentalCarPerDay: 75,
  lodgingPerNight: 180,
  movingCost: 2000,
  motelMonthly: 1800, // extended-stay motel, before the city cost index
  gymCost: 40,
  doctorVisitInsured: 60,
  doctorVisitUninsured: 250,
  erBillUninsured: 3000,
  erBillInsured: 500,
  charterShare: 180,
  baitAndTackle: 25,
  huntingTripCost: 45,
  hunterSafetyCourse: 25,
  nightOutCost: 80,
  duiTotalCost: 7500,
  tuition: { certificate: 3500, associate: 3200, bachelor: 6400, master: 10500, doctoral: 26000 },
  brightFuturesSmarts: 75,
  reemploymentWeekly: 275, // Florida Reemployment Assistance maximum weekly benefit (real)
  reemploymentWeeks: 12,
  carFees: 400,
  youngDriverInsurance: 1.5,
  gigCarRange: [3000, 6000] as const,
  gigBikeRange: [1200, 2500] as const,
  gameExtras: 30,
} as const;

const UNIVERSITY: Record<string, string> = {
  jacksonville: "University of North Florida",
  orlando: "University of Central Florida",
  miami: "Florida International University",
  tampa: "University of South Florida",
  destin: "University of West Florida",
  tallahassee: "Florida State University",
};
const COLLEGE: Record<string, string> = {
  jacksonville: "Florida State College at Jacksonville",
  orlando: "Valencia College",
  miami: "Miami Dade College",
  tampa: "Hillsborough College",
  destin: "Northwest Florida State College",
  tallahassee: "Tallahassee State College",
};

export type Result = { life: Life; ok: boolean; message: string };

// ------------------------------------------------------------------ helpers
const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const money = (n: number) => {
  const a = Math.abs(n);
  const cents = a < 1000 && Math.round(a * 100) % 100 !== 0;
  return `${n < 0 ? "−" : ""}$${cents ? a.toFixed(2) : Math.round(a).toLocaleString("en-US")}`;
};
export const fmtMoney = money;
export const fmtPct = (r: number) => `${Math.round(r * 1000) / 10}%`;

function clone(l: Life): Life {
  return JSON.parse(JSON.stringify(l)) as Life;
}
function log(l: Life, text: string, tone: LogEntry["tone"] = "neutral") {
  l.log.push({ year: l.year, age: l.age, text, tone });
  if (l.log.length > 800) l.log.splice(0, l.log.length - 800);
}
function bump(l: Life, s: Partial<Stats>) {
  for (const [k, v] of Object.entries(s) as [keyof Stats, number][]) l.stats[k] = Math.round(clamp(l.stats[k] + v));
}
function addLine(lines: LedgerLine[], label: string, amount: number, kind: LineKind) {
  const a = Math.round(amount);
  if (!a) return;
  const ex = lines.find((x) => x.label === label && x.kind === kind);
  if (ex) ex.amount += a;
  else lines.push({ label, amount: a, kind });
}
/** Pay for something you chose (the caller has checked the cash). */
function spend(l: Life, amount: number, label: string) {
  l.cash -= amount;
  addLine(l.ledger, label, amount, "expense");
}
/** Pay a bill you can't avoid: if cash runs out, the rest goes on a credit card. */
function bill(l: Life, amount: number, label: string) {
  spend(l, amount, label);
  if (l.cash < 0) {
    l.loans.card += -l.cash;
    addLine(l.ledger, "Borrowed on credit card", -l.cash, "financing");
    l.cash = 0;
  }
}
function earn(l: Life, amount: number, label: string) {
  l.cash += amount;
  addLine(l.ledger, label, amount, "income");
}
/** Current month of the game year (0–11), advanced by the free-time actions already used. */
export function monthOf(l: Life) {
  return Math.min(11, 3 * (ACTIONS_PER_YEAR - l.actionsLeft));
}
export function metroOf(data: GameData, l: Life): GameMetro {
  return data.metros.find((m) => m.slug === l.metro) ?? data.metros[0]!;
}
const insured = (l: Life) => !!l.job;
export function totalDebt(l: Life) {
  return l.loans.student + l.loans.card + (l.car?.loan ?? 0);
}
export function netWorth(l: Life) {
  return l.cash - l.loans.student - l.loans.card + (l.car ? l.car.value - l.car.loan : 0);
}
function fail(l: Life, message: string): Result {
  return { life: l, ok: false, message };
}
function act(l: Life, message: string, tone: LogEntry["tone"] = "neutral"): Result {
  log(l, message, tone);
  return { life: l, ok: true, message };
}
/** Why an action can't be done right now (or null): life over, no free time, not enough cash. */
export function blocked(l: Life, cost: number, usesAction = true): string | null {
  if (!l.alive) return "This life is over.";
  if (usesAction && l.actionsLeft <= 0) return "No free time left this year — age up.";
  if (cost > 0 && l.cash < cost) return `Needs ${money(cost)} (you have ${money(l.cash)}).`;
  return null;
}
/** Clone + seeded RNG for an action; the caller must call `done` to persist RNG state. */
function begin(life: Life, needsAction = true): { l: Life; rng: Rng; err?: string } {
  const l = clone(life);
  const err = blocked(l, 0, needsAction);
  return { l, rng: new Rng(l.rngState), ...(err ? { err } : {}) };
}
function done(l: Life, rng: Rng, usesAction = true) {
  l.rngState = rng.state;
  if (usesAction) l.actionsLeft--;
}

// ------------------------------------------------------------------ arrangements that end mid-year
function endJob(l: Life) {
  if (!l.job) return;
  const months = Math.max(0, monthOf(l) - l.job.startMonth);
  l.ytd.wages += Math.round((l.job.salary * months) / 12);
  l.job = null;
}
function endHome(l: Life, rng: Rng) {
  const h = l.home;
  if (h.kind === "parents") return;
  const months = Math.max(0, monthOf(l) - h.startMonth);
  if (months) bill(l, h.monthlyRent * months, `Rent: previous place (${months} mo)`);
  l.ytd.rentMonths += months;
  if (h.kind === "rent" && h.deposit) {
    const back = Math.round(h.deposit * rng.range(0.75, 1));
    earn(l, back, "Security deposit returned");
    if (back < h.deposit) log(l, `Your landlord kept ${money(h.deposit - back)} of the deposit for cleaning and wear.`);
  }
  l.home = { kind: "parents" };
}
function carRunningYear(data: GameData, l: Life) {
  if (!l.car) return 0;
  const rc = data.carRunningCosts[l.car.class];
  return rc.insurance * (l.age < 25 ? ASSUME.youngDriverInsurance : 1) * (l.record.arrests ? 1.6 : 1) + rc.fuel;
}
function endCar(data: GameData, l: Life) {
  if (!l.car) return;
  const months = Math.max(0, monthOf(l) - l.car.startMonth);
  if (months) bill(l, (carRunningYear(data, l) * months) / 12, "Car insurance, gas & upkeep (previous car)");
  l.ytd.carMonths += months;
  l.car = null;
}

// ------------------------------------------------------------------ new life
export function newLife(data: GameData, opts: { name: string; gender: "male" | "female"; metro: string; seed: number; difficulty?: Difficulty }): Life {
  const difficulty = opts.difficulty ?? "relaxed";
  const rng = new Rng(opts.seed);
  const stats: Stats = { vitality: rng.int(55, 90), mood: rng.int(45, 80), smarts: rng.int(30, 90), drive: rng.int(30, 85), charisma: rng.int(30, 85) };
  const metro = data.metros.find((m) => m.slug === opts.metro) ?? data.metros[0]!;
  const cash = difficulty === "relaxed" ? rng.int(2000, 4500) : rng.int(400, 2500);
  const l: Life = {
    version: 2, seed: opts.seed, rngState: rng.state, name: opts.name.trim() || "Alex Rivera", gender: opts.gender,
    birthYear: START_YEAR - 18, year: START_YEAR, age: 18, metro: metro.slug, alive: true,
    stats, education: 1, credentials: [], study: null, job: null, workYears: 0, cash, loans: { student: 0, card: 0 }, repayment: "balanced",
    home: { kind: "parents" }, actionsLeft: ACTIONS_PER_YEAR, ledger: [], ytd: { wages: 0, rentMonths: 0, carMonths: 0 }, openingCash: cash, statements: [],
    log: [], visited: [], licenses: {}, hunterSafety: false, lifeList: {}, conditions: [], record: { arrests: 0, tickets: 0 },
    retirementIncome: 0, brightFutures: stats.smarts >= ASSUME.brightFuturesSmarts, lifestyle: "normal", difficulty, car: null, gamesSeen: [],
  };
  log(l, `You turn 18 in ${metro.name}, Florida. High school is behind you; you still live with your parents.`, "neutral");
  if (l.brightFutures) log(l, "Your grades and test scores qualify you for the Florida Bright Futures scholarship (tuition at Florida public colleges).", "good");
  return l;
}

/** Upgrade saves from older versions of the game. */
export function normalizeLife(raw: Life): Life {
  const x = raw as Life & { debt?: number; lastYear?: unknown; spentThisYear?: number; licenses?: Record<string, number | null> };
  if (x.version === 2) return x;
  const oldLic = (x.licenses ?? {}) as { fishing?: number | null; hunting?: number | null };
  const lic: Life["licenses"] = {};
  if (oldLic.fishing) Object.assign(lic, { freshwater: oldLic.fishing, saltwater: oldLic.fishing });
  if (oldLic.hunting) Object.assign(lic, { hunting: oldLic.hunting, wma: oldLic.hunting });
  const home = x.home as Life["home"] & { kind: string; monthlyRent?: number };
  const l: Life = {
    ...x,
    version: 2,
    credentials: x.credentials ?? [],
    loans: { student: x.debt ?? 0, card: 0 },
    repayment: "balanced",
    ledger: [],
    ytd: { wages: 0, rentMonths: 0, carMonths: 0 },
    openingCash: x.cash,
    statements: [],
    licenses: lic,
    lifestyle: x.lifestyle ?? "normal",
    difficulty: x.difficulty ?? "relaxed",
    gamesSeen: x.gamesSeen ?? [],
    job: x.job ? { ...x.job, employer: x.job.employer ?? "a local employer", startMonth: 0 } : null,
    car: x.car ? { ...x.car, startMonth: 0 } : null,
    home: home.kind === "rent" ? { ...(home as Extract<Life["home"], { kind: "rent" }>), deposit: home.monthlyRent ?? 0, startMonth: 0 } : { kind: "parents" },
    study: x.study ? { ...x.study } : null,
  };
  delete (l as { debt?: number }).debt;
  delete (l as { lastYear?: unknown }).lastYear;
  delete (l as { spentThisYear?: number }).spentThisYear;
  return l;
}

// ------------------------------------------------------------------ jobs
export type JobCheck = { ok: boolean; reason?: string; odds: number };
export function jobCheck(l: Life, j: GameJob): JobCheck {
  const req = JOB_REQUIREMENTS[j.soc];
  const minAge = req?.minAge ?? 18;
  if (l.age < minAge) return { ok: false, reason: `Florida requires age ${minAge}+`, odds: 0 };
  if (req?.credential && !l.credentials.includes(req.credential)) return { ok: false, reason: `Requires ${CREDENTIAL_LABELS[req.credential]}`, odds: 0 };
  if (req?.anyCredential && !req.anyCredential.some((c) => l.credentials.includes(c))) return { ok: false, reason: `Requires ${CREDENTIAL_LABELS[req.anyCredential[0]!]}`, odds: 0 };
  const edu = req?.education ?? j.education;
  if (l.education < edu) return { ok: false, reason: `Requires ${EDUCATION_LABELS[edu]}`, odds: 0 };
  if (l.workYears < j.experienceYears) return { ok: false, reason: `Requires ${j.experienceYears}+ years of work experience`, odds: 0 };
  const competitive = j.wage.p50 > 100000 ? 0.15 : j.wage.p50 > 70000 ? 0.07 : 0;
  const odds = clamp((l.difficulty === "relaxed" ? 0.65 : 0.55) + (l.stats.charisma - 50) / 200 + (l.stats.smarts - 50) / 300 + Math.min(0.15, (l.workYears - j.experienceYears) * 0.02) + (req ? 0.1 : 0) - competitive - l.record.arrests * 0.1, 0.05, 0.95);
  return { ok: true, odds };
}

export function applyForJob(data: GameData, life: Life, soc: string): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const j = metroOf(data, l).jobs.find((x) => x.soc === soc);
  if (!j) return fail(l, "That job is not available here.");
  const c = jobCheck(l, j);
  if (!c.ok) return fail(l, c.reason!);
  const start = monthOf(l);
  if (!rng.chance(c.odds)) {
    done(l, rng);
    bump(l, { mood: -3 });
    return act(l, `You applied to be a ${j.title} and interviewed, but they went with another candidate.`, "bad");
  }
  // offer: entry near p10–p25, experienced near p50–p75 (real wage distribution of this metro)
  const exp = Math.min(1, l.workYears / 12);
  const lo = j.wage.p10 + (j.wage.p50 - j.wage.p10) * exp;
  const hi = j.wage.p25 + (j.wage.p75 - j.wage.p25) * exp;
  const salary = Math.round(rng.range(lo, hi) / 100) * 100;
  if (l.job) {
    log(l, `You quit your job as ${l.job.title} at ${l.job.employer}.`);
    endJob(l);
  }
  const m = metroOf(data, l);
  const fits = m.employers.filter((e) => e.groups.includes(j.soc.slice(0, 2)));
  const employer = fits.length ? rng.pick(fits).name : "a local employer";
  l.job = { soc: j.soc, title: j.title, employer, salary, years: 0, performance: 55, startMonth: start };
  done(l, rng);
  bump(l, { mood: 6 });
  return act(l, `Hired! You are now a ${j.title} at ${employer}, earning ${money(salary)} a year starting in ${MONTHS[start]} (local median for this job: ${money(j.wage.p50)}).`, "good");
}

export function quitJob(life: Life): Result {
  const { l, rng, err } = begin(life, false);
  if (err) return fail(l, err);
  if (!l.job) return fail(l, "You don't have a job.");
  const t = l.job.title;
  endJob(l);
  done(l, rng, false);
  return act(l, `You quit your job as ${t} in ${MONTHS[monthOf(l)]}.`);
}

export function workHarder(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  if (!l.job) return fail(l, "You don't have a job.");
  l.job.performance = clamp(l.job.performance + rng.int(6, 14));
  bump(l, { mood: -2, vitality: -1, drive: 1 });
  done(l, rng);
  return act(l, "You put in long hours. Your boss noticed.", "good");
}

export function askForRaise(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  if (!l.job) return fail(l, "You don't have a job.");
  const p = clamp(0.15 + (l.job.performance - 50) / 80 + (l.stats.charisma - 50) / 200, 0.05, 0.85);
  done(l, rng);
  if (rng.chance(p)) {
    const pct = rng.int(3, 8);
    l.job.salary = Math.round((l.job.salary * (1 + pct / 100)) / 100) * 100;
    bump(l, { mood: 5 });
    return act(l, `You asked for a raise and got ${pct}%. New salary: ${money(l.job.salary)}.`, "good");
  }
  l.job.performance = clamp(l.job.performance - 5);
  bump(l, { mood: -3 });
  return act(l, "You asked for a raise. Your manager said \"not this year.\"", "bad");
}

export function sideGig(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const drive = !!l.car && l.age >= 21;
  const [lo, hi] = drive ? ASSUME.gigCarRange : ASSUME.gigBikeRange;
  const gross = rng.int(lo, hi);
  const net = Math.round(gross * 0.8);
  earn(l, net, "Side gigs (after self-employment tax)");
  bump(l, { vitality: -2, mood: -1, drive: 1 });
  if (drive && l.car) l.car.value = Math.max(500, l.car.value - 600);
  done(l, rng);
  const what = drive ? "You drove for Uber and DoorDash on nights and weekends" : l.car ? "You delivered for DoorDash (Uber requires drivers to be 21)" : "You delivered for DoorDash on an e-bike";
  return act(l, `${what}: ${money(gross)} earned, ${money(net)} after self-employment taxes.`, "good");
}

export function retire(life: Life): Result {
  const { l, rng, err } = begin(life, false);
  if (err) return fail(l, err);
  if (l.age < 62) return fail(l, "Social Security retirement benefits start at 62.");
  const base = Math.min(48000, 0.42 * (l.job?.salary ?? 30000));
  const factor = l.age >= 67 ? 1 : 0.7 + (l.age - 62) * 0.06;
  l.retirementIncome = Math.round((base * factor) / 12) * 12;
  if (l.job) log(l, `You retired from your job as ${l.job.title}.`);
  endJob(l);
  done(l, rng, false);
  return act(l, `You claimed Social Security at ${l.age}: about ${money(l.retirementIncome)} a year (game estimate).`, "good");
}

// ------------------------------------------------------------------ education and training
export type Program = {
  id: string; kind: "degree" | "training"; label: string; years: number; tuition: number; partTime: boolean;
  target?: EducationLevel; credential?: string; exam?: Training["exam"];
  requires: { education?: EducationLevel; credentials?: string[]; minAge?: number; minSmarts?: number };
  /** Why the player can't enroll right now, or null. */
  locked: string | null;
};
function programLock(l: Life, r: Program["requires"]): string | null {
  if (r.education !== undefined && l.education < r.education) return `Requires ${EDUCATION_LABELS[r.education]}`;
  const missing = r.credentials?.find((c) => !l.credentials.includes(c));
  if (missing) return `Requires ${CREDENTIAL_LABELS[missing]}`;
  if (r.minAge && l.age < r.minAge) return `Age ${r.minAge}+`;
  return null;
}
export function programs(l: Life): Program[] {
  const uni = UNIVERSITY[l.metro] ?? "a state university";
  const col = COLLEGE[l.metro] ?? "a state college";
  const bachelorYears = l.education >= 4 ? 2 : 4;
  const degrees: Omit<Program, "locked">[] = [
    { id: "cert", kind: "degree", label: `Technical certificate at ${col}`, target: 3, years: 1, tuition: ASSUME.tuition.certificate, partTime: false, requires: { education: 1 } },
    { id: "aa", kind: "degree", label: `Associate's degree at ${col}`, target: 4, years: 2, tuition: ASSUME.tuition.associate, partTime: false, requires: { education: 1 } },
    { id: "ba", kind: "degree", label: `Bachelor's degree at ${uni}${bachelorYears === 2 ? " (transfer, 2 years)" : ""}`, target: 5, years: bachelorYears, tuition: ASSUME.tuition.bachelor, partTime: false, requires: { education: 1, minSmarts: 45 } },
    { id: "ma", kind: "degree", label: `Master's degree at ${uni}`, target: 6, years: 2, tuition: ASSUME.tuition.master, partTime: false, requires: { education: 5, minSmarts: 55 } },
    { id: "jd", kind: "degree", label: "Law school (JD)", target: 7, years: 3, tuition: 24000, partTime: false, requires: { education: 5, minSmarts: 68 } },
    { id: "md", kind: "degree", label: "Medical school (MD)", target: 7, years: 4, tuition: 38000, partTime: false, requires: { education: 5, minSmarts: 75 } },
  ];
  const where = (t: Training) => (t.where === "college" ? col : t.where === "academy" ? `${col} public safety academy` : "a private school");
  const trainings: Omit<Program, "locked">[] = TRAININGS.filter((t) => !l.credentials.includes(t.credential)).map((t) => ({
    id: t.id, kind: "training", label: `${t.name} — ${where(t)}`, years: t.years, tuition: t.costPerYear, partTime: t.partTime,
    credential: t.credential, exam: t.exam, requires: t.requires, ...(t.grantsEducation ? { target: t.grantsEducation } : {}),
  }));
  return [...degrees.filter((p) => (p.target ?? 0) > l.education), ...trainings].map((p) => ({ ...p, locked: programLock(l, p.requires) }));
}

export function enroll(life: Life, id: string): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  if (l.study) return fail(l, "You are already enrolled in a program.");
  const p = programs(l).find((x) => x.id === id);
  if (!p) return fail(l, "That program is not available.");
  if (p.locked) return fail(l, `${p.locked}.`);
  done(l, rng);
  const minSmarts = p.requires.minSmarts ?? 0;
  if (l.stats.smarts < minSmarts && !rng.chance(0.25)) {
    bump(l, { mood: -4 });
    return act(l, `${p.label}: application rejected (competitive admission). Raising your smarts would help.`, "bad");
  }
  const covered = l.brightFutures && p.kind === "degree" && (p.target ?? 0) <= 5;
  l.study = {
    label: p.label, yearsLeft: p.years, tuitionPerYear: covered ? 0 : p.tuition,
    ...(p.target !== undefined ? { target: p.target } : {}), ...(p.credential ? { credential: p.credential } : {}), ...(p.exam ? { exam: p.exam } : {}),
  };
  bump(l, { mood: 3 });
  return act(l, `Enrolled: ${p.label}.${covered ? " Bright Futures covers your tuition." : ` Cost about ${money(p.tuition)} a year (estimate).`}${p.exam ? ` Ends with the ${p.exam.name}.` : ""}`, "good");
}

export function dropOut(life: Life): Result {
  const { l, rng, err } = begin(life, false);
  if (err) return fail(l, err);
  if (!l.study) return fail(l, "You are not enrolled.");
  const label = l.study.label;
  if (l.study.target && l.education < 2) l.education = 2;
  l.study = null;
  done(l, rng, false);
  return act(l, `You dropped out of ${label}.`, "bad");
}

// ------------------------------------------------------------------ housing & moving
export const BEDROOMS = [
  { bedrooms: 0 as const, key: "studio" as const, label: "Studio" },
  { bedrooms: 1 as const, key: "br1" as const, label: "1-bedroom" },
  { bedrooms: 2 as const, key: "br2" as const, label: "2-bedroom" },
  { bedrooms: 3 as const, key: "br3" as const, label: "3-bedroom" },
];
/** Landlord screening (income 3× rent, or a year of rent saved) plus move-in money (deposit + first month). */
export function rentCheck(l: Life, monthly: number, incomeOverride?: number, extraCash = 0): { ok: boolean; reason?: string } {
  const income = incomeOverride ?? l.job?.salary ?? 0;
  if (income < monthly * 36 && l.cash - extraCash < monthly * 12) return { ok: false, reason: `Landlords want income of 3× rent (${money(monthly * 36)}/yr) or a year of rent saved (${money(monthly * 12)}).` };
  if (l.cash - extraCash < monthly * 2) return { ok: false, reason: `Move-in needs ${money(monthly * 2)} (deposit + first month); you have ${money(l.cash - extraCash)}.` };
  return { ok: true };
}
export function rentHome(data: GameData, life: Life, bedrooms: 0 | 1 | 2 | 3, roommate = false): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const b = BEDROOMS.find((x) => x.bedrooms === bedrooms)!;
  const monthly = Math.round(metroOf(data, l).rent[b.key] / (roommate ? 2 : 1));
  const c = rentCheck(l, monthly);
  if (!c.ok) return fail(l, c.reason!);
  const first = l.home.kind === "parents";
  endHome(l, rng);
  spend(l, monthly, "Security deposit");
  l.home = { kind: "rent", bedrooms, monthlyRent: monthly, deposit: monthly, startMonth: monthOf(l), ...(roommate ? { roommate: true } : {}) };
  bump(l, { mood: first ? 8 : 3 });
  done(l, rng);
  return act(l, `You signed a lease on a ${b.label.toLowerCase()} apartment in ${metroOf(data, l).name}${roommate ? " with a roommate" : ""}: ${money(monthly)}/month${roommate ? " for your half" : ""}, from ${MONTHS[monthOf(life)]}. Deposit paid: ${money(monthly)}.`, "good");
}
export function moveBackHome(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  if (l.home.kind === "parents") return fail(l, "You already live with your parents.");
  endHome(l, rng);
  bump(l, { mood: l.age > 25 ? -6 : -2 });
  done(l, rng);
  return act(l, "You moved back in with your parents to save money.");
}

export type MoveHousing = "studio" | "roommate" | "motel" | "couch";
export function moveQuote(data: GameData, l: Life, metro: string, housing: MoveHousing): { cost: number; monthly: number; ok: boolean; reason?: string; label: string } {
  const to = data.metros.find((m) => m.slug === metro)!;
  if (housing === "couch") return { cost: ASSUME.movingCost / 2, monthly: 0, ok: l.cash >= ASSUME.movingCost / 2, reason: `Needs ${money(ASSUME.movingCost / 2)}`, label: "A friend's couch (free, for a while)" };
  if (housing === "motel") {
    const monthly = Math.round(ASSUME.motelMonthly * to.costIndex);
    const cost = ASSUME.movingCost + monthly;
    return { cost, monthly, ok: l.cash >= cost, reason: `Needs ${money(cost)} (movers + first month)`, label: "Extended-stay motel (no credit check)" };
  }
  const monthly = housing === "roommate" ? Math.round(to.rent.br2 / 2) : to.rent.studio;
  const cost = ASSUME.movingCost + monthly;
  // you leave your job when you move, so landlords judge you on savings
  const c = rentCheck(l, monthly, 0, ASSUME.movingCost);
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
  }
  endHome(l, rng);
  spend(l, ASSUME.movingCost / (housing === "couch" ? 2 : 1), "Moving costs");
  const start = monthOf(l);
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
  return act(l, `You moved from ${from} to ${to.name}. ${lostJob ? `You left your job as ${lostJob}. ` : ""}Home: ${q.label}${q.monthly ? `, ${money(q.monthly)}/month` : ""}.`, "good");
}

// ------------------------------------------------------------------ getting places
export type Trip = { total: number; entry: number; travel: number; lodging: number; how: string; minutes: number };
/** Cost and mode of getting to a place `roadKm` away, given whether you own a car (estimates). */
export function travel(l: Life, roadKm: number, driveMin: number): Omit<Trip, "entry" | "total"> {
  const overnight = roadKm > 250;
  const lodging = overnight ? ASSUME.lodgingPerNight : 0;
  if (l.car) return { travel: Math.round(roadKm * 2 * ASSUME.gasPerKm), lodging, how: "your car", minutes: driveMin };
  if (roadKm <= 15) return { travel: ASSUME.busTrip, lodging: 0, how: "the bus", minutes: Math.round(driveMin * 2.5) };
  if (roadKm <= 60) return { travel: Math.round(roadKm * 2 * ASSUME.rideSharePerKm), lodging: 0, how: "Uber/Lyft", minutes: driveMin };
  const days = overnight ? 2 : 1;
  return { travel: Math.round(ASSUME.rentalCarPerDay * days + roadKm * 2 * ASSUME.gasPerKm), lodging, how: "a rental car", minutes: driveMin };
}
export function tier(roadKm: number): "in town" | "nearby" | "day trip" | "overnight" {
  return roadKm <= 20 ? "in town" : roadKm <= 60 ? "nearby" : roadKm <= 250 ? "day trip" : "overnight";
}
export function activityQuote(l: Life, a: GameActivity): Trip {
  const entry = a.kind === "trip" ? ASSUME.nationalParkEntry : ASSUME.activityCost[a.costBand];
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
  return act(l, `${verb} (${a.distance.roadKm} km by ${q.how}${q.lodging ? ", one night in a hotel" : ""}) — ${money(q.total)}.${firstTime ? " First visit!" : ""}`, "good");
}

export function gameQuote(l: Life, t: GameTeam): Trip {
  const roadKm = Math.round((t.distanceKm ?? 12) * 1.3);
  const tr = travel(l, roadKm, Math.round((roadKm / (roadKm < 25 ? 40 : 75)) * 60));
  const entry = t.ticket + ASSUME.gameExtras;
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
  return act(l, `You went to a ${t.name} game${t.venue ? ` at ${t.venue}` : ""} (${money(q.total)}). ${result}${first ? " Your first one!" : ""}`, won ? "good" : "neutral");
}

// ------------------------------------------------------------------ health, social
export function workout(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const why = blocked(l, ASSUME.gymCost);
  if (why) return fail(l, why);
  spend(l, ASSUME.gymCost, "Gym");
  bump(l, { vitality: rng.int(3, 6), mood: 2, drive: 1 });
  done(l, rng);
  return act(l, "You worked out regularly for a few months.", "good");
}
export function study(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  bump(l, { smarts: rng.int(2, 5), mood: -1 });
  done(l, rng);
  return act(l, "You spent your free time reading and taking online courses.", "good");
}
export function socialize(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  bump(l, { charisma: rng.int(2, 4), mood: rng.int(2, 5) });
  done(l, rng);
  return act(l, "You spent time with friends.", "good");
}
export const doctorCost = (l: Life) => (insured(l) ? ASSUME.doctorVisitInsured : ASSUME.doctorVisitUninsured);
export function seeDoctor(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const cost = doctorCost(l);
  const why = blocked(l, cost);
  if (why) return fail(l, why);
  spend(l, cost, "Medical");
  const acute = l.conditions.filter((c) => ACUTE.has(c));
  l.conditions = l.conditions.filter((c) => !ACUTE.has(c));
  bump(l, { vitality: rng.int(2, 5) + acute.length * 4 });
  done(l, rng);
  const chronic = l.conditions.length ? ` You are managing: ${l.conditions.join(", ")}.` : "";
  return act(l, `You saw a doctor (${money(cost)}${insured(l) ? " copay" : ", no insurance"}).${acute.length ? ` Treated: ${acute.join(", ")}.` : " Clean checkup."}${chronic}`, "good");
}
export function nightOut(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  if (l.age < 21) return fail(l, "Florida's drinking age is 21.");
  const why = blocked(l, ASSUME.nightOutCost);
  if (why) return fail(l, why);
  spend(l, ASSUME.nightOutCost, "Nights out");
  bump(l, { mood: rng.int(4, 8), charisma: 1, vitality: -2 });
  done(l, rng);
  if (l.car && rng.chance(0.05)) {
    bill(l, ASSUME.duiTotalCost, "DUI: fines, court and lawyer");
    l.record.arrests++;
    bump(l, { mood: -15 });
    let extra = "";
    if (l.job && rng.chance(0.3)) {
      extra = ` Your employer let you go as ${l.job.title}.`;
      endJob(l);
    }
    return act(l, `You drove home after drinking and were arrested for DUI. License suspended, fines, court costs and a lawyer: about ${money(ASSUME.duiTotalCost)}. It is now on your record.${extra}`, "bad");
  }
  return act(l, "You went out downtown with friends. Great night.", "good");
}
export function setLifestyle(life: Life, lifestyle: Lifestyle): Result {
  const l = clone(life);
  l.lifestyle = lifestyle;
  const text = { frugal: "You cut back: cooking at home, no subscriptions, a cheap phone plan.", normal: "You live a normal lifestyle.", lavish: "You upgraded: dining out, shopping, nice vacations." }[lifestyle];
  return act(l, text);
}
export function setRepayment(life: Life, repayment: Repayment): Result {
  const l = clone(life);
  l.repayment = repayment;
  const text = { minimum: "You will make only the minimum debt payments and keep your cash.", balanced: `You will keep ${ASSUME.emergencyFundMonths} months of costs as an emergency fund and put the rest toward debt.`, aggressive: "You will throw every spare dollar at your debt (highest interest first)." }[repayment];
  return { life: l, ok: true, message: text };
}

// ------------------------------------------------------------------ fishing & hunting (FWC rules)
const ACUTE = new Set(["Flu", "Sprained ankle", "Broken wrist", "Back injury", "Bad sunburn"]);
export type Outing = "freshwater" | "shore" | "charter" | "hunt";
/** Florida residents under 16 or 65+ don't need fishing or hunting licenses. */
export const licenseExempt = (l: Life) => l.age < 16 || l.age >= 65;
export const hasLicense = (l: Life, g: keyof Life["licenses"]) => licenseExempt(l) || l.licenses[g] === l.year;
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
  const entry = outing === "charter" ? ASSUME.charterShare : outing === "hunt" ? ASSUME.huntingTripCost : ASSUME.baitAndTackle;
  return { ...t, lodging: 0, entry, total: entry + t.travel };
}
export function buyLicense(data: GameData, life: Life, id: GameLicense["id"]): Result {
  const { l, rng, err } = begin(life, false);
  if (err) return fail(l, err);
  const lic = data.licenses.find((x) => x.id === id);
  if (!lic) return fail(l, "Unknown license.");
  if (lic.grants.every((g) => l.licenses[g] === l.year)) return fail(l, "You already have this for this year.");
  if (lic.grants.includes("hunting") && l.birthYear > data.hunterSafetyBornAfter && !l.hunterSafety) return fail(l, `Florida requires a hunter safety course for anyone born after ${data.hunterSafetyBornAfter}.`);
  const why = blocked(l, lic.cost, false);
  if (why) return fail(l, why);
  if (lic.cost) spend(l, lic.cost, "Fishing & hunting licenses");
  for (const g of lic.grants) l.licenses[g] = l.year;
  done(l, rng, false);
  return act(l, `You got a Florida ${lic.label.toLowerCase()} for ${l.year} (${lic.cost ? money(lic.cost) : "free"}).`, "good");
}
export function takeHunterSafety(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  if (l.hunterSafety) return fail(l, "You are already certified.");
  const why = blocked(l, ASSUME.hunterSafetyCourse);
  if (why) return fail(l, why);
  spend(l, ASSUME.hunterSafetyCourse, "Courses");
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
    const er = insured(l) ? ASSUME.erBillInsured : ASSUME.erBillUninsured;
    bill(l, er, "Medical");
    l.conditions.push("Back injury");
    bump(l, { vitality: -15, mood: -8 });
    log(l, `You fell from a tree stand. ER visit: ${money(er)}.`, "bad");
  } else if (rng.chance(0.03)) {
    l.conditions.push("Bad sunburn");
    bump(l, { vitality: -3 });
  }
  const how = { freshwater: "You fished", shore: "You fished from shore at", charter: "You went offshore on a charter from", hunt: "You hunted" }[outing];
  if (!caught.length) return act(l, outing === "hunt" ? `You hunted ${where} from dawn. You saw sign, but no shot.` : `${how} ${where}. Nothing bit.`);
  const list = [...new Set(caught)].map((c) => `${c}${caught.filter((x) => x === c).length > 1 ? ` ×${caught.filter((x) => x === c).length}` : ""}`).join(", ");
  if (outing === "hunt" && caught.some((c) => /deer|hog/i.test(c))) earn(l, 250, "Game meat in the freezer (grocery savings)");
  return act(l, `${how} ${where} and ${outing === "hunt" ? "harvested" : "caught"}: ${list}.${newOnes.length ? ` New on your life list: ${newOnes.join(", ")}!` : ""}`, "good");
}

// ------------------------------------------------------------------ cars
export function carQuote(data: GameData, l: Life, id: string) {
  const c = data.cars.find((x) => x.id === id)!;
  const total = Math.round(c.price * (1 + data.taxes.florida.stateSalesTaxRate) + ASSUME.carFees);
  const tradeIn = l.car ? l.car.value - l.car.loan : 0; // negative equity rolls into the new loan
  const down = Math.max(0, Math.round(total * 0.1) - Math.max(0, tradeIn));
  const principal = Math.max(0, total - tradeIn - down);
  const r = ASSUME.carLoanRate[l.difficulty] / 12;
  const monthly = principal > 0 ? (principal * r) / (1 - Math.pow(1 + r, -60)) : 0;
  const rc = data.carRunningCosts[c.class];
  return { car: c, total, tradeIn, down, principal, monthly: Math.round(monthly), cashNeeded: Math.max(0, total - tradeIn), yearlyRunning: Math.round(rc.insurance * (l.age < 25 ? ASSUME.youngDriverInsurance : 1) + rc.fuel) };
}
export function carCheck(data: GameData, l: Life, id: string, financed: boolean): string | null {
  const q = carQuote(data, l, id);
  if (financed) {
    if (!l.job) return "Lenders want proof of income — get a job or pay cash";
    if (q.monthly * 12 > l.job.salary * 0.2) return `Loan denied: ${money(q.monthly)}/month is too much for your income`;
    return blocked(l, q.down);
  }
  return blocked(l, q.cashNeeded);
}
export function buyCar(data: GameData, life: Life, id: string, financed: boolean): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const why = carCheck(data, l, id, financed);
  if (why) return fail(l, `${why}.`);
  const q = carQuote(data, l, id);
  const old = l.car?.name;
  endCar(data, l); // trade-in equity is part of the quote
  spend(l, financed ? q.down : q.cashNeeded, "Car purchase");
  l.car = {
    id: q.car.id, name: q.car.name, class: q.car.class, value: q.car.price, used: q.car.kind === "used", boughtYear: l.year, startMonth: monthOf(l),
    loan: financed ? q.principal : 0, annualPayment: financed ? q.monthly * 12 : 0,
  };
  bump(l, { mood: q.car.class === "sports" || q.car.class === "luxury" ? 10 : 6 });
  done(l, rng);
  return act(l, `You bought a ${q.car.name}${old ? `, trading in your ${old}` : ""}. ${financed ? `Financed: ${money(q.down)} down, ${money(q.monthly)}/month for 60 months.` : `Paid ${money(q.cashNeeded)} including ${fmtPct(data.taxes.florida.stateSalesTaxRate)} sales tax and fees.`}`, "good");
}
export function sellCar(data: GameData, life: Life): Result {
  const { l, rng, err } = begin(life, false);
  if (err) return fail(l, err);
  if (!l.car) return fail(l, "You don't have a car.");
  const net = l.car.value - l.car.loan;
  if (net < 0 && l.cash < -net) return fail(l, `You owe ${money(l.car.loan)} but it is only worth ${money(l.car.value)}. You need ${money(-net)} to sell it.`);
  const name = l.car.name;
  endCar(data, l);
  if (net >= 0) earn(l, net, "Car sale (after paying off the loan)");
  else spend(l, -net, "Car sale: rest of the loan");
  done(l, rng, false);
  return act(l, net >= 0 ? `You sold your ${name}; ${money(net)} to you after paying off any loan.` : `You sold your ${name} and paid ${money(-net)} to cover the rest of the loan.`);
}

// ------------------------------------------------------------------ settling the year
function amortized(balance: number, rate: number, years: number) {
  return balance <= 0 ? 0 : (balance * rate) / (1 - Math.pow(1 + rate, -years));
}

/**
 * Close the books for the current year: wages, taxes, rent, needs, car, tuition, interest, minimum payments,
 * lifestyle, borrowing and extra payments. Mutates `l` and returns the statement. Deterministic (no RNG).
 */
export function settleYear(data: GameData, l: Life): Statement {
  const m = metroOf(data, l);
  const lines: LedgerLine[] = l.ledger.map((x) => ({ ...x }));
  const cf = l.difficulty === "relaxed" ? ASSUME.relaxedCostFactor : 1;

  // income
  const jobMonths = l.job ? 12 - l.job.startMonth : 0;
  const currentWages = l.job ? Math.round((l.job.salary * jobMonths) / 12) : 0;
  const gross = l.ytd.wages + currentWages;
  if (l.ytd.wages) addLine(lines, "Wages from earlier jobs this year", l.ytd.wages, "income");
  if (l.job) addLine(lines, `Wages: ${l.job.title} at ${l.job.employer} (${jobMonths} mo)`, currentWages, "income");
  if (l.retirementIncome) addLine(lines, "Social Security benefits", l.retirementIncome, "income");
  const pay = takeHomePay(gross, data.taxes);
  addLine(lines, "Federal income tax", pay.federalIncomeTax, "tax");
  addLine(lines, "Social Security & Medicare (FICA)", pay.socialSecurity + pay.medicare, "tax");
  const taxes = Math.round(pay.federalIncomeTax) + Math.round(pay.socialSecurity + pay.medicare);
  l.cash += gross + l.retirementIncome - taxes;

  // housing and needs
  const h = l.home;
  const homeMonths = h.kind === "parents" ? 0 : 12 - h.startMonth;
  const rent = h.kind === "parents" ? 0 : h.monthlyRent * homeMonths;
  if (rent) addLine(lines, h.kind === "temp" ? `${h.label} (${homeMonths} mo)` : `Rent (${homeMonths} mo)`, rent, "expense");
  const rentMonths = Math.min(12, l.ytd.rentMonths + homeMonths);
  const needs = Math.max(0, Math.round(((ASSUME.needsWithParents * (12 - rentMonths) + ASSUME.needsRenting * rentMonths) / 12) * m.costIndex * cf - (l.job ? (ASSUME.employerHealthSaving * jobMonths) / 12 : 0)));
  addLine(lines, "Needs: food, phone, clothes, health", needs, "expense");
  const carMonths = Math.min(12, l.ytd.carMonths + (l.car ? 12 - l.car.startMonth : 0));
  const transitBase = (ASSUME.noCarTransportWithParents * (12 - rentMonths) + ASSUME.noCarTransport * rentMonths) / 12;
  const transit = Math.round(((transitBase * (12 - carMonths)) / 12) * m.costIndex * cf);
  addLine(lines, "Transport without a car: bus & rides", transit, "expense");

  // car
  let carRun = 0;
  let carPay = 0;
  let carInterest = 0;
  if (l.car) {
    const months = 12 - l.car.startMonth;
    carRun = Math.round((carRunningYear(data, l) * months) / 12);
    addLine(lines, `${l.car.name.replace(/ \(.*\)$/, "")}: insurance, gas & upkeep`, carRun, "expense");
    if (l.car.loan > 0) {
      carInterest = Math.round((l.car.loan * ASSUME.carLoanRate[l.difficulty] * months) / 12);
      carPay = Math.min(Math.round((l.car.annualPayment * months) / 12), l.car.loan + carInterest);
      l.car.loan = Math.max(0, l.car.loan + carInterest - carPay);
      addLine(lines, "Car loan payments", -carPay, "financing");
      if (l.car.loan === 0) log(l, `You made the last payment on your ${l.car.name}. It's all yours.`, "good");
    }
    l.car.value = Math.round(l.car.value * (1 - (l.car.used ? 0.1 : 0.15) * (months / 12)));
  }
  const tuition = l.study?.tuitionPerYear ?? 0;
  addLine(lines, `Tuition & fees: ${l.study?.label ?? ""}`, tuition, "expense");
  l.cash -= rent + needs + transit + carRun + carPay + tuition;

  // interest and minimum payments
  const rStudent = ASSUME.studentLoanRate;
  const rCard = ASSUME.cardRate[l.difficulty];
  const iStudent = Math.round(l.loans.student * rStudent);
  const iCard = Math.round(l.loans.card * rCard);
  l.loans.student += iStudent;
  l.loans.card += iCard;
  // federal student loans are deferred while you are enrolled in a degree program
  const inSchool = !!l.study && l.study.target !== undefined && !l.study.label.startsWith("Retake");
  const minStudent = inSchool ? 0 : Math.min(l.loans.student, Math.round(amortized(l.loans.student, rStudent, 10)));
  const minCard = Math.min(l.loans.card, Math.round(iCard + l.loans.card * 0.1));
  l.loans.student -= minStudent;
  l.loans.card -= minCard;
  l.cash -= minStudent + minCard;
  addLine(lines, "Student loan payments (minimum)", -minStudent, "financing");
  addLine(lines, "Credit card payments (minimum)", -minCard, "financing");

  // lifestyle: a share of what is left after taxes, fixed costs and minimum payments
  const left = gross + l.retirementIncome - taxes - rent - needs - transit - carRun - carPay - tuition - minStudent - minCard;
  const lifestyle = Math.round(ASSUME.lifestyleShare[l.lifestyle] * Math.max(0, left));
  addLine(lines, `Lifestyle (${l.lifestyle}: ${Math.round(ASSUME.lifestyleShare[l.lifestyle] * 100)}% of what's left — grows with income)`, lifestyle, "expense");
  l.cash -= lifestyle;

  // borrowing if short
  if (l.cash < 0) {
    const short = -l.cash;
    const toStudent = Math.min(short, tuition);
    if (toStudent) {
      l.loans.student += toStudent;
      addLine(lines, "New student loans", toStudent, "financing");
    }
    if (short - toStudent > 0) {
      l.loans.card += short - toStudent;
      addLine(lines, "Borrowed on credit cards", short - toStudent, "financing");
    }
    l.cash = 0;
    log(l, `You came up ${money(short)} short this year and borrowed to cover it.`, "bad");
  }

  // extra payments by policy (highest rate first)
  const monthlyCosts = (rent + needs + transit + carRun + carPay) / 12;
  const buffer = l.repayment === "aggressive" ? ASSUME.aggressiveBuffer : l.repayment === "balanced" ? Math.max(ASSUME.aggressiveBuffer, monthlyCosts * ASSUME.emergencyFundMonths) : Infinity;
  let spare = Math.max(0, l.cash - buffer);
  const order = rCard >= rStudent ? (["card", "student"] as const) : (["student", "card"] as const);
  for (const k of order) {
    const p = Math.round(Math.min(spare, l.loans[k]));
    if (p > 0) {
      l.loans[k] -= p;
      l.cash -= p;
      spare -= p;
      addLine(lines, k === "card" ? "Extra credit card payments" : "Extra student loan payments", -p, "financing");
    }
  }
  l.cash = Math.round(l.cash);
  l.loans.student = Math.round(l.loans.student);
  l.loans.card = Math.round(l.loans.card);

  return {
    year: l.year, age: l.age, metro: m.slug, metroName: m.name, costIndex: m.costIndex,
    opening: l.openingCash, lines, closing: l.cash,
    loans: { student: l.loans.student, card: l.loans.card, car: l.car?.loan ?? 0 },
    rates: { student: rStudent, card: rCard, car: ASSUME.carLoanRate[l.difficulty] },
    interest: { student: iStudent, card: iCard, car: carInterest },
  };
}

/** What the rest of this year will look like if nothing else happens (no random events). */
export function previewYear(data: GameData, life: Life): Statement {
  return settleYear(data, clone(life));
}

// ------------------------------------------------------------------ the year passes
const STORM_NAMES = ["Arthur", "Bertha", "Cristobal", "Dolly", "Edouard", "Fay", "Gonzalo", "Hanna", "Isaias", "Josephine", "Kyle", "Marco", "Nana", "Omar", "Paulette", "Rene", "Sally", "Teddy", "Vicky", "Wilfred"];

function causeOfDeath(rng: Rng, l: Life): string {
  const a = l.age;
  const table: [string, number][] =
    a < 25 ? [["a car crash", 4], ["an accidental drug overdose", 3], ["drowning", 1], ["suicide", 2], ["a shooting", 2], ["cancer", 1]]
    : a < 45 ? [["an accidental drug overdose", 4], ["a car crash", 3], ["heart disease", 2], ["cancer", 2], ["suicide", 2], ["liver disease", 1]]
    : a < 65 ? [["cancer", 5], ["heart disease", 4], ["an accident", 2], ["a stroke", 1], ["liver disease", 1], ["diabetes complications", 1]]
    : [["heart disease", 5], ["cancer", 4], ["a stroke", 2], ["COPD", 1], ["Alzheimer's disease", 2], ["diabetes complications", 1], ["a fall", 1]];
  return rng.weighted(table, (t) => t[1])![0];
}

export function ageUp(data: GameData, life: Life): Result {
  const { l, rng, err } = begin(life, false);
  if (err) return fail(l, err);
  const m = metroOf(data, l);

  // --- close the year
  const st = settleYear(data, l);
  l.statements.push(st);
  if (l.statements.length > 120) l.statements.shift();
  const hadJob = !!l.job;

  // --- school and training (finish at year end)
  if (l.study) {
    const s = l.study;
    s.yearsLeft--;
    bump(l, { smarts: rng.int(1, 3) });
    if (s.yearsLeft <= 0) {
      const passed = !s.exam || rng.chance(clamp(s.exam.pass + (l.stats.smarts - 50) / 200 + (l.stats.drive - 50) / 400, 0.2, 0.97));
      if (passed) {
        if (s.target !== undefined && s.target > l.education) l.education = s.target;
        if (s.credential && !l.credentials.includes(s.credential)) l.credentials.push(s.credential);
        log(l, `You completed ${s.label}${s.exam ? ` and passed the ${s.exam.name}` : ""}${s.credential ? `: ${CREDENTIAL_LABELS[s.credential]}` : s.target !== undefined ? `: ${EDUCATION_LABELS[s.target]}` : ""}.`, "good");
        bump(l, { mood: 10 });
        l.study = null;
      } else {
        if (s.target !== undefined && s.target > l.education && !s.credential) l.education = s.target;
        log(l, `You finished ${s.label} but failed the ${s.exam!.name}. You can retake it next year (${money(s.exam!.retakeCost)}).`, "bad");
        bump(l, { mood: -8 });
        l.study = { ...s, label: `Retake: ${s.exam!.name}`, yearsLeft: 1, tuitionPerYear: s.exam!.retakeCost };
      }
    }
  }

  // --- the calendar turns
  l.year++;
  l.age++;
  l.actionsLeft = ACTIONS_PER_YEAR;
  l.ledger = [];
  l.ytd = { wages: 0, rentMonths: 0, carMonths: 0 };
  l.openingCash = l.cash;
  if (l.job) l.job.startMonth = 0;
  if (l.home.kind !== "parents") l.home.startMonth = 0;
  if (l.car) l.car.startMonth = 0;

  // --- job (decided at year end; effects land in the new year)
  if (l.job && hadJob) {
    const j = l.job;
    const gj = m.jobs.find((x) => x.soc === j.soc);
    j.years++;
    l.workYears++;
    const heavyStudy = !!l.study && !TRAININGS.find((t) => t.credential === l.study?.credential)?.partTime;
    j.performance = clamp(j.performance + (l.stats.drive - 50) / 10 + (55 - j.performance) * 0.25 + rng.int(-8, 8) - (heavyStudy ? 6 : 0));
    if (j.performance < 20 && rng.chance(0.5)) {
      log(l, `You were fired from your job as ${j.title} for poor performance.`, "bad");
      bump(l, { mood: -12 });
      endJob(l);
    } else if (rng.chance(0.03)) {
      const ra = ASSUME.reemploymentWeekly * ASSUME.reemploymentWeeks;
      log(l, `Your employer had layoffs and your position as ${j.title} was cut. Florida Reemployment Assistance pays up to $${ASSUME.reemploymentWeekly}/week for ${ASSUME.reemploymentWeeks} weeks.`, "bad");
      earn(l, ra, "Florida Reemployment Assistance");
      bump(l, { mood: -10 });
      endJob(l);
    } else {
      const raise = 0.015 + (j.performance > 65 ? 0.015 : 0) + (j.performance > 80 ? 0.02 : 0);
      const cap = gj?.wage.p90 ?? j.salary * 1.5;
      j.salary = Math.round(Math.min(cap, j.salary * (1 + raise)) / 100) * 100;
      if (j.performance > 65 && rng.chance(0.25)) {
        const bonus = Math.round((j.salary * rng.range(0.03, 0.08)) / 50) * 50;
        earn(l, Math.round(bonus * 0.75), "Year-end bonus (after tax)");
        log(l, `Year-end bonus at work: ${money(bonus)} before taxes.`, "good");
      }
    }
  }

  // --- body and mind
  const aging = l.age > 75 ? -2.5 : l.age > 60 ? -1.5 : l.age > 45 ? -0.8 : l.age > 30 ? -0.3 : 0;
  bump(l, { vitality: aging + rng.int(-2, 2) - 0.5 * l.conditions.filter((c) => !ACUTE.has(c)).length });
  l.conditions = l.conditions.filter((c) => !ACUTE.has(c) || rng.chance(0.3));
  const debt = l.loans.student + l.loans.card;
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
  if (l.home.kind === "temp" && l.home.monthlyRent === 0 && rng.chance(0.5)) {
    l.home = { kind: "parents" };
    log(l, "Your friend needed the couch back. With nowhere else to go, you moved back in with your parents.", "bad");
  }

  yearEvents(l, m, rng);
  if (rng.chance(m.hurricaneAnnualProbability)) hurricane(l, m, rng);

  // --- mortality: SSA q(age) adjusted by health (adjustment is a game assumption)
  const q = (l.gender === "male" ? data.lifeTable.male : data.lifeTable.female)[Math.min(l.age, 119)] ?? 1;
  const health = (0.6 + (100 - l.stats.vitality) / 100) * Math.pow(1.12, l.conditions.filter((c) => !ACUTE.has(c)).length);
  if (rng.chance(Math.min(1, q * health))) {
    l.alive = false;
    l.causeOfDeath = causeOfDeath(rng, l);
    log(l, `${l.name} died at age ${l.age} of ${l.causeOfDeath}.`, "bad");
  }
  done(l, rng, false);
  return { life: l, ok: true, message: l.alive ? `${l.year}: you are ${l.age}.` : `Died at ${l.age}` };
}

function yearEvents(l: Life, m: GameMetro, rng: Rng) {
  const events: { p: number; run: () => void; when?: boolean }[] = [
    { p: 0.12, run: () => { l.conditions.push("Flu"); bump(l, { vitality: -4, mood: -2 }); log(l, "You came down with the flu and missed a week.", "bad"); } },
    { p: l.car?.used ? 0.14 : 0.04, when: !!l.car, run: () => { const c = rng.int(400, 1800); bill(l, c, "Car repairs"); log(l, `Your ${l.car!.name.replace(/ \(.*\)$/, "")} broke down in the Florida heat. Repair bill: ${money(c)}.`, "bad"); } },
    { p: 0.06, when: !!l.car, run: () => { const c = rng.int(160, 280); bill(l, c, "Traffic tickets"); l.record.tickets++; log(l, `Speeding ticket on the interstate: ${money(c)}.`, "bad"); } },
    { p: 0.035, when: !!l.car, run: () => { if (l.car) l.car.value = Math.round(l.car.value * 0.8); const er = insured(l) ? ASSUME.erBillInsured : ASSUME.erBillUninsured; bill(l, 1000 + er, "Car crash: deductible and medical bills"); bump(l, { vitality: -rng.int(8, 20), mood: -6 }); l.conditions.push(rng.pick(["Broken wrist", "Back injury"])); log(l, `You were in a car crash. Insurance deductible plus medical bills: ${money(1000 + er)}.`, "bad"); } },
    { p: 0.04, run: () => { bill(l, 450, "Gifts & celebrations"); bump(l, { mood: 5, charisma: 1 }); log(l, "You went to a friend's wedding (gift, outfit and travel: $450).", "good"); } },
    { p: 0.03, run: () => { bump(l, { smarts: 1 }); log(l, "You were summoned for jury duty at the county courthouse."); } },
    { p: 0.03, run: () => { bill(l, 600, "Identity theft cleanup"); log(l, "Your identity was stolen; cleaning it up cost you $600.", "bad"); } },
    { p: 0.04, run: () => { log(l, "An alligator wandered into your neighborhood retention pond. FWC sent a trapper."); } },
    { p: 0.05, run: () => { const w = rng.int(20, 500); earn(l, w, "Lottery winnings"); bump(l, { mood: 3 }); log(l, `You won ${money(w)} on a Florida Lottery scratch-off.`, "good"); } },
    { p: 0.08, when: m.slug === "tampa" || m.slug === "destin", run: () => { bump(l, { mood: -2 }); log(l, "Red tide closed the beaches for weeks; the air made everyone cough."); } },
    { p: 0.1, when: m.slug === "miami", run: () => { const c = l.car && rng.chance(0.5) ? rng.int(300, 1500) : 0; if (c) bill(l, c, "Flood damage"); log(l, `King tide flooding hit your street${c ? `; salt water damaged your car (${money(c)})` : ""}.`, c ? "bad" : "neutral"); } },
    { p: 0.05, when: !!l.job, run: () => { bump(l, { mood: -4 }); if (l.job) l.job.performance = clamp(l.job.performance - 8); log(l, "Your new manager is a nightmare. Work got stressful.", "bad"); } },
    { p: 0.04, when: l.age < 40, run: () => { bump(l, { mood: 4 }); log(l, "You adopted a dog from the county shelter.", "good"); } },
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
  const r = rng.next();
  if (r < 0.7) {
    const c = rng.int(300, 900);
    bill(l, c, "Hurricane costs");
    bump(l, { mood: -4 });
    log(l, `Hurricane ${name} brushed ${m.name}. Days without power, spoiled food, generator gas: ${money(c)}.`, "bad");
  } else if (r < 0.95) {
    const c = rng.int(1500, 4000);
    bill(l, c, "Hurricane costs");
    bump(l, { mood: -8, vitality: -2 });
    log(l, `Hurricane ${name} made landfall near ${m.name}. You evacuated; storm damage and hotels cost ${money(c)}.`, "bad");
  } else {
    const c = rng.int(6000, 15000);
    bill(l, c, "Hurricane damage");
    bump(l, { mood: -15, vitality: -5 });
    if (l.job && rng.chance(0.25)) {
      log(l, `Your workplace was destroyed and you lost your job as ${l.job.title}.`, "bad");
      endJob(l);
    }
    log(l, `Major Hurricane ${name} hit ${m.name} directly. Your home was badly damaged; you lost ${money(c)} in belongings and repairs.`, "bad");
  }
}
