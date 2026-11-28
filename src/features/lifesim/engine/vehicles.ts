/** Vehicles system: buying (cash or loan, FL sales tax, trade-in), running costs, depreciation, selling. */
import { ASSUME, act, begin, bill, blocked, bump, done, earn, fail, fmtMoney, fmtPct, monthOf, px, spend, type Result } from "./core";
import type { GameData, Life } from "./types";

/** Insurance (young drivers and DUI records pay more), gas and upkeep for a full year, in this year's prices. */
export function carRunningYear(data: GameData, l: Life) {
  if (!l.car) return 0;
  const rc = data.carRunningCosts[l.car.class];
  return px(l, rc.insurance * (l.age < 25 ? ASSUME.youngDriverInsurance : 1) * (l.record.arrests ? 1.6 : 1) + rc.fuel);
}
export function endCar(data: GameData, l: Life) {
  if (!l.car) return;
  const months = Math.max(0, monthOf(l) - l.car.startMonth);
  if (months) bill(l, (carRunningYear(data, l) * months) / 12, "Car insurance, gas & upkeep (previous car)");
  l.ytd.carMonths += months;
  l.car = null;
}
export function carQuote(data: GameData, l: Life, id: string) {
  const c = data.cars.find((x) => x.id === id)!;
  const price = Math.round(px(l, c.price));
  const total = Math.round(price * (1 + data.taxes.florida.stateSalesTaxRate) + px(l, ASSUME.carFees));
  const tradeIn = l.car ? l.car.value - l.car.loan : 0; // negative equity rolls into the new loan
  const down = Math.max(0, Math.round(total * 0.1) - Math.max(0, tradeIn));
  const principal = Math.max(0, total - tradeIn - down);
  const r = ASSUME.carLoanRate[l.difficulty] / 12;
  const monthly = principal > 0 ? (principal * r) / (1 - Math.pow(1 + r, -60)) : 0;
  const rc = data.carRunningCosts[c.class];
  return { car: c, price, total, tradeIn, down, principal, monthly: Math.round(monthly), cashNeeded: Math.max(0, total - tradeIn), yearlyRunning: Math.round(px(l, rc.insurance * (l.age < 25 ? ASSUME.youngDriverInsurance : 1) + rc.fuel)) };
}
export function carCheck(data: GameData, l: Life, id: string, financed: boolean): string | null {
  const q = carQuote(data, l, id);
  if (financed) {
    if (!l.job) return "Lenders want proof of income — get a job or pay cash";
    if (q.monthly * 12 > l.job.salary * 0.2) return `Loan denied: ${fmtMoney(q.monthly)}/month is too much for your income`;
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
  endCar(data, l);
  spend(l, financed ? q.down : q.cashNeeded, "Car purchase");
  l.car = {
    id: q.car.id, name: q.car.name, class: q.car.class, value: q.price, used: q.car.kind === "used", boughtYear: l.year, startMonth: monthOf(l),
    loan: financed ? q.principal : 0, annualPayment: financed ? q.monthly * 12 : 0,
  };
  bump(l, { mood: q.car.class === "sports" || q.car.class === "luxury" ? 10 : 6 });
  done(l, rng);
  return act(l, `You bought a ${q.car.name}${old ? `, trading in your ${old}` : ""}. ${financed ? `Financed: ${fmtMoney(q.down)} down, ${fmtMoney(q.monthly)}/month for 60 months.` : `Paid ${fmtMoney(q.cashNeeded)} including ${fmtPct(data.taxes.florida.stateSalesTaxRate)} sales tax and fees.`}`, "good");
}
export function sellCar(data: GameData, life: Life): Result {
  const { l, rng, err } = begin(life, false);
  if (err) return fail(l, err);
  if (!l.car) return fail(l, "You don't have a car.");
  const net = l.car.value - l.car.loan;
  if (net < 0 && l.cash < -net) return fail(l, `You owe ${fmtMoney(l.car.loan)} but it is only worth ${fmtMoney(l.car.value)}. You need ${fmtMoney(-net)} to sell it.`);
  const name = l.car.name;
  endCar(data, l);
  if (net >= 0) earn(l, net, "Car sale (after paying off the loan)");
  else spend(l, -net, "Car sale: rest of the loan");
  done(l, rng, false);
  return act(l, net >= 0 ? `You sold your ${name}; ${fmtMoney(net)} to you after paying off any loan.` : `You sold your ${name} and paid ${fmtMoney(-net)} to cover the rest of the loan.`);
}
