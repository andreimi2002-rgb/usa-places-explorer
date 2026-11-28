/**
 * Events with choices, written as data (seed/lifesim/events.json). Each event has conditions, a weight, text and
 * choices; each choice has one or more outcomes (with odds that can depend on a stat) and effects. Effects can
 * schedule follow-up events years later (delayed consequences). Events with weight 0 only happen when scheduled.
 */
import { endJob } from "./career";
import { COASTAL, COLLEGE, UNIVERSITY, begin, bill, bump, clamp, done, earn, fail, fmtMoney, log, metroOf, px, spend, type Result } from "./core";
import { endHome } from "./housing";
import { ageOf, firstName, personByRole } from "./people";
import type { Rng } from "./rng";
import type { Cond, Effects, GameData, GameEvent, Life } from "./types";

export function checkCond(data: GameData, l: Life, c: Cond | undefined): boolean {
  if (!c) return true;
  if (c.minAge !== undefined && l.age < c.minAge) return false;
  if (c.maxAge !== undefined && l.age > c.maxAge) return false;
  if (c.metros && !c.metros.includes(l.metro)) return false;
  if (c.coastal !== undefined && COASTAL.has(l.metro) !== c.coastal) return false;
  if (c.hasJob !== undefined && !!l.job !== c.hasJob) return false;
  if (c.hasCar !== undefined && !!l.car !== c.hasCar) return false;
  if (c.home && !c.home.includes(l.home.kind)) return false;
  if (c.roommate !== undefined && (l.home.kind === "rent" && !!l.home.roommate) !== c.roommate) return false;
  if (c.studying !== undefined && !!l.study !== c.studying) return false;
  if (c.flags && !c.flags.every((f) => l.flags.includes(f))) return false;
  if (c.notFlags && c.notFlags.some((f) => l.flags.includes(f))) return false;
  if (c.minCash !== undefined && l.cash < px(l, c.minCash)) return false;
  if (c.jobGroups && !(l.job && c.jobGroups.includes(l.job.soc.slice(0, 2)))) return false;
  if (c.minWorkYears !== undefined && l.workYears < c.minWorkYears) return false;
  if (c.minPerformance !== undefined && !(l.job && l.job.performance >= c.minPerformance)) return false;
  if (c.lifestyle && !c.lifestyle.includes(l.lifestyle)) return false;
  if (c.minUnemployment !== undefined && l.economy.unemployment < c.minUnemployment) return false;
  if (c.minStat) for (const [k, v] of Object.entries(c.minStat)) if (l.stats[k as keyof Life["stats"]] < v) return false;
  if (c.maxStat) for (const [k, v] of Object.entries(c.maxStat)) if (l.stats[k as keyof Life["stats"]] > v) return false;
  if (c.person) {
    const p = personByRole(l, c.person.role);
    if (!p) return false;
    if (c.person.alive !== undefined && p.alive !== c.person.alive) return false;
    if (c.person.minAge !== undefined && ageOf(l, p) < c.person.minAge) return false;
  }
  return true;
}

/** Fill {placeholders} with the player's world. */
export function render(data: GameData, l: Life, text: string): string {
  const m = metroOf(data, l);
  const name = (r: "mother" | "father" | "sibling") => {
    const p = personByRole(l, r);
    return p ? firstName(p) : r === "sibling" ? "your cousin" : `your ${r}`;
  };
  return text
    .replaceAll("{first}", l.name.split(" ")[0] ?? l.name)
    .replaceAll("{city}", m.name)
    .replaceAll("{mother}", name("mother"))
    .replaceAll("{father}", name("father"))
    .replaceAll("{sibling}", name("sibling"))
    .replaceAll("{employer}", l.job?.employer ?? "work")
    .replaceAll("{job}", l.job?.title.toLowerCase() ?? "job")
    .replaceAll("{car}", l.car?.name.replace(/ \(.*\)$/, "") ?? "car")
    .replaceAll("{college}", COLLEGE[l.metro] ?? "the local college")
    .replaceAll("{university}", UNIVERSITY[l.metro] ?? "the state university");
}

function eligible(data: GameData, l: Life, e: GameEvent): boolean {
  const last = l.eventYears[e.id];
  if (last !== undefined && (e.once || l.year - last < (e.cooldown ?? 3))) return false;
  return checkCond(data, l, e.when);
}

export function startEvent(data: GameData, l: Life, e: GameEvent) {
  l.eventYears[e.id] = l.year;
  l.pending = {
    id: e.id,
    title: render(data, l, e.title),
    text: render(data, l, e.text),
    choices: e.choices.map((c) => {
      const cost = Math.round(px(l, c.cost ?? 0));
      const locked = c.requires && !checkCond(data, l, c.requires) ? "Not possible for you right now" : null;
      return { label: render(data, l, c.label), cost, locked };
    }),
  };
}

/** At the start of a year: a scheduled follow-up if one is due, otherwise (often) a random event that fits your life. */
export function pickYearEvent(data: GameData, l: Life, rng: Rng) {
  const due = l.scheduled.filter((s) => s.year <= l.year);
  for (const s of due) {
    l.scheduled = l.scheduled.filter((x) => x !== s);
    const e = data.events.find((x) => x.id === s.event);
    if (e && checkCond(data, l, e.when)) {
      startEvent(data, l, e);
      return;
    }
  }
  if (!rng.chance(0.8)) return;
  const pool = data.events.filter((e) => e.weight > 0 && eligible(data, l, e));
  const e = rng.weighted(pool, (x) => x.weight);
  if (e) startEvent(data, l, e);
}

function applyEffects(data: GameData, l: Life, fx: Effects | undefined, label: string) {
  if (!fx) return;
  if (fx.cash) {
    const amt = Math.round(px(l, Math.abs(fx.cash)));
    if (fx.cash > 0) earn(l, amt, label);
    else bill(l, amt, label);
  }
  if (fx.stats) bump(l, fx.stats);
  for (const f of fx.flags ?? []) if (!l.flags.includes(f)) l.flags.push(f);
  if (fx.unflags) l.flags = l.flags.filter((f) => !fx.unflags!.includes(f));
  for (const s of fx.schedule ?? []) l.scheduled.push({ event: s.event, year: l.year + s.years });
  if (fx.condition && !l.conditions.includes(fx.condition)) l.conditions.push(fx.condition);
  if (fx.record === "arrest") l.record.arrests++;
  if (fx.record === "ticket") l.record.tickets++;
  if (fx.job === "lose") endJob(l);
  if (fx.job === "perfUp" && l.job) l.job.performance = clamp(l.job.performance + 10);
  if (fx.job === "perfDown" && l.job) l.job.performance = clamp(l.job.performance - 10);
  if (fx.raisePct && l.job) l.job.salary = Math.round((l.job.salary * (1 + fx.raisePct / 100)) / 100) * 100;
  if (fx.closeness) {
    const p = personByRole(l, fx.closeness.role);
    if (p?.alive) p.closeness = clamp(p.closeness + fx.closeness.amount);
  }
  if (fx.personHealth) {
    const p = personByRole(l, fx.personHealth.role);
    if (p?.alive) p.vitality = clamp(p.vitality + fx.personHealth.amount);
  }
  if (fx.recurring) {
    l.recurring = l.recurring.filter((r) => r.id !== fx.recurring!.id);
    l.recurring.push(fx.recurring);
  }
  if (fx.stopRecurring) l.recurring = l.recurring.filter((r) => r.id !== fx.stopRecurring);
  if (fx.moveOut && l.home.kind !== "parents") endHome(l); // rent so far, full deposit back
}

export function choiceBlocked(l: Life, i: number): string | null {
  const c = l.pending?.choices[i];
  if (!c) return "No such choice";
  if (c.locked) return c.locked;
  if (c.cost > l.cash) return `Needs ${fmtMoney(c.cost)} (you have ${fmtMoney(l.cash)})`;
  return null;
}

export function resolveEvent(data: GameData, life: Life, choiceIndex: number): Result {
  const { l, rng } = begin(life, false);
  if (!l.alive) return fail(l, "This life is over.");
  const p = l.pending;
  if (!p) return fail(l, "There is nothing to decide.");
  const e = data.events.find((x) => x.id === p.id);
  const choice = e?.choices[choiceIndex];
  if (!e || !choice) return fail(l, "Unknown choice.");
  const why = choiceBlocked(l, choiceIndex);
  if (why) return fail(l, why);
  l.pending = null;
  const cost = p.choices[choiceIndex]!.cost;
  if (cost) spend(l, cost, p.title);
  let outcome = choice.outcomes[choice.outcomes.length - 1]!;
  for (const o of choice.outcomes) {
    if (o.p === undefined) {
      outcome = o;
      break;
    }
    const odds = clamp(o.p + (o.stat ? (l.stats[o.stat] - 50) / 200 : 0), 0.02, 0.98);
    if (rng.chance(odds)) {
      outcome = o;
      break;
    }
  }
  applyEffects(data, l, outcome.effects, p.title);
  done(l, rng, false);
  const fx = outcome.effects;
  const score = (fx?.cash ?? 0) / 500 + Object.values(fx?.stats ?? {}).reduce((s, v) => s + (v ?? 0), 0) - (fx?.record ? 10 : 0) - (fx?.job === "lose" ? 10 : 0);
  const text = render(data, l, outcome.text);
  log(l, `${p.title} — ${p.choices[choiceIndex]!.label}: ${text}`, score > 0 ? "good" : score < 0 ? "bad" : "neutral");
  return { life: l, ok: true, message: text };
}
