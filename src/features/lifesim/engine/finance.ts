/**
 * Money system: closing the year into a statement. Wages and rent count from their start month; taxes use the
 * IRS 2026 tables indexed to inflation; loans accrue interest; minimum payments; lifestyle; borrowing; extra
 * payments by policy. Statement invariant: opening + lines = closing (tested).
 */
import { ASSUME, act, addLine, clone, fmtMoney, log, metroOf, netWorth, px, type Result } from "./core";
import { takeHomePay } from "./tax";
import type { GameData, LedgerLine, Life, Lifestyle, Repayment, Statement } from "./types";
import { carRunningYear } from "./vehicles";

function amortized(balance: number, rate: number, years: number) {
  return balance <= 0 ? 0 : (balance * rate) / (1 - Math.pow(1 + rate, -years));
}

/** Federal tax and FICA with brackets indexed to inflation since 2026 (as the IRS indexes them each year). */
export function yearTaxes(data: GameData, l: Life, wages: number, otherIncome = 0) {
  const p = l.economy.price;
  const t = takeHomePay(wages / p, data.taxes);
  const all = takeHomePay((wages + otherIncome) / p, data.taxes);
  return { federal: Math.round(all.federalIncomeTax * p), fica: Math.round((t.socialSecurity + t.medicare) * p) };
}

export function settleYear(data: GameData, l: Life): Statement {
  const m = metroOf(data, l);
  const lines: LedgerLine[] = l.ledger.map((x) => ({ ...x }));
  const cf = l.difficulty === "relaxed" ? ASSUME.relaxedCostFactor : 1;

  // income and taxes
  const jobMonths = l.job ? 12 - l.job.startMonth : 0;
  const currentWages = l.job ? Math.round((l.job.salary * jobMonths) / 12) : 0;
  const gross = l.ytd.wages + currentWages;
  if (l.ytd.wages) addLine(lines, "Wages from earlier jobs this year", l.ytd.wages, "income");
  if (l.job) addLine(lines, `Wages: ${l.job.title} at ${l.job.employer} (${jobMonths} mo)`, currentWages, "income");
  if (l.retirementIncome) addLine(lines, "Social Security benefits", l.retirementIncome, "income");
  const savingsRate = (l.economy.tbill ?? 0.03) * ASSUME.savingsRateShare;
  const savingsInterest = Math.round(Math.max(0, l.openingCash - px(l, ASSUME.savingsChecking)) * Math.max(0, savingsRate));
  addLine(lines, `Savings interest (${(savingsRate * 100).toFixed(1)}%)`, savingsInterest, "income");
  const tx = yearTaxes(data, l, gross, savingsInterest);
  addLine(lines, "Federal income tax", tx.federal, "tax");
  addLine(lines, "Social Security & Medicare (FICA)", tx.fica, "tax");
  const taxes = tx.federal + tx.fica;
  l.cash += gross + l.retirementIncome + savingsInterest - taxes;

  // housing, needs, transport
  const h = l.home;
  const homeMonths = h.kind === "parents" ? 0 : 12 - h.startMonth;
  const rent = h.kind === "parents" ? 0 : h.monthlyRent * homeMonths;
  if (rent) addLine(lines, h.kind === "temp" ? `${h.label} (${homeMonths} mo)` : `Rent (${homeMonths} mo)`, rent, "expense");
  const rentMonths = Math.min(12, l.ytd.rentMonths + homeMonths);
  const needsBase = ((ASSUME.needsWithParents * (12 - rentMonths) + ASSUME.needsRenting * rentMonths) / 12) * m.costIndex * cf;
  // employer health coverage lowers out-of-pocket costs, at most by a quarter of your basic needs
  const healthSaving = l.job ? Math.min((ASSUME.employerHealthSaving * jobMonths) / 12, needsBase * 0.25) : 0;
  const needs = Math.round(px(l, needsBase - healthSaving));
  addLine(lines, "Needs: food, phone, clothes, health", needs, "expense");
  const carMonths = Math.min(12, l.ytd.carMonths + (l.car ? 12 - l.car.startMonth : 0));
  const transitBase = (ASSUME.noCarTransportWithParents * (12 - rentMonths) + ASSUME.noCarTransport * rentMonths) / 12;
  const transit = Math.round(px(l, ((transitBase * (12 - carMonths)) / 12) * m.costIndex * cf));
  addLine(lines, "Transport without a car: bus & rides", transit, "expense");
  let recurring = 0;
  for (const r of l.recurring) {
    const amt = Math.round(px(l, r.amount));
    addLine(lines, r.label, amt, "expense");
    recurring += amt;
  }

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
  l.cash -= rent + needs + transit + recurring + carRun + carPay + tuition;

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
  const left = gross + l.retirementIncome + savingsInterest - taxes - rent - needs - transit - recurring - carRun - carPay - tuition - minStudent - minCard;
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
    log(l, `You came up ${fmtMoney(short)} short this year and borrowed to cover it.`, "bad");
  }

  // extra payments by policy (highest rate first)
  const monthlyCosts = (rent + needs + transit + recurring + carRun + carPay) / 12;
  const buffer = l.repayment === "aggressive" ? px(l, ASSUME.aggressiveBuffer) : l.repayment === "balanced" ? Math.max(px(l, ASSUME.aggressiveBuffer), monthlyCosts * ASSUME.emergencyFundMonths) : Infinity;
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
    netWorth: Math.round(netWorth(l)),
    economy: { inflation: l.economy.inflation, unemployment: l.economy.unemployment, like: l.economy.like },
  };
}

/** What the rest of this year will look like if nothing else happens (no random events). */
export function previewYear(data: GameData, life: Life): Statement {
  return settleYear(data, clone(life));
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
