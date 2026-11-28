/**
 * People around you (NPCs): parents and siblings. They have real local occupations and wages (BLS OEWS),
 * age every year, follow the same SSA life table, drift closer or further away, and die.
 */
import { ASSUME, act, begin, bill, blocked, bump, clamp, done, earn, fail, fmtMoney, log, px, wx, type Result } from "./core";
import type { Rng } from "./rng";
import type { GameData, GameMetro, Life, Person, Role } from "./types";

const NAMES = {
  mother: ["Jennifer", "Lisa", "Michelle", "Amy", "Melissa", "Angela", "Maria", "Kimberly", "Stephanie", "Nicole", "Yolanda", "Tamika", "Carmen", "Rachel"],
  father: ["Michael", "David", "James", "Robert", "Christopher", "Jose", "Kevin", "Brian", "Jason", "Anthony", "Carlos", "Derrick", "Matthew", "Eric"],
  sisterOrBrother: { female: ["Emily", "Hannah", "Sofia", "Chloe", "Destiny", "Valentina", "Brianna", "Kayla"], male: ["Noah", "Elijah", "Diego", "Caleb", "Jordan", "Mason", "Isaiah", "Andrew"] },
};

function pickJob(m: GameMetro, rng: Rng, l: Life): Person["job"] {
  if (rng.chance(0.12)) return null; // not working (caregiving, disability, between jobs)
  const j = rng.weighted(m.jobs, (x) => x.employment)!;
  return { title: j.title, salary: Math.round(wx(l, rng.range(j.wage.p25, j.wage.p75)) / 100) * 100 };
}
export const ageOf = (l: Life, p: Person) => l.year - p.birthYear;
export const personByRole = (l: Life, role: Role) => l.people.find((p) => p.role === role && p.alive) ?? l.people.find((p) => p.role === role);

export function makeFamily(data: GameData, l: Life, m: GameMetro, rng: Rng) {
  const last = l.name.trim().split(/\s+/).slice(1).join(" ") || "Rivera";
  const motherBorn = l.birthYear - rng.int(20, 36);
  const fatherBorn = motherBorn - rng.int(-2, 5);
  const mk = (role: Role, gender: "male" | "female", first: string, born: number): Person => ({
    id: `${role}-${born}-${first}`.toLowerCase(), role, name: `${first} ${last}`, gender, birthYear: born, alive: true,
    job: l.year - born >= 20 ? pickJob(m, rng, l) : null, vitality: rng.int(50, 85), closeness: rng.int(45, 85), conditions: [],
  });
  l.people = [mk("mother", "female", rng.pick(NAMES.mother), motherBorn), mk("father", "male", rng.pick(NAMES.father), fatherBorn)];
  const siblings = rng.weighted([[0, 25], [1, 40], [2, 25], [3, 10]] as const, (x) => x[1])![0];
  for (let i = 0; i < siblings; i++) {
    const gender = rng.chance(0.5) ? "female" : "male";
    let born = l.birthYear + rng.int(-8, 8);
    if (born === l.birthYear) born += 1;
    born = Math.max(born, motherBorn + 18);
    l.people.push(mk("sibling", gender, rng.pick(NAMES.sisterOrBrother[gender]), born));
  }
}

/** Yearly life of the people around you. */
export function peopleYear(data: GameData, l: Life, rng: Rng) {
  const children = 1 + l.people.filter((p) => p.role === "sibling").length;
  for (const p of l.people) {
    if (!p.alive) continue;
    const age = ageOf(l, p);
    if (p.job && age >= 66) {
      log(l, `${firstName(p)} retired from work as ${article(p.job.title)}.`);
      p.job = null;
    } else if (p.job) {
      p.job.salary = Math.round(p.job.salary * (1 + Math.max(0, l.economy.inflation) * 0.9 + 0.005));
    }
    p.vitality = clamp(p.vitality + (age > 75 ? -3 : age > 60 ? -2 : age > 45 ? -1 : 0) + rng.int(-2, 2));
    p.closeness = clamp(p.closeness + (p.lastTogether !== undefined && p.lastTogether >= l.year - 1 ? 0 : -3));
    if (age >= 50 && !p.conditions.length && rng.chance(0.04)) {
      const c = rng.pick(["High blood pressure", "Type 2 diabetes", "Heart disease", "Arthritis", "Cancer (in treatment)"]);
      p.conditions.push(c);
      log(l, `${relation(p)} ${firstName(p)} was diagnosed with ${c.toLowerCase()}.`, "bad");
    }
    const q = (p.gender === "male" ? data.lifeTable.male : data.lifeTable.female)[Math.min(age, 119)] ?? 1;
    const health = (0.6 + (100 - p.vitality) / 100) * Math.pow(1.3, p.conditions.length);
    if (rng.chance(Math.min(1, q * health))) {
      p.alive = false;
      p.deathYear = l.year;
      p.causeOfDeath = age > 65 ? rng.pick(["heart disease", "cancer", "a stroke", "COPD", "Alzheimer's disease"]) : rng.pick(["cancer", "heart disease", "a car crash", "an accidental overdose"]);
      bump(l, { mood: -Math.round(5 + p.closeness / 6) });
      if (!l.flags.includes(`lost-${p.role}`)) l.flags.push(`lost-${p.role}`);
      log(l, `${relation(p)} ${p.name} died at ${age} of ${p.causeOfDeath}.`, "bad");
      if (p.role !== "sibling" && p.closeness >= 25) {
        const share = Math.round(px(l, ASSUME.funeral) / children);
        bill(l, share, "Funeral costs (your share)");
        log(l, `You paid your share of the funeral: ${fmtMoney(share)}.`);
      }
    }
  }
}

export const firstName = (p: Person) => p.name.split(" ")[0]!;
export const relation = (p: Person) => (p.role === "mother" ? "Your mother" : p.role === "father" ? "Your father" : p.gender === "female" ? "Your sister" : "Your brother");
const article = (t: string) => (/^[aeiou]/i.test(t) ? `an ${t}` : `a ${t}`);

export function spendTimeWith(life: Life, id: string): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const p = l.people.find((x) => x.id === id && x.alive);
  if (!p) return fail(l, "They are no longer with us.");
  p.closeness = clamp(p.closeness + rng.int(7, 12));
  p.lastTogether = l.year;
  bump(l, { mood: rng.int(2, 5) });
  done(l, rng);
  const what = rng.pick(["had dinner together", "spent a weekend together", "went to the beach together", "watched the game together", "went fishing together", "took a drive together"]);
  return act(l, `You and ${p.role === "sibling" ? firstName(p) : relation(p).replace("Your ", "your ")} ${what}.`, "good");
}

/** Whether a relative can be asked for money this year, and why not. */
export function askBlocked(l: Life, p: Person): string | null {
  const b = blocked(l, 0, false);
  if (b) return b;
  if (!p.alive) return "No longer alive";
  if (p.lastAsked === l.year) return "Already asked this year";
  if (!p.job) return `${firstName(p)} isn't working`;
  return null;
}
export function askForMoney(life: Life, id: string): Result {
  const { l, rng, err } = begin(life, false);
  if (err) return fail(l, err);
  const p = l.people.find((x) => x.id === id);
  if (!p) return fail(l, "Unknown person.");
  const why = askBlocked(l, p);
  if (why) return fail(l, why);
  p.lastAsked = l.year;
  const yes = rng.chance(clamp(p.closeness / 120 + 0.15, 0.05, 0.9));
  p.closeness = clamp(p.closeness - rng.int(3, 7));
  done(l, rng, false);
  if (!yes) return act(l, `You asked ${firstName(p)} for money. "We just can't right now."`, "bad");
  const amount = Math.max(100, Math.round((Math.min(p.job!.salary * 0.04, 6000 * l.economy.price) * (p.closeness / 100) * rng.range(0.6, 1.2)) / 50) * 50);
  earn(l, amount, `Money from ${firstName(p)}`);
  return act(l, `${firstName(p)} sent you ${fmtMoney(amount)}. "Pay me back when you can."`, "good");
}
