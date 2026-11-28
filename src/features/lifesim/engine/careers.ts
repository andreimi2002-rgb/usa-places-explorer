/**
 * Occupation-specific pathways: training programs, credentials and job requirements that the broad
 * BLS "typical entry-level education" cannot express (licenses, academies, exams, minimum ages).
 *
 * Facts encoded here (minimum ages, which exam/license is required) follow Florida and federal rules:
 *  - Police officers: minimum age 19, Basic Recruit Training + State Officer Certification Exam (FDLE).
 *  - Correctional officers: minimum age 18, Corrections Basic Recruit Training + certification exam (FDLE).
 *  - Firefighters: Firefighter Minimum Standards course (Firefighter II) + state exam; departments require EMT.
 *  - EMTs / paramedics: state-approved course + national (NREMT) exam; paramedic requires EMT.
 *  - CNA: state-approved training + Florida CNA exam. LPN: practical nursing program + NCLEX-PN. RN: ADN or BSN + NCLEX-RN.
 *  - CDL: commercial driver's license; interstate driving requires age 21 (FMCSA); Entry-Level Driver Training.
 *  - Cosmetology: 1,200-hour program + state license exam.
 *  - Real estate sales associate: 63-hour pre-license course + state exam; age 18+.
 *  - Teachers: bachelor's degree + Florida Teacher Certification Exams.
 *  - Lawyers: law degree (JD) + Florida Bar exam.
 * Program COSTS and DURATIONS are game estimates (typical Florida state/technical college ranges), labeled in the UI.
 */
import type { EducationLevel } from "./types";

export type Training = {
  id: string;
  credential: string;
  name: string;
  /** Where it is taken: the local state college, its criminal justice/fire academy, or a private school. */
  where: "college" | "academy" | "private";
  years: number;
  costPerYear: number;
  requires: { education?: EducationLevel; credentials?: string[]; minAge?: number; minSmarts?: number };
  /** Some programs also award an academic level (e.g. an ADN is an associate's degree). */
  grantsEducation?: EducationLevel;
  exam: { name: string; pass: number; retakeCost: number };
  /** Short or part-time programs can be done while working without hurting performance. */
  partTime: boolean;
};

export const CREDENTIAL_LABELS: Record<string, string> = {
  "le-cert": "Florida law enforcement certification",
  "co-cert": "Florida corrections certification",
  "ff-cert": "Florida firefighter certification",
  emt: "EMT certification",
  paramedic: "Paramedic certification",
  cna: "Certified Nursing Assistant (CNA)",
  lpn: "LPN license (NCLEX-PN)",
  rn: "RN license (NCLEX-RN)",
  "cdl-a": "CDL Class A",
  "cdl-b": "CDL Class B",
  cosmetology: "Florida cosmetology license",
  "re-license": "Florida real estate sales associate license",
  "teacher-cert": "Florida teaching certificate",
  bar: "Member of The Florida Bar",
};

export const TRAININGS: Training[] = [
  { id: "cna", credential: "cna", name: "Certified Nursing Assistant course", where: "college", years: 1, costPerYear: 1200, requires: { minAge: 18 }, exam: { name: "Florida CNA exam", pass: 0.8, retakeCost: 155 }, partTime: true },
  { id: "emt", credential: "emt", name: "EMT course", where: "college", years: 1, costPerYear: 1800, requires: { minAge: 18 }, exam: { name: "NREMT exam", pass: 0.72, retakeCost: 110 }, partTime: true },
  { id: "paramedic", credential: "paramedic", name: "Paramedic program", where: "college", years: 1, costPerYear: 6500, requires: { credentials: ["emt"] }, exam: { name: "NREMT paramedic exam", pass: 0.7, retakeCost: 160 }, partTime: false },
  { id: "le-cert", credential: "le-cert", name: "Basic Law Enforcement Recruit Training (police academy)", where: "academy", years: 1, costPerYear: 4500, requires: { minAge: 18, education: 1 }, exam: { name: "State Officer Certification Exam", pass: 0.8, retakeCost: 100 }, partTime: false },
  { id: "co-cert", credential: "co-cert", name: "Corrections Basic Recruit Training", where: "academy", years: 1, costPerYear: 3000, requires: { minAge: 18, education: 1 }, exam: { name: "State Officer Certification Exam (corrections)", pass: 0.82, retakeCost: 100 }, partTime: true },
  { id: "ff-cert", credential: "ff-cert", name: "Firefighter Minimum Standards (Firefighter II)", where: "academy", years: 1, costPerYear: 5500, requires: { minAge: 18, credentials: ["emt"] }, exam: { name: "Florida firefighter state exam", pass: 0.78, retakeCost: 125 }, partTime: false },
  { id: "lpn", credential: "lpn", name: "Practical Nursing program", where: "college", years: 1, costPerYear: 6500, requires: { education: 1, minSmarts: 40 }, exam: { name: "NCLEX-PN", pass: 0.78, retakeCost: 200 }, partTime: false },
  { id: "rn", credential: "rn", name: "Nursing (ADN) program", where: "college", years: 2, costPerYear: 4200, requires: { education: 1, minSmarts: 55 }, grantsEducation: 4, exam: { name: "NCLEX-RN", pass: 0.8, retakeCost: 200 }, partTime: false },
  { id: "cdl-a", credential: "cdl-a", name: "CDL Class A truck driving school", where: "private", years: 1, costPerYear: 5500, requires: { minAge: 18 }, exam: { name: "CDL skills test", pass: 0.82, retakeCost: 150 }, partTime: true },
  { id: "cdl-b", credential: "cdl-b", name: "CDL Class B (bus) training", where: "college", years: 1, costPerYear: 3500, requires: { minAge: 18 }, exam: { name: "CDL skills test", pass: 0.85, retakeCost: 150 }, partTime: true },
  { id: "cosmetology", credential: "cosmetology", name: "Cosmetology program (1,200 hours)", where: "college", years: 1, costPerYear: 6000, requires: { minAge: 18 }, exam: { name: "Florida cosmetology license exam", pass: 0.75, retakeCost: 120 }, partTime: false },
  { id: "re-license", credential: "re-license", name: "Real estate pre-license course (63 hours)", where: "private", years: 1, costPerYear: 450, requires: { minAge: 18, education: 1 }, exam: { name: "Florida real estate sales associate exam", pass: 0.55, retakeCost: 60 }, partTime: true },
  { id: "teacher-cert", credential: "teacher-cert", name: "Florida Teacher Certification Exams", where: "private", years: 1, costPerYear: 400, requires: { education: 5 }, exam: { name: "FTCE", pass: 0.75, retakeCost: 150 }, partTime: true },
  { id: "bar", credential: "bar", name: "Florida Bar exam preparation", where: "private", years: 1, costPerYear: 3500, requires: { education: 7 }, exam: { name: "Florida Bar exam", pass: 0.65, retakeCost: 1000 }, partTime: false },
];

/** Requirements beyond BLS education. `education` overrides the BLS level when a credential defines the path (e.g. ADN-trained RNs). */
export const JOB_REQUIREMENTS: Record<string, { credential?: string; anyCredential?: string[]; minAge?: number; education?: EducationLevel }> = {
  "33-3051": { credential: "le-cert", minAge: 19 }, // Police and sheriff's patrol officers
  "33-3012": { credential: "co-cert", minAge: 18 }, // Correctional officers and jailers
  "33-2011": { credential: "ff-cert", minAge: 18 }, // Firefighters
  "29-2042": { credential: "emt" }, // Emergency medical technicians
  "29-2043": { credential: "paramedic" }, // Paramedics
  "31-1131": { credential: "cna" }, // Nursing assistants
  "29-2061": { credential: "lpn" }, // Licensed practical nurses
  "29-1141": { credential: "rn", education: 4 }, // Registered nurses
  "53-3032": { credential: "cdl-a", minAge: 21 }, // Heavy and tractor-trailer truck drivers (interstate)
  "53-3052": { anyCredential: ["cdl-b", "cdl-a"], minAge: 21 }, // Bus drivers, transit and intercity
  "53-3051": { anyCredential: ["cdl-b", "cdl-a"], minAge: 21 }, // Bus drivers, school
  "39-5012": { credential: "cosmetology" }, // Hairdressers, hairstylists, and cosmetologists
  "41-9022": { credential: "re-license" }, // Real estate sales agents
  "25-2021": { credential: "teacher-cert" }, // Elementary school teachers
  "25-2022": { credential: "teacher-cert" }, // Middle school teachers
  "25-2031": { credential: "teacher-cert" }, // Secondary school teachers
  "23-1011": { credential: "bar" }, // Lawyers
};
