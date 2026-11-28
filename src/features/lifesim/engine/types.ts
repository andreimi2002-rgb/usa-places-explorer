import type { TaxTable } from "./tax";

/** Static game data (built on the server from seed/lifesim, sent to the client once). */
export type EducationLevel = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const EDUCATION_LABELS: Record<EducationLevel, string> = {
  0: "No formal credential",
  1: "High school diploma",
  2: "Some college",
  3: "Postsecondary certificate",
  4: "Associate's degree",
  5: "Bachelor's degree",
  6: "Master's degree",
  7: "Doctoral or professional degree",
};

export type GameJob = {
  soc: string;
  title: string;
  employment: number;
  /** Real annual wage percentiles in this metro (BLS OEWS May 2024). */
  wage: { p10: number; p25: number; p50: number; p75: number; p90: number };
  /** Typical entry-level education (BLS Employment Projections). */
  education: EducationLevel;
  experienceYears: number;
};

/** How far a place is: straight line, plus an estimated road distance and drive time. */
export type Distance = { straightKm: number; roadKm: number; driveMin: number };
export type DistanceTier = "in town" | "nearby" | "day trip" | "overnight";

export type GameActivity = {
  slug: string;
  name: string;
  kind: "outdoor" | "attraction" | "culture" | "sports" | "trip";
  category: string;
  image: string | null;
  /** Sentence-aware summary from Wikipedia (may be several sentences). */
  summary: string | null;
  /** Municipality or nearest Census place. */
  place: string | null;
  effects: { mood: number; vitality: number };
  costBand: "free" | "low" | "medium" | "high";
  distance: Distance;
};

export type Habitat = "freshwater" | "inshore" | "offshore" | "hunting";
export type Region = "all" | "south" | "gulf" | "atlantic" | "keys" | "north" | "panhandle";
/** Real species (verified on Wikidata by scientific name); habitats, regions and rarity are game assumptions. */
export type GameSpecies = { sci: string; common: string; mode: "fish" | "hunt"; habitats: Habitat[]; regions: Region[]; rarity: number; note?: string; wikipedia: string | null };
/** Real fishing/hunting spot near a metro, with the real distance from the city. */
export type GameSpot = { name: string; habitats: Habitat[]; region: Region; distance: Distance | null; publicHuntingLand: boolean };

export type GameEmployer = { name: string; groups: string[] };
export type GameTeam = { name: string; league: string; sport: "football" | "basketball" | "baseball" | "hockey" | "soccer"; venue?: string; ticket: number; distanceKm?: number };
export type CarClass = "economy" | "midsize" | "truck" | "ev" | "luxury" | "sports";
export type GameCar = { id: string; name: string; price: number; kind: "new" | "used"; class: CarClass };

/** Florida FWC licenses and permits the game sells (prices are FWC resident prices; verify yearly). */
export type LicenseId = "freshwater" | "saltwater" | "shoreline" | "hunting" | "fishCombo" | "huntFishCombo" | "wma";
export type GameLicense = { id: LicenseId; label: string; cost: number; grants: ("freshwater" | "saltwater" | "shoreline" | "hunting" | "wma")[]; note?: string };

export type GameMetro = {
  slug: string;
  name: string;
  tagline: string;
  jobs: GameJob[];
  /** HUD FY2026 Fair Market Rents, monthly. */
  rent: { studio: number; br1: number; br2: number; br3: number; br4: number };
  hurricaneAnnualProbability: number;
  activities: GameActivity[];
  trips: GameActivity[];
  spots: GameSpot[];
  /** Well-known major employers (curated). */
  employers: GameEmployer[];
  /** Local pro and college teams (curated; ticket prices are estimates). */
  teams: GameTeam[];
  /** Game estimate: multiplier on baseline living costs (food, transport, insurance). */
  costIndex: number;
};

/** One real historical year of the U.S. economy (FRED + Damodaran). */
export type EconYear = { year: number; inflation: number; unemployment: number; mortgage30: number; stocks: number; tbill: number; bond10: number; homePrices: number };

// ---------------------------------------------------------------- events (content written as data)
export type Role = "mother" | "father" | "sibling";
export type Cond = {
  minAge?: number; maxAge?: number; metros?: string[]; hasJob?: boolean; hasCar?: boolean; home?: ("parents" | "rent" | "temp")[];
  roommate?: boolean; studying?: boolean; flags?: string[]; notFlags?: string[]; minCash?: number; jobGroups?: string[]; minWorkYears?: number;
  minPerformance?: number; person?: { role: Role; alive?: boolean; minAge?: number }; lifestyle?: Lifestyle[]; coastal?: boolean;
  minStat?: Partial<Stats>; maxStat?: Partial<Stats>; minUnemployment?: number;
};
export type Effects = {
  /** Dollars in 2026 money (scaled by inflation); negative = a bill. */
  cash?: number;
  stats?: Partial<Stats>;
  flags?: string[];
  unflags?: string[];
  schedule?: { event: string; years: number }[];
  condition?: string;
  record?: "arrest" | "ticket";
  job?: "lose" | "perfUp" | "perfDown";
  raisePct?: number;
  closeness?: { role: Role; amount: number };
  personHealth?: { role: Role; amount: number };
  recurring?: { id: string; label: string; amount: number; stats?: Partial<Stats> };
  stopRecurring?: string;
  moveOut?: boolean;
};
export type Outcome = { p?: number; stat?: keyof Stats; text: string; effects?: Effects };
export type Choice = { label: string; cost?: number; requires?: Cond; outcomes: Outcome[] };
export type GameEvent = { id: string; title: string; text: string; weight: number; once?: boolean; cooldown?: number; when?: Cond; choices: Choice[] };

export type GameData = {
  version: string;
  economy: { current: { inflation: number; unemployment: number; mortgage30: number; tbill: number; asOf: string }; years: EconYear[] };
  events: GameEvent[];
  metros: GameMetro[];
  /** SSA period life table: q(age) for male/female. */
  lifeTable: { male: number[]; female: number[] };
  taxes: TaxTable;
  species: GameSpecies[];
  licenses: GameLicense[];
  hunterSafetyBornAfter: number;
  cars: GameCar[];
  carRunningCosts: Record<CarClass, { insurance: number; fuel: number }>;
  sources: { label: string; url: string }[];
};

// ---------------------------------------------------------------- player state
export type Lifestyle = "frugal" | "normal" | "lavish";
export type Difficulty = "relaxed" | "realistic";
export type Repayment = "minimum" | "balanced" | "aggressive";
export type Stats = { vitality: number; mood: number; smarts: number; drive: number; charisma: number };

/** Months are 0–11 within the current game year; `startMonth` is when the arrangement began this year. */
export type Home =
  | { kind: "parents" }
  | { kind: "rent"; bedrooms: 0 | 1 | 2 | 3 | 4; monthlyRent: number; roommate?: boolean; deposit: number; startMonth: number }
  | { kind: "temp"; label: string; monthlyRent: number; startMonth: number };
export type Car = { id: string; name: string; class: CarClass; value: number; loan: number; annualPayment: number; boughtYear: number; used: boolean; startMonth: number };
export type Job = { soc: string; title: string; employer: string; salary: number; years: number; performance: number; startMonth: number };
export type Study = { label: string; target?: EducationLevel; credential?: string; partTime?: boolean; yearsLeft: number; tuitionPerYear: number; exam?: { name: string; pass: number; retakeCost: number } };

export type LogEntry = { year: number; age: number; text: string; tone?: "good" | "bad" | "neutral" };

export type LineKind = "income" | "tax" | "expense" | "financing";
export type LedgerLine = { label: string; amount: number; kind: LineKind };
export type Loans = { student: number; card: number };
export type Statement = {
  year: number;
  age: number;
  metro: string;
  metroName: string;
  costIndex: number;
  opening: number;
  lines: LedgerLine[];
  closing: number;
  /** Balances at year end. */
  loans: Loans & { car: number };
  rates: { student: number; card: number; car: number };
  /** Interest added to balances this year (not cash). */
  interest: { student: number; card: number; car: number };
  netWorth: number;
  economy: { inflation: number; unemployment: number; like: number | null };
};

/** The economy of the life so far: price and wage levels relative to 2026, and the real year being replayed. */
export type EconomyState = { price: number; wage: number; like: number | null; inflation: number; unemployment: number; mortgage30: number; tbill: number; stocks: number; homePrices: number };

export type Person = {
  id: string; role: Role; name: string; gender: "male" | "female"; birthYear: number; alive: boolean;
  job: { title: string; salary: number } | null; vitality: number; closeness: number; conditions: string[];
  causeOfDeath?: string; deathYear?: number; lastTogether?: number; lastAsked?: number;
};
export type PendingEvent = { id: string; title: string; text: string; choices: { label: string; cost: number; locked: string | null }[] };
export type Recurring = { id: string; label: string; amount: number; stats?: Partial<Stats> };

export type Life = {
  version: 3;
  economy: EconomyState;
  people: Person[];
  flags: string[];
  scheduled: { event: string; year: number }[];
  pending: PendingEvent | null;
  /** Year each event last happened. */
  eventYears: Record<string, number>;
  recurring: Recurring[];
  /** Month of the game year (0–11.99); each free-time block moves it forward. */
  month: number;
  /** Free-time blocks this year (from work, school and commute hours). */
  actionsTotal: number;
  seed: number;
  rngState: number;
  name: string;
  gender: "male" | "female";
  birthYear: number;
  year: number;
  age: number;
  metro: string;
  alive: boolean;
  causeOfDeath?: string;
  stats: Stats;
  education: EducationLevel;
  /** Professional credentials earned (e.g. "cna", "rn", "le-cert", "cdl-a"). */
  credentials: string[];
  study: Study | null;
  job: Job | null;
  workYears: number;
  cash: number;
  loans: Loans;
  repayment: Repayment;
  home: Home;
  actionsLeft: number;
  /** Money moved so far this year (mid-year events); settled into a statement at age-up. */
  ledger: LedgerLine[];
  /** Year-to-date amounts from arrangements that already ended this year. */
  ytd: { wages: number; rentMonths: number; carMonths: number };
  /** Cash on Jan 1 of the current year. */
  openingCash: number;
  statements: Statement[];
  log: LogEntry[];
  visited: string[];
  /** Last year through which each license/permit is valid; "hunterSafety" is permanent. */
  licenses: Partial<Record<"freshwater" | "saltwater" | "shoreline" | "hunting" | "wma", number>>;
  hunterSafety: boolean;
  /** Species ever caught or harvested ("life list"), with count. */
  lifeList: Record<string, number>;
  conditions: string[];
  record: { arrests: number; tickets: number };
  /** Annual Social Security benefit once retired (game estimate), else 0. */
  retirementIncome: number;
  brightFutures: boolean;
  lifestyle: Lifestyle;
  difficulty: Difficulty;
  car: Car | null;
  gamesSeen: string[];
};
