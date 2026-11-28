/** Health and social actions: gym, doctor (insured or not), studying on your own, friends, nights out. */
import { endJob } from "./career";
import { ACUTE, ASSUME, act, begin, bill, blocked, bump, done, fail, fmtMoney, insured, px, spend, type Result } from "./core";
import type { Life } from "./types";

export const doctorCost = (l: Life) => Math.round(px(l, insured(l) ? ASSUME.doctorVisitInsured : ASSUME.doctorVisitUninsured));
export const gymCost = (l: Life) => Math.round(px(l, ASSUME.gymCost));
export const nightOutCost = (l: Life) => Math.round(px(l, ASSUME.nightOutCost));

export function workout(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  const cost = gymCost(l);
  const why = blocked(l, cost);
  if (why) return fail(l, why);
  spend(l, cost, "Gym");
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
  return act(l, `You saw a doctor (${fmtMoney(cost)}${insured(l) ? " copay" : ", no insurance"}).${acute.length ? ` Treated: ${acute.join(", ")}.` : " Clean checkup."}${chronic}`, "good");
}
export function nightOut(life: Life): Result {
  const { l, rng, err } = begin(life);
  if (err) return fail(l, err);
  if (l.age < 21) return fail(l, "Florida's drinking age is 21.");
  const cost = nightOutCost(l);
  const why = blocked(l, cost);
  if (why) return fail(l, why);
  spend(l, cost, "Nights out");
  bump(l, { mood: rng.int(4, 8), charisma: 1, vitality: -2 });
  done(l, rng);
  if (l.car && rng.chance(0.05)) {
    const dui = px(l, ASSUME.duiTotalCost);
    bill(l, dui, "DUI: fines, court and lawyer");
    l.record.arrests++;
    bump(l, { mood: -15 });
    let extra = "";
    if (l.job && rng.chance(0.3)) {
      extra = ` Your employer let you go as ${l.job.title}.`;
      endJob(l);
    }
    return act(l, `You drove home after drinking and were arrested for DUI. License suspended, fines, court costs and a lawyer: about ${fmtMoney(dui)}. It is now on your record.${extra}`, "bad");
  }
  return act(l, "You went out downtown with friends. Great night.", "good");
}
