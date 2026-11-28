/** Career system: requirements, hiring, raises, layoffs (tied to the economy), side gigs, retirement. */
import { CREDENTIAL_LABELS, JOB_REQUIREMENTS } from "./careers";
import { ASSUME, MONTHS, act, begin, bump, clamp, done, earn, fail, fmtMoney, log, metroOf, monthOf, recomputeTime, wx, type Result } from "./core";
import type { Rng } from "./rng";
import type { GameData, GameJob, GameMetro, Life } from "./types";
import { EDUCATION_LABELS } from "./types";

/** Leave the current job mid-year: wages earned so far this year are kept for the year-end statement. */
export function endJob(l: Life) {
  if (!l.job) return;
  const months = Math.max(0, monthOf(l) - l.job.startMonth);
  l.ytd.wages += Math.round((l.job.salary * months) / 12);
  l.job = null;
  recomputeTime(l);
}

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
  const slack = (l.economy.unemployment - 0.05) * 2; // harder to get hired in a weak job market
  const odds = clamp((l.difficulty === "relaxed" ? 0.65 : 0.55) + (l.stats.charisma - 50) / 200 + (l.stats.smarts - 50) / 300 + Math.min(0.15, (l.workYears - j.experienceYears) * 0.02) + (req ? 0.1 : 0) - competitive - slack - l.record.arrests * 0.1, 0.05, 0.95);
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
  // offer: entry near p10–p25, experienced near p50–p75 (real wage distribution of this metro, grown with wages since 2026)
  const exp = Math.min(1, l.workYears / 12);
  const lo = j.wage.p10 + (j.wage.p50 - j.wage.p10) * exp;
  const hi = j.wage.p25 + (j.wage.p75 - j.wage.p25) * exp;
  const salary = Math.round(wx(l, rng.range(lo, hi)) / 100) * 100;
  if (l.job) {
    log(l, `You quit your job as ${l.job.title} at ${l.job.employer}.`);
    endJob(l);
  }
  const m = metroOf(data, l);
  const fits = m.employers.filter((e) => e.groups.includes(j.soc.slice(0, 2)));
  const employer = fits.length ? rng.pick(fits).name : "a local employer";
  l.job = { soc: j.soc, title: j.title, employer, salary, years: 0, performance: 55, startMonth: start };
  done(l, rng);
  recomputeTime(l);
  bump(l, { mood: 6 });
  return act(l, `Hired! You are now a ${j.title} at ${employer}, earning ${fmtMoney(salary)} a year starting in ${MONTHS[start]} (local median for this job: ${fmtMoney(wx(l, j.wage.p50))}).`, "good");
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
  const p = clamp(0.15 + (l.job.performance - 50) / 80 + (l.stats.charisma - 50) / 200 - Math.max(0, l.economy.unemployment - 0.06) * 3, 0.05, 0.85);
  done(l, rng);
  if (rng.chance(p)) {
    const pct = rng.int(3, 8);
    l.job.salary = Math.round((l.job.salary * (1 + pct / 100)) / 100) * 100;
    bump(l, { mood: 5 });
    return act(l, `You asked for a raise and got ${pct}%. New salary: ${fmtMoney(l.job.salary)}.`, "good");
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
  const gross = wx(l, rng.int(lo, hi));
  const net = Math.round(gross * 0.8);
  earn(l, net, "Side gigs (after self-employment tax)");
  bump(l, { vitality: -2, mood: -1, drive: 1 });
  if (drive && l.car) l.car.value = Math.max(500, l.car.value - 600);
  done(l, rng);
  const what = drive ? "You drove for Uber and DoorDash on nights and weekends" : l.car ? "You delivered for DoorDash (Uber requires drivers to be 21)" : "You delivered for DoorDash on an e-bike";
  return act(l, `${what}: ${fmtMoney(gross)} earned, ${fmtMoney(net)} after self-employment taxes.`, "good");
}

export function retire(life: Life): Result {
  const { l, rng, err } = begin(life, false);
  if (err) return fail(l, err);
  if (l.age < 62) return fail(l, "Social Security retirement benefits start at 62.");
  const base = Math.min(wx(l, 48000), 0.42 * (l.job?.salary ?? wx(l, 30000)));
  const factor = l.age >= 67 ? 1 : 0.7 + (l.age - 62) * 0.06;
  l.retirementIncome = Math.round((base * factor) / 12) * 12;
  if (l.job) log(l, `You retired from your job as ${l.job.title}.`);
  endJob(l);
  done(l, rng, false);
  return act(l, `You claimed Social Security at ${l.age}: about ${fmtMoney(l.retirementIncome)} a year (game estimate).`, "good");
}

/** Year-end review: performance, firing, layoffs (more likely when unemployment is high), raises tied to inflation, bonuses. */
export function jobYear(l: Life, m: GameMetro, rng: Rng, heavyStudy: boolean) {
  if (!l.job) return;
  const j = l.job;
  const gj = m.jobs.find((x) => x.soc === j.soc);
  j.years++;
  l.workYears++;
  j.performance = clamp(j.performance + (l.stats.drive - 50) / 10 + (55 - j.performance) * 0.25 + rng.int(-8, 8) - (heavyStudy ? 6 : 0));
  if (j.performance < 20 && rng.chance(0.5)) {
    log(l, `You were fired from your job as ${j.title} for poor performance.`, "bad");
    bump(l, { mood: -12 });
    endJob(l);
    return;
  }
  if (rng.chance(0.03 * (l.economy.unemployment / 0.055))) {
    const ra = ASSUME.reemploymentWeekly * ASSUME.reemploymentWeeks;
    log(l, `Your employer had layoffs${l.economy.unemployment > 0.065 ? " as the economy slowed" : ""} and your position as ${j.title} was cut. Florida Reemployment Assistance pays up to $${ASSUME.reemploymentWeekly}/week for ${ASSUME.reemploymentWeeks} weeks.`, "bad");
    earn(l, ra, "Florida Reemployment Assistance");
    bump(l, { mood: -10 });
    endJob(l);
    return;
  }
  // cost-of-living adjustment plus merit; real pay grows ~1–3.5% a year with experience (U.S. age-earnings profiles)
  const merit = j.performance > 80 ? 0.035 : j.performance > 65 ? 0.02 : 0.01;
  const raise = Math.max(0, l.economy.inflation) + merit * (l.age < 45 ? 1 : 0.5);
  const cap = wx(l, gj?.wage.p90 ?? j.salary * 1.5);
  j.salary = Math.round(Math.min(cap, j.salary * (1 + raise)) / 100) * 100;
  if (j.performance > 65 && rng.chance(0.25)) {
    const bonus = Math.round((j.salary * rng.range(0.03, 0.08)) / 50) * 50;
    earn(l, Math.round(bonus * 0.75), "Year-end bonus (after tax)");
    log(l, `Year-end bonus at work: ${fmtMoney(bonus)} before taxes.`, "good");
  }
}
