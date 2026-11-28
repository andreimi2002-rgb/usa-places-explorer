/**
 * Engine core: constants, game assumptions, the ledger, inflation-adjusted prices, time and shared helpers.
 * Every system module (career, housing, vehicles, …) builds on these.
 */
import { Rng } from "./rng";
import type { GameData, GameMetro, LedgerLine, Life, LineKind, LogEntry, Stats } from "./types";

export const START_YEAR = 2026;
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Game assumptions (not sourced). Dollar amounts are 2026 dollars; they grow with inflation via `px`. */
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
  /** Savings earn about 80% of the 3-month T-bill rate of the year (high-yield savings track T-bills). */
  savingsRateShare: 0.8,
  savingsChecking: 1000, // kept in checking, earns nothing
  aggressiveBuffer: 1500,
  activityCost: { free: 0, low: 15, medium: 75, high: 160 } as const,
  nationalParkEntry: 35,
  gasPerKm: 0.12,
  busTrip: 6,
  rideSharePerKm: 1.1,
  rentalCarPerDay: 75,
  lodgingPerNight: 180,
  movingCost: 2000,
  motelMonthly: 1800,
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
  reemploymentWeekly: 275, // Florida Reemployment Assistance maximum weekly benefit (real; fixed in law, not indexed)
  reemploymentWeeks: 12,
  carFees: 400,
  youngDriverInsurance: 1.5,
  gigCarRange: [3000, 6000] as const,
  gigBikeRange: [1200, 2500] as const,
  gameExtras: 30,
  funeral: 8000, // typical funeral, split among the children
  /** Weekly hours: 168 minus sleep (56) and meals, chores, hygiene (25). */
  weeklyFreeHours: 87,
  workHours: 40,
  commuteHours: 4.5, // ~27 minutes each way
  hoursPerBlock: 14,
  maxBlocks: 6,
} as const;

export const UNIVERSITY: Record<string, string> = {
  jacksonville: "University of North Florida",
  orlando: "University of Central Florida",
  miami: "Florida International University",
  tampa: "University of South Florida",
  destin: "University of West Florida",
  tallahassee: "Florida State University",
};
export const COLLEGE: Record<string, string> = {
  jacksonville: "Florida State College at Jacksonville",
  orlando: "Valencia College",
  miami: "Miami Dade College",
  tampa: "Hillsborough College",
  destin: "Northwest Florida State College",
  tallahassee: "Tallahassee State College",
};
export const COASTAL = new Set(["jacksonville", "miami", "tampa", "destin"]);
export const ACUTE = new Set(["Flu", "Sprained ankle", "Broken wrist", "Back injury", "Bad sunburn"]);

export type Result = { life: Life; ok: boolean; message: string };

// ------------------------------------------------------------------ formatting
export const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
export const fmtMoney = (n: number) => {
  const a = Math.abs(n);
  const cents = a < 1000 && Math.round(a * 100) % 100 !== 0;
  return `${n < 0 ? "−" : ""}$${cents ? a.toFixed(2) : Math.round(a).toLocaleString("en-US")}`;
};
export const fmtPct = (r: number) => `${Math.round(r * 1000) / 10}%`;

// ------------------------------------------------------------------ prices over time
/** A 2026-dollar amount in this year's prices (inflation since 2026). */
export const px = (l: Life, n: number) => Math.round(n * l.economy.price * 100) / 100;
/** A 2026 wage in this year's wages. */
export const wx = (l: Life, n: number) => Math.round(n * l.economy.wage);

// ------------------------------------------------------------------ state helpers
export function clone(l: Life): Life {
  return JSON.parse(JSON.stringify(l)) as Life;
}
export function log(l: Life, text: string, tone: LogEntry["tone"] = "neutral") {
  l.log.push({ year: l.year, age: l.age, text, tone });
  if (l.log.length > 800) l.log.splice(0, l.log.length - 800);
}
export function bump(l: Life, s: Partial<Stats>) {
  for (const [k, v] of Object.entries(s) as [keyof Stats, number][]) l.stats[k] = Math.round(clamp(l.stats[k] + v));
}
export function addLine(lines: LedgerLine[], label: string, amount: number, kind: LineKind) {
  const a = Math.round(amount);
  if (!a) return;
  const ex = lines.find((x) => x.label === label && x.kind === kind);
  if (ex) ex.amount += a;
  else lines.push({ label, amount: a, kind });
}
/** Pay for something you chose (the caller has checked the cash). */
export function spend(l: Life, amount: number, label: string) {
  l.cash = Math.round(l.cash - amount);
  addLine(l.ledger, label, amount, "expense");
}
/** Pay a bill you can't avoid: if cash runs out, the rest goes on a credit card. */
export function bill(l: Life, amount: number, label: string) {
  spend(l, amount, label);
  if (l.cash < 0) {
    l.loans.card += -l.cash;
    addLine(l.ledger, "Borrowed on credit card", -l.cash, "financing");
    l.cash = 0;
  }
}
export function earn(l: Life, amount: number, label: string) {
  l.cash = Math.round(l.cash + amount);
  addLine(l.ledger, label, amount, "income");
}
/** Current month of the game year (0–11). */
export function monthOf(l: Life) {
  return Math.min(11, Math.floor(l.month));
}
export function metroOf(data: GameData, l: Life): GameMetro {
  return data.metros.find((m) => m.slug === l.metro) ?? data.metros[0]!;
}
export const insured = (l: Life) => !!l.job;
export function totalDebt(l: Life) {
  return l.loans.student + l.loans.card + (l.car?.loan ?? 0);
}
export function netWorth(l: Life) {
  return l.cash - l.loans.student - l.loans.card + (l.car ? l.car.value - l.car.loan : 0);
}
export function fail(l: Life, message: string): Result {
  return { life: l, ok: false, message };
}
export function act(l: Life, message: string, tone: LogEntry["tone"] = "neutral"): Result {
  log(l, message, tone);
  return { life: l, ok: true, message };
}
/** Why an action can't be done right now (or null): life over, a decision waiting, no free time, not enough cash. */
export function blocked(l: Life, cost: number, usesAction = true): string | null {
  if (!l.alive) return "This life is over.";
  if (l.pending) return `Decide first: ${l.pending.title}`;
  if (usesAction && l.actionsLeft <= 0) return "No free time left this year — age up.";
  if (cost > 0 && l.cash < cost) return `Needs ${fmtMoney(cost)} (you have ${fmtMoney(l.cash)}).`;
  return null;
}
/** Clone + seeded RNG for an action; the caller must call `done` to persist RNG state. */
export function begin(life: Life, needsAction = true): { l: Life; rng: Rng; err?: string } {
  const l = clone(life);
  const err = blocked(l, 0, needsAction);
  return { l, rng: new Rng(l.rngState), ...(err ? { err } : {}) };
}
export function done(l: Life, rng: Rng, usesAction = true) {
  l.rngState = rng.state;
  if (usesAction) {
    l.actionsLeft--;
    l.month = Math.min(11.99, l.month + 12 / Math.max(1, l.actionsTotal));
  }
}

// ------------------------------------------------------------------ time
/** Free-time blocks per year from weekly hours left after sleep, chores, work, commute and school (≈14 h/week each). */
export function freeTimeBlocks(l: Life): number {
  let h: number = ASSUME.weeklyFreeHours;
  if (l.job) h -= ASSUME.workHours + ASSUME.commuteHours;
  if (l.study) h -= l.study.label.startsWith("Retake") ? 4 : l.study.partTime ? 10 : 30;
  return clamp(Math.round(h / ASSUME.hoursPerBlock), 1, ASSUME.maxBlocks);
}
export function timeBreakdown(l: Life): string {
  const parts = [l.job ? `work ${ASSUME.workHours} h + commute ${ASSUME.commuteHours} h` : null, l.study ? `${l.study.label.startsWith("Retake") ? "exam prep 4" : l.study.partTime ? "training 10" : "school 30"} h` : null].filter(Boolean);
  return parts.length ? `${parts.join(", ")} a week` : "no job or school";
}
/** After a commitment changes mid-year (new job, school), rescale the free time left for the rest of the year. */
export function recomputeTime(l: Life) {
  const total = freeTimeBlocks(l);
  if (total === l.actionsTotal) return;
  l.actionsTotal = total;
  l.actionsLeft = Math.max(0, Math.floor(total * ((12 - l.month) / 12) + 1e-9));
}
