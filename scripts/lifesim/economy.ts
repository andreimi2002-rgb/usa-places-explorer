/**
 * Life sim economy: real U.S. annual history used to drive future game years (block bootstrap of real years).
 *  - CPI-U (CPIAUCSL), unemployment rate (UNRATE), 30-year mortgage rate (MORTGAGE30US) from FRED (St. Louis Fed), public CSV.
 *  - S&P 500 total return, 3-month T-bill, 10-year Treasury, home price return from Prof. Aswath Damodaran's
 *    "Historical Returns on Stocks, Bonds and Bills" table (NYU Stern), publicly posted.
 * Output: seed/lifesim/economy.json — one record per year where every series exists.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { SEED_DIR, USER_AGENT, writeJson } from "../ingest/lib";

const FRED = (id: string) => `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`;
const DAMODARAN = "https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/histret.html";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function get(url: string): Promise<string> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { headers: { "user-agent": USER_AGENT } });
    if (r.ok) return Buffer.from(await r.arrayBuffer()).toString("latin1");
    await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
  }
  throw new Error(`failed ${url}`);
}

/** Annual averages of a FRED series (CSV: date,value). */
function annual(csv: string): Map<number, number> {
  const sums = new Map<number, { s: number; n: number }>();
  for (const line of csv.trim().split(/\r?\n/).slice(1)) {
    const [date, v] = line.split(",");
    const x = Number(v);
    if (!date || !v || v.trim() === "" || v === "." || !Number.isFinite(x)) continue;
    const y = Number(date.slice(0, 4));
    const a = sums.get(y) ?? { s: 0, n: 0 };
    a.s += x;
    a.n++;
    sums.set(y, a);
  }
  return new Map([...sums].filter(([, a]) => a.n >= 12 || a.n >= 50).map(([y, a]) => [y, a.s / a.n]));
}

async function main() {
  const [cpiCsv, unCsv, mortCsv, tbCsv, html] = [await get(FRED("CPIAUCSL")), await get(FRED("UNRATE")), await get(FRED("MORTGAGE30US")), await get(FRED("TB3MS")), await get(DAMODARAN)];
  const cpi = annual(cpiCsv);
  const un = annual(unCsv);
  const mort = annual(mortCsv);

  const rows = [...html.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => [...m[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1]!.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()));
  const header = rows.find((r) => r[0] === "Year")!;
  const col = (re: RegExp) => header.findIndex((h) => re.test(h));
  const cStocks = col(/^S&amp;P 500 \(includes dividends\)$/);
  const cBill = col(/^3-month T\.Bill$/);
  const cBond = col(/^US T\. Bond \(10-year\)$/);
  const cHome = col(/^Real Estate$/);
  if ([cStocks, cBill, cBond, cHome].some((c) => c < 0)) throw new Error(`Damodaran columns not found: ${header.join(" | ")}`);
  const pct = (s: string | undefined) => Number((s ?? "").replace(/[%,\s]/g, "")) / 100;
  const markets = new Map(rows.filter((r) => /^(19|20)\d\d$/.test(r[0] ?? "")).map((r) => [Number(r[0]), { stocks: pct(r[cStocks]), tbill: pct(r[cBill]), bond10: pct(r[cBond]), homePrices: pct(r[cHome]) }]));

  const years: { year: number; inflation: number; unemployment: number; mortgage30: number; stocks: number; tbill: number; bond10: number; homePrices: number }[] = [];
  for (let y = 1950; y <= 2030; y++) {
    const c = cpi.get(y);
    const c0 = cpi.get(y - 1);
    const mk = markets.get(y);
    const u = un.get(y);
    const mo = mort.get(y);
    if (!c || !c0 || !mk || u === undefined || mo === undefined) continue;
    const r = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
    years.push({ year: y, inflation: r(c / c0 - 1), unemployment: r(u / 100), mortgage30: r(mo / 100), stocks: r(mk.stocks), tbill: r(mk.tbill), bond10: r(mk.bond10), homePrices: r(mk.homePrices) });
  }
  console.log(`${years.length} complete years: ${years[0]?.year}–${years.at(-1)?.year}`);
  const avg = (k: "inflation" | "stocks" | "unemployment") => Math.round((years.reduce((s, y) => s + y[k], 0) / years.length) * 1000) / 10;
  console.log(`average inflation ${avg("inflation")}%, stocks ${avg("stocks")}%, unemployment ${avg("unemployment")}%`);
  const latest = [...cpi.keys()].sort().at(-1)!;
  // the starting year (2026): latest monthly readings
  const monthly = (csv: string) => csv.trim().split(/\r?\n/).slice(1).map((l) => l.split(",")).filter(([, v]) => v !== undefined && v.trim() !== "" && v !== "." && Number.isFinite(Number(v))).map(([d, v]) => ({ date: d!, v: Number(v) }));
  const cpiM = monthly(cpiCsv);
  const lastCpi = cpiM.at(-1)!;
  // 12 months earlier, or the nearest published month (October 2025 CPI was never collected: federal shutdown)
  const target = new Date(`${Number(lastCpi.date.slice(0, 4)) - 1}${lastCpi.date.slice(4)}T00:00:00Z`).getTime();
  const yearAgo = [...cpiM].sort((a, b) => Math.abs(new Date(`${a.date}T00:00:00Z`).getTime() - target) - Math.abs(new Date(`${b.date}T00:00:00Z`).getTime() - target))[0]!;
  const current = {
    asOf: lastCpi.date,
    inflation: Math.round((lastCpi.v / yearAgo.v - 1) * 10000) / 10000,
    unemployment: Math.round(monthly(unCsv).at(-1)!.v * 100) / 10000,
    mortgage30: Math.round(monthly(mortCsv).at(-1)!.v * 100) / 10000,
    tbill: Math.round(monthly(tbCsv).at(-1)!.v * 100) / 10000,
  };
  console.log(`current (${current.asOf}): inflation ${(current.inflation * 100).toFixed(1)}%, unemployment ${(current.unemployment * 100).toFixed(1)}%, mortgage ${(current.mortgage30 * 100).toFixed(2)}%`);
  writeJson(path.join(SEED_DIR, "lifesim", "economy.json"), {
    source: {
      fred: { title: "FRED, Federal Reserve Bank of St. Louis: CPIAUCSL, UNRATE, MORTGAGE30US, TB3MS (annual averages of monthly/weekly data)", url: "https://fred.stlouisfed.org/", checksumSha256: sha(cpiCsv + unCsv + mortCsv), latestCpiYear: latest },
      damodaran: { title: "Historical Returns on Stocks, Bonds and Bills (Aswath Damodaran, NYU Stern)", url: DAMODARAN, checksumSha256: sha(html), note: "Publicly posted data; used for personal, non-commercial research. Home prices = Damodaran's real estate series." },
      method: "Each game year after 2026 replays the economy of a real historical year; years run in sequence from a random start (block bootstrap), so recessions and booms keep their real shape.",
    },
    current,
    years,
  });
  console.log("wrote seed/lifesim/economy.json");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
