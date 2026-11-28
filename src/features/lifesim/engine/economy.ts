/**
 * Economy over time. 2026 uses the latest real readings (FRED). Every later year replays a real historical
 * year (1971–2023: inflation, unemployment, mortgage rates, stock and home-price returns), in sequence from a
 * random start, jumping to a new random start about once every 8 years (block bootstrap). Recessions, booms and
 * inflation spikes keep their real shape and order.
 */
import type { Rng } from "./rng";
import type { EconomyState, GameData, Life } from "./types";

export function initialEconomy(data: GameData): EconomyState {
  const c = data.economy.current;
  return { price: 1, wage: 1, like: null, inflation: c.inflation, unemployment: c.unemployment, mortgage30: c.mortgage30, tbill: c.tbill, stocks: 0, homePrices: 0 };
}

/** Move the economy to the next year. Wages track inflation plus ~0.8% real growth (long-run U.S. average, estimate). */
export function advanceEconomy(data: GameData, l: Life, rng: Rng) {
  const ys = data.economy.years;
  let i = l.economy.like === null ? -1 : ys.findIndex((y) => y.year === l.economy.like);
  if (i < 0 || i + 1 >= ys.length || rng.chance(1 / 8)) i = rng.int(0, ys.length - 1);
  else i++;
  const y = ys[i]!;
  l.economy = {
    price: l.economy.price * (1 + y.inflation),
    wage: l.economy.wage * (1 + y.inflation * 0.95 + 0.008),
    like: y.year,
    inflation: y.inflation,
    unemployment: y.unemployment,
    mortgage30: y.mortgage30,
    tbill: y.tbill,
    stocks: y.stocks,
    homePrices: y.homePrices,
  };
}

export function economyHeadline(e: EconomyState): string {
  const f = (x: number) => `${(x * 100).toFixed(1)}%`;
  return `Inflation ${f(e.inflation)} · unemployment ${f(e.unemployment)} · mortgages ${f(e.mortgage30)}${e.like ? ` · an economy like ${e.like}` : ""}`;
}
