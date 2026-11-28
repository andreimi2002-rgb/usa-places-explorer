/** Education system: degrees and credential training, admission, exams, graduation. */
import { CREDENTIAL_LABELS, TRAININGS, type Training } from "./careers";
import { ASSUME, COLLEGE, UNIVERSITY, act, begin, bump, clamp, done, fail, fmtMoney, log, px, recomputeTime, type Result } from "./core";
import type { Rng } from "./rng";
import type { EducationLevel, Life } from "./types";
import { EDUCATION_LABELS } from "./types";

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
  const t = (n: number) => Math.round(px(l, n));
  const degrees: Omit<Program, "locked">[] = [
    { id: "cert", kind: "degree", label: `Technical certificate at ${col}`, target: 3, years: 1, tuition: t(ASSUME.tuition.certificate), partTime: false, requires: { education: 1 } },
    { id: "aa", kind: "degree", label: `Associate's degree at ${col}`, target: 4, years: 2, tuition: t(ASSUME.tuition.associate), partTime: false, requires: { education: 1 } },
    { id: "ba", kind: "degree", label: `Bachelor's degree at ${uni}${bachelorYears === 2 ? " (transfer, 2 years)" : ""}`, target: 5, years: bachelorYears, tuition: t(ASSUME.tuition.bachelor), partTime: false, requires: { education: 1, minSmarts: 45 } },
    { id: "ma", kind: "degree", label: `Master's degree at ${uni}`, target: 6, years: 2, tuition: t(ASSUME.tuition.master), partTime: false, requires: { education: 5, minSmarts: 55 } },
    { id: "jd", kind: "degree", label: "Law school (JD)", target: 7, years: 3, tuition: t(24000), partTime: false, requires: { education: 5, minSmarts: 68 } },
    { id: "md", kind: "degree", label: "Medical school (MD)", target: 7, years: 4, tuition: t(38000), partTime: false, requires: { education: 5, minSmarts: 75 } },
  ];
  const where = (tr: Training) => (tr.where === "college" ? col : tr.where === "academy" ? `${col} public safety academy` : "a private school");
  const trainings: Omit<Program, "locked">[] = TRAININGS.filter((tr) => !l.credentials.includes(tr.credential)).map((tr) => ({
    id: tr.id, kind: "training", label: `${tr.name} — ${where(tr)}`, years: tr.years, tuition: t(tr.costPerYear), partTime: tr.partTime,
    credential: tr.credential, exam: { ...tr.exam, retakeCost: t(tr.exam.retakeCost) }, requires: tr.requires, ...(tr.grantsEducation ? { target: tr.grantsEducation } : {}),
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
    label: p.label, yearsLeft: p.years, tuitionPerYear: covered ? 0 : p.tuition, partTime: p.partTime,
    ...(p.target !== undefined ? { target: p.target } : {}), ...(p.credential ? { credential: p.credential } : {}), ...(p.exam ? { exam: p.exam } : {}),
  };
  recomputeTime(l);
  bump(l, { mood: 3 });
  return act(l, `Enrolled: ${p.label}.${covered ? " Bright Futures covers your tuition." : ` Cost about ${fmtMoney(p.tuition)} a year (estimate).`}${p.exam ? ` Ends with the ${p.exam.name}.` : ""}`, "good");
}

export function dropOut(life: Life): Result {
  const { l, rng, err } = begin(life, false);
  if (err) return fail(l, err);
  if (!l.study) return fail(l, "You are not enrolled.");
  const label = l.study.label;
  if (l.study.target && l.education < 2) l.education = 2;
  l.study = null;
  recomputeTime(l);
  done(l, rng, false);
  return act(l, `You dropped out of ${label}.`, "bad");
}

/** Year-end progress: graduation, exams (pass odds from the exam's base rate, smarts and drive), retakes. */
export function studyYear(l: Life, rng: Rng) {
  if (!l.study) return;
  const s = l.study;
  s.yearsLeft--;
  bump(l, { smarts: rng.int(1, 3) });
  if (s.yearsLeft > 0) return;
  const passed = !s.exam || rng.chance(clamp(s.exam.pass + (l.stats.smarts - 50) / 200 + (l.stats.drive - 50) / 400, 0.2, 0.97));
  if (passed) {
    if (s.target !== undefined && s.target > l.education) l.education = s.target;
    if (s.credential && !l.credentials.includes(s.credential)) l.credentials.push(s.credential);
    log(l, `You completed ${s.label}${s.exam ? ` and passed the ${s.exam.name}` : ""}${s.credential ? `: ${CREDENTIAL_LABELS[s.credential]}` : s.target !== undefined ? `: ${EDUCATION_LABELS[s.target]}` : ""}.`, "good");
    bump(l, { mood: 10 });
    l.study = null;
  } else {
    if (s.target !== undefined && s.target > l.education && !s.credential) l.education = s.target;
    log(l, `You finished ${s.label} but failed the ${s.exam!.name}. You can retake it next year (${fmtMoney(s.exam!.retakeCost)}).`, "bad");
    bump(l, { mood: -8 });
    l.study = { ...s, label: `Retake: ${s.exam!.name}`, yearsLeft: 1, tuitionPerYear: s.exam!.retakeCost, partTime: true };
  }
}

export const heavyStudy = (l: Life) => !!l.study && !l.study.partTime;
export { TRAININGS };
