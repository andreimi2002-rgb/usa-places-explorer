"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ASSUME, BEDROOMS, CREDENTIAL_LABELS, EDUCATION_LABELS, MONTHS, activityQuote, ageOf, ageUp, applyForJob, askBlocked, askForMoney, askForRaise,
  attendGame, blocked, buyCar, buyLicense, carCheck, carQuote, choiceBlocked, doActivity, doctorCost, dropOut, economyHeadline, enroll, firstName,
  fmtMoney, fmtPct, gameQuote, goOutdoors, gymCost, hasLicense, jobCheck, licenseExempt, licensePrice, metroOf, monthOf, moveBackHome, moveCity,
  moveQuote, netWorth, newLife, nightOut, nightOutCost, normalizeLife, outingNeeds, outingQuote, outingsAt, previewYear, programs, px, quitJob,
  relation, rentCheck, rentHome, rentOf, resolveEvent, retire, seeDoctor, sellCar, setLifestyle, setRepayment, sideGig, socialize, spendTimeWith,
  spotSpecies, study, takeHunterSafety, tier, timeBreakdown, totalDebt, workHarder, workout, wx, type MoveHousing, type Outing, type Result, type Trip,
} from "../engine";
import type { Difficulty, GameActivity, GameData, Life, Lifestyle, Repayment, Statement, Stats } from "../engine/types";
import { MoneyChart } from "./chart";
import { deleteSave, downloadJson, getCurrentSlot, listSaves, migrateLegacy, newSlotId, putSave, setCurrentSlot, type SaveRecord } from "./storage";

const TABS = ["Life", "Money", "Jobs", "School", "Home", "Car", "People", "Activities", "Outdoors", "Health"] as const;
type Tab = (typeof TABS)[number];

const FIRST = { male: ["James", "Michael", "David", "Daniel", "Carlos", "Jayden", "Ethan", "Luis", "Marcus", "Tyler"], female: ["Olivia", "Emma", "Sophia", "Isabella", "Mia", "Ava", "Camila", "Aaliyah", "Madison", "Gabriela"] };
const LAST = ["Smith", "Johnson", "Rodriguez", "Garcia", "Williams", "Martinez", "Brown", "Hernandez", "Jones", "Lopez", "Davis", "Perez"];
const randomName = (g: "male" | "female") => `${FIRST[g][Math.floor(Math.random() * 10)]} ${LAST[Math.floor(Math.random() * LAST.length)]}`;

type Slot = { id: string; updatedAt: number; life: Life | null; raw: unknown; error?: string };
function parseSlot(r: SaveRecord, data: GameData): Slot {
  try {
    const l = r.life as Life;
    if (!l || typeof l.name !== "string" || !l.stats) throw new Error("not a life");
    return { id: r.id, updatedAt: r.updatedAt, life: normalizeLife(l, data), raw: r.life };
  } catch (e) {
    return { id: r.id, updatedAt: r.updatedAt, life: null, raw: r.life, error: e instanceof Error ? e.message : "unreadable" };
  }
}

// ------------------------------------------------------------------ shared UI bits
/** A button that always shows what it costs and, when unavailable, why. */
function ActionButton({ label, aria, cost, usesAction = true, reason, onClick, primary, testId }: { label: string; aria?: string; cost?: number; usesAction?: boolean; reason: string | null; onClick: () => void; primary?: boolean; testId?: string }) {
  const meta = [cost ? fmtMoney(cost) : cost === 0 ? "free" : null, usesAction ? "1 block" : null].filter(Boolean).join(" · ");
  return (
    <div className="flex shrink-0 flex-col items-stretch gap-0.5 sm:items-end">
      <button type="button" className={`${primary ? "btn-primary" : "btn"} min-h-9 px-3 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50`} disabled={!!reason} aria-label={aria ?? label} onClick={onClick} data-testid={testId}>
        {label}
        {meta && <span className="font-normal opacity-70">· {meta}</span>}
      </button>
      {reason && <span className="max-w-[16rem] text-[11px] leading-tight text-danger sm:text-right">{reason}</span>}
    </div>
  );
}
function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <p className={`flex justify-between gap-3 py-0.5 ${strong ? "font-semibold" : ""}`}>
      <span className="shrink-0 text-muted">{k}</span>
      <span className="min-w-0 break-words text-right">{v}</span>
    </p>
  );
}
function Bar({ value, label }: { value: number; label: string }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-navy-700" role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={`h-full rounded-full ${value < 30 ? "bg-danger" : value < 55 ? "bg-warn" : "bg-mint"}`} style={{ width: `${value}%` }} />
    </div>
  );
}
const tripText = (q: Trip, km?: number) => `${km !== undefined ? `${km} km by road (est.), ` : ""}by ${q.how}${q.minutes ? ` ~${q.minutes} min` : ""}${q.lodging ? " + hotel night" : ""}`;

// ------------------------------------------------------------------ shell: saves, new life, game
export function Game({ data }: { data: GameData }) {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [slotId, setSlotId] = useState<string | null>(null);
  const [view, setView] = useState<"menu" | "new" | "game">("menu");

  useEffect(() => {
    let live = true;
    (async () => {
      await migrateLegacy();
      const all = (await listSaves()).map((r) => parseSlot(r, data));
      if (!live) return;
      setSlots(all);
      const cur = getCurrentSlot();
      const found = all.find((s) => s.id === cur && s.life);
      if (found) {
        setSlotId(found.id);
        setView("game");
      } else setView(all.length ? "menu" : "new");
    })();
    return () => {
      live = false;
    };
  }, [data]);

  if (!slots) return <p className="container-page pt-10 text-muted">Loading…</p>;
  const slot = slots.find((s) => s.id === slotId);

  const save = (id: string, life: Life) => {
    setSlots((all) => [{ id, updatedAt: Date.now(), life, raw: life }, ...(all ?? []).filter((s) => s.id !== id)]);
    void putSave(id, life);
  };
  const open = (id: string) => {
    setSlotId(id);
    setCurrentSlot(id);
    setView("game");
  };

  if (view === "new") {
    return (
      <NewLife data={data} onCancel={slots.length ? () => setView("menu") : undefined} onStart={(l) => {
        const id = newSlotId();
        save(id, l);
        open(id);
      }} />
    );
  }
  if (view === "game" && slot?.life) {
    return <Play key={slot.id} data={data} initial={slot.life} onSave={(l) => save(slot.id, l)} onMenu={() => { setCurrentSlot(null); setView("menu"); }} />;
  }
  return (
    <SavesMenu data={data} slots={slots} onOpen={open} onNew={() => setView("new")}
      onDelete={(id) => { setSlots(slots.filter((s) => s.id !== id)); void deleteSave(id); }}
      onImport={(raw) => {
        const id = newSlotId();
        const parsed = parseSlot({ id, updatedAt: Date.now(), life: raw }, data);
        if (!parsed.life) return `That file is not an America 360: Life save (${parsed.error}).`;
        save(id, parsed.life);
        open(id);
        return null;
      }} />
  );
}

function SavesMenu({ data, slots, onOpen, onNew, onDelete, onImport }: { data: GameData; slots: Slot[]; onOpen: (id: string) => void; onNew: () => void; onDelete: (id: string) => void; onImport: (raw: unknown) => string | null }) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="container-page pt-8" data-testid="saves">
      <p className="eyebrow">America 360: Life</p>
      <h1 className="mt-2 text-4xl">Your lives</h1>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn-primary" onClick={onNew} data-testid="new-life">Start a new life</button>
        <label className="btn cursor-pointer">
          Import a save
          <input type="file" accept="application/json,.json" className="sr-only" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try {
              setErr(onImport(JSON.parse(await f.text())));
            } catch {
              setErr("That file is not valid JSON.");
            }
          }} />
        </label>
      </div>
      {err && <p className="mt-2 text-sm text-danger">{err}</p>}
      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {slots.map((s) => (
          <li key={s.id} className="card flex flex-col gap-2 p-4" data-testid="save-slot">
            {s.life ? (
              <>
                <p className="font-serif text-xl">{s.life.name}</p>
                <p className="text-sm text-ink-soft">
                  {s.life.alive ? `Age ${s.life.age} · ${s.life.year}` : `Died at ${s.life.age} (${s.life.year})`} · {metroOf(data, s.life).name} · net worth {fmtMoney(netWorth(s.life))}
                </p>
              </>
            ) : (
              <>
                <p className="font-serif text-xl text-warn">Damaged save</p>
                <p className="text-xs text-muted">This save could not be read ({s.error}). Export it to keep a copy.</p>
              </>
            )}
            <p className="text-xs text-muted">Saved {new Date(s.updatedAt).toLocaleString("en-US")}</p>
            <div className="flex flex-wrap gap-2">
              {s.life && <button type="button" className="btn-primary min-h-9 text-xs" onClick={() => onOpen(s.id)}>{s.life.alive ? "Continue" : "Read the story"}</button>}
              <button type="button" className="btn min-h-9 text-xs" onClick={() => downloadJson(`${(s.life?.name ?? "life").replace(/\W+/g, "-")}-${s.life?.year ?? "save"}.a360life.json`, s.raw)}>Export</button>
              <button type="button" className="btn min-h-9 text-xs" onClick={() => { if (window.confirm("Delete this life for good?")) onDelete(s.id); }}>Delete</button>
            </div>
          </li>
        ))}
      </ul>
      <Sources data={data} />
    </div>
  );
}

function NewLife({ data, onStart, onCancel }: { data: GameData; onStart: (l: Life) => void; onCancel?: () => void }) {
  const [gender, setGender] = useState<"male" | "female">("female");
  const [name, setName] = useState("Olivia Garcia");
  const [metro, setMetro] = useState("jacksonville");
  const [difficulty, setDifficulty] = useState<Difficulty>("relaxed");
  return (
    <div className="container-page pt-8" data-testid="new-life-form">
      <p className="eyebrow">America 360: Life</p>
      <h1 className="mt-2 text-4xl sm:text-5xl">Live a life in Florida.</h1>
      <p className="mt-3 max-w-2xl text-ink-soft">
        You start at 18 in 2026. Each year you choose what to do with your free time, make the decisions life throws at you, then age up.
        Real wages, rents, taxes, hurricanes, life expectancy and a real economy, year by year. Real places to go, fish and hunt.
      </p>
      <div className="card mt-6 flex flex-col gap-4 p-4 sm:flex-row sm:items-end">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted">
          Name
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} data-testid="name-input" />
        </label>
        <fieldset className="flex gap-2">
          <legend className="mb-1 text-xs text-muted">Sex (for life tables)</legend>
          {(["female", "male"] as const).map((g) => (
            <button key={g} type="button" className={gender === g ? "btn-primary" : "btn"} aria-pressed={gender === g} onClick={() => { setGender(g); setName(randomName(g)); }}>
              {g === "female" ? "Female" : "Male"}
            </button>
          ))}
        </fieldset>
        <button type="button" className="btn" onClick={() => setName(randomName(gender))}>Random name</button>
      </div>
      <fieldset className="mt-4 flex flex-wrap items-center gap-2">
        <legend className="mb-1 text-xs text-muted">Difficulty</legend>
        {(["relaxed", "realistic"] as const).map((k) => (
          <button key={k} type="button" className={difficulty === k ? "btn-primary" : "btn"} aria-pressed={difficulty === k} onClick={() => setDifficulty(k)}>
            {k === "relaxed" ? "Relaxed" : "Realistic"}
          </button>
        ))}
        <span className="text-xs text-muted">
          {difficulty === "relaxed" ? `Living costs −15%, credit cards ${fmtPct(ASSUME.cardRate.relaxed)}, easier hiring.` : `Full costs, credit cards ${fmtPct(ASSUME.cardRate.realistic)} APR.`}
        </span>
      </fieldset>
      <h2 className="mt-8 font-serif text-2xl">Where do you grow up?</h2>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.metros.map((x) => (
          <li key={x.slug}>
            <button type="button" onClick={() => setMetro(x.slug)} aria-pressed={metro === x.slug} data-testid="city-option"
              className={`card w-full p-4 text-left transition-colors ${metro === x.slug ? "border-gold" : "hover:border-gold-soft"}`}>
              <span className="font-serif text-xl">{x.name}</span>
              <span className="mt-1 block text-sm text-ink-soft">{x.tagline}</span>
              <span className="mt-3 block text-xs text-muted">1-bedroom {fmtMoney(x.rent.br1)}/mo · hurricane in {Math.round(x.hurricaneAnnualProbability * 100)}% of years · {x.jobs.length} jobs</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-6 flex gap-2">
        <button type="button" className="btn-primary min-h-12 px-8 text-base" data-testid="start-life"
          onClick={() => onStart(newLife(data, { name, gender, metro, difficulty, seed: (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0 }))}>
          Start life
        </button>
        {onCancel && <button type="button" className="btn min-h-12" onClick={onCancel}>Back</button>}
      </div>
      <Sources data={data} />
    </div>
  );
}

function Play({ data, initial, onSave, onMenu }: { data: GameData; initial: Life; onSave: (l: Life) => void; onMenu: () => void }) {
  const [life, setLife] = useState<Life>(initial);
  const [tab, setTab] = useState<Tab>("Life");
  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null);
  const preview = useMemo(() => (life.alive ? previewYear(data, life) : null), [data, life]);
  const commit = (r: Result) => {
    if (r.ok) {
      setLife(r.life);
      onSave(r.life);
    }
    setToast({ text: r.message, ok: r.ok });
  };
  if (!life.alive) return <Obituary data={data} life={life} onMenu={onMenu} />;

  const m = metroOf(data, life);
  const debt = totalDebt(life);
  const ageUpWhy = life.pending ? `Decide first: ${life.pending.title}` : null;
  return (
    <div className="container-page pb-24 pt-4 lg:pb-0 lg:pt-6" data-testid="game">
      <header className="card flex flex-col gap-2 p-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:p-4">
        <div className="min-w-0">
          <p className="eyebrow hidden sm:block">America 360: Life</p>
          <h1 className="truncate font-serif text-xl sm:mt-1 sm:text-3xl" data-testid="life-name">{life.name}</h1>
          <p className="text-sm text-ink-soft" data-testid="life-status">Age <strong className="text-ink">{life.age}</strong> · {MONTHS[monthOf(life)]} {life.year} · {m.name}, FL</p>
          <p className="text-[11px] text-muted" data-testid="economy">{economyHeadline(life.economy)}</p>
        </div>
        <dl className="grid grid-cols-3 gap-x-4 text-sm sm:text-right">
          <div><dt className="text-xs text-muted">Cash</dt><dd className="font-semibold" data-testid="cash">{fmtMoney(life.cash)}</dd></div>
          <div title={`Student loans ${fmtMoney(life.loans.student)} · Credit cards ${fmtMoney(life.loans.card)} · Car loan ${fmtMoney(life.car?.loan ?? 0)}`}>
            <dt className="text-xs text-muted">Debt (all loans)</dt><dd className={`font-semibold ${debt > 0 ? "text-danger" : ""}`} data-testid="debt">{fmtMoney(debt)}</dd>
          </div>
          <div><dt className="text-xs text-muted">Net worth</dt><dd className="font-semibold">{fmtMoney(netWorth(life))}</dd></div>
        </dl>
        <MiniStats stats={life.stats} />
        <div className="flex gap-3 self-start text-xs sm:self-auto">
          <button type="button" className="text-muted underline hover:text-gold" onClick={onMenu} data-testid="menu">Your lives</button>
        </div>
      </header>

      <div className="mt-3 grid gap-4 lg:mt-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="order-2 flex flex-col gap-4 lg:order-none">
          <div className="hidden lg:block"><StatBars stats={life.stats} /></div>
          <Status life={life} />
          <div className="fixed inset-x-3 bottom-3 z-20 lg:static">
            <button type="button" disabled={!!ageUpWhy} className="btn-primary min-h-14 w-full flex-wrap text-base shadow-lg disabled:opacity-60 lg:shadow-none" onClick={() => { commit(ageUp(data, life)); setTab("Life"); }} data-testid="age-up">
              {ageUpWhy ? "Make your decision first" : `Age up → ${life.age + 1}`}
              {!ageUpWhy && preview && <span className="text-xs font-normal opacity-80">· Dec 31 cash ≈ {fmtMoney(preview.closing)}</span>}
            </button>
          </div>
          <p className="text-center text-xs text-muted lg:-mt-2" data-testid="free-time">
            Free time: {life.actionsLeft} of {life.actionsTotal} blocks left this year ({timeBreakdown(life)})
          </p>
        </aside>

        <section className="order-1 min-w-0 lg:order-none">
          {life.pending && <Decision life={life} commit={commit} data={data} />}
          {toast && (
            <p role="status" className={`mb-3 rounded-lg border px-3 py-2 text-sm ${toast.ok ? "border-line text-ink-soft" : "border-danger/60 text-danger"}`} data-testid="toast">{toast.text}</p>
          )}
          <nav className="grid grid-cols-3 gap-1 sm:grid-cols-5 lg:flex lg:flex-wrap" aria-label="Game sections">
            {TABS.map((t) => (
              <button key={t} type="button" onClick={() => setTab(t)} aria-pressed={tab === t}
                className={`rounded-md border px-2 py-1.5 text-sm ${tab === t ? "border-gold text-gold" : "border-line text-ink-soft hover:text-ink"}`}>
                {t}
              </button>
            ))}
          </nav>
          <div className="pt-4">
            {tab === "Life" && <LifeLog life={life} />}
            {tab === "Money" && <MoneyTab life={life} preview={preview} commit={commit} />}
            {tab === "Jobs" && <Jobs data={data} life={life} commit={commit} />}
            {tab === "School" && <School life={life} commit={commit} />}
            {tab === "Home" && <HomeTab data={data} life={life} commit={commit} />}
            {tab === "Car" && <Garage data={data} life={life} commit={commit} />}
            {tab === "People" && <People life={life} commit={commit} />}
            {tab === "Activities" && <Activities data={data} life={life} commit={commit} />}
            {tab === "Outdoors" && <Outdoors data={data} life={life} commit={commit} />}
            {tab === "Health" && <Health life={life} commit={commit} />}
          </div>
        </section>
      </div>
      <Sources data={data} />
    </div>
  );
}

// ------------------------------------------------------------------ panels
function Decision({ data, life, commit }: { data: GameData; life: Life; commit: (r: Result) => void }) {
  const p = life.pending!;
  return (
    <div className="card mb-3 border-gold p-4" data-testid="decision" role="region" aria-label="Decision">
      <p className="eyebrow">Decision</p>
      <p className="mt-1 font-serif text-xl">{p.title}</p>
      <p className="mt-1 text-sm text-ink-soft">{p.text}</p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {p.choices.map((c, i) => (
          <ActionButton key={i} label={c.label} cost={c.cost || undefined} usesAction={false} reason={choiceBlocked(life, i)} onClick={() => commit(resolveEvent(data, life, i))} testId="choice" />
        ))}
      </div>
    </div>
  );
}

const STAT_LABELS: Record<keyof Stats, string> = { vitality: "Vitality", mood: "Mood", smarts: "Smarts", drive: "Drive", charisma: "Charisma" };
function StatBars({ stats }: { stats: Stats }) {
  return (
    <div className="card p-4" data-testid="stats">
      {(Object.keys(STAT_LABELS) as (keyof Stats)[]).map((k) => (
        <div key={k} className="mb-2 last:mb-0">
          <div className="mb-1 flex justify-between text-xs"><span className="text-ink-soft">{STAT_LABELS[k]}</span><span>{stats[k]}</span></div>
          <Bar value={stats[k]} label={STAT_LABELS[k]} />
        </div>
      ))}
    </div>
  );
}
function MiniStats({ stats }: { stats: Stats }) {
  return (
    <div className="grid grid-cols-5 gap-1 sm:w-full lg:hidden" aria-label="Stats">
      {(Object.keys(STAT_LABELS) as (keyof Stats)[]).map((k) => (
        <div key={k} className="text-center">
          <div className="text-[10px] text-muted">{STAT_LABELS[k]}</div>
          <div className="text-sm font-semibold">{stats[k]}</div>
          <div className="mx-1"><Bar value={stats[k]} label={STAT_LABELS[k]} /></div>
        </div>
      ))}
    </div>
  );
}

function Status({ life }: { life: Life }) {
  const h = life.home;
  return (
    <div className="card p-4 text-sm" data-testid="status">
      <Row k="Job" v={life.job ? `${life.job.title} · ${fmtMoney(life.job.salary)}/yr` : life.retirementIncome ? `Retired · ${fmtMoney(life.retirementIncome)}/yr` : "Unemployed"} />
      {life.job && <Row k="Employer" v={life.job.employer} />}
      <Row k="Education" v={EDUCATION_LABELS[life.education]} />
      {life.credentials.length > 0 && <Row k="Licenses" v={life.credentials.map((c) => CREDENTIAL_LABELS[c] ?? c).join(", ")} />}
      {life.study && <Row k="Studying" v={`${life.study.label} · ${life.study.yearsLeft} yr left`} />}
      <Row k="Home" v={h.kind === "parents" ? "With parents" : h.kind === "temp" ? `${h.label}${h.monthlyRent ? ` · ${fmtMoney(h.monthlyRent)}/mo` : ""}` : `${BEDROOMS[h.bedrooms]?.label ?? "Apartment"} · ${fmtMoney(h.monthlyRent)}/mo${h.roommate ? " (your half)" : ""}`} />
      <Row k="Car" v={life.car ? life.car.name : "No car"} />
      {life.recurring.length > 0 && <Row k="Ongoing" v={life.recurring.map((r) => r.label).join(", ")} />}
      {life.conditions.length > 0 && <Row k="Health" v={life.conditions.join(", ")} />}
    </div>
  );
}

function LifeLog({ life }: { life: Life }) {
  const byYear = useMemo(() => {
    const groups: { age: number; year: number; items: Life["log"] }[] = [];
    for (const e of life.log) {
      const g = groups[groups.length - 1];
      if (g && g.year === e.year) g.items.push(e);
      else groups.push({ age: e.age, year: e.year, items: [e] });
    }
    return groups.reverse();
  }, [life.log]);
  return (
    <ol className="flex flex-col gap-3" data-testid="life-log">
      {byYear.map((g) => (
        <li key={`${g.age}-${g.year}`} className="card p-3">
          <p className="text-xs font-semibold text-gold">Age {g.age} · {g.year}</p>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {g.items.map((e, i) => <li key={i} className={e.tone === "bad" ? "text-danger" : e.tone === "good" ? "text-mint" : "text-ink-soft"}>{e.text}</li>)}
          </ul>
        </li>
      ))}
    </ol>
  );
}

type TabProps = { data: GameData; life: Life; commit: (r: Result) => void };

// ------------------------------------------------------------------ money
function StatementTable({ s, title }: { s: Statement; title: string }) {
  const groups: [string, Statement["lines"]][] = [
    ["Income", s.lines.filter((x) => x.kind === "income")],
    ["Taxes", s.lines.filter((x) => x.kind === "tax")],
    ["Spending", s.lines.filter((x) => x.kind === "expense")],
    ["Borrowing & debt payments", s.lines.filter((x) => x.kind === "financing")],
  ];
  return (
    <div className="card p-4 text-sm" data-testid="statement">
      <p className="font-serif text-lg">{title}</p>
      <p className="text-xs text-muted">{s.metroName} · living-cost index {s.costIndex} (estimate) · age {s.age} · inflation {fmtPct(s.economy.inflation)}, unemployment {fmtPct(s.economy.unemployment)}{s.economy.like ? ` (like ${s.economy.like})` : ""}</p>
      <div className="mt-2"><Row k="Cash on January 1" v={fmtMoney(s.opening)} strong /></div>
      {groups.map(([name, lines]) => lines.length > 0 && (
        <div key={name} className="mt-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-gold">{name}</p>
          {lines.map((x) => <Row key={x.label} k={x.label} v={`${x.kind === "income" || (x.kind === "financing" && x.amount > 0) ? "+" : "−"}${fmtMoney(Math.abs(x.amount))}`} />)}
        </div>
      ))}
      <div className="mt-2 border-t border-line pt-1"><Row k="Cash on December 31" v={fmtMoney(s.closing)} strong /></div>
      <div className="mt-2 border-t border-line pt-2 text-xs text-ink-soft">
        <Row k={`Student loans (${fmtPct(s.rates.student)})`} v={`${fmtMoney(s.loans.student)}${s.interest.student ? ` · +${fmtMoney(s.interest.student)} interest` : ""}`} />
        <Row k={`Credit cards (${fmtPct(s.rates.card)} APR)`} v={`${fmtMoney(s.loans.card)}${s.interest.card ? ` · +${fmtMoney(s.interest.card)} interest` : ""}`} />
        <Row k={`Car loan (${fmtPct(s.rates.car)})`} v={`${fmtMoney(s.loans.car)}${s.interest.car ? ` · +${fmtMoney(s.interest.car)} interest` : ""}`} />
        <Row k="Net worth" v={fmtMoney(s.netWorth)} strong />
      </div>
    </div>
  );
}
function MoneyTab({ life, preview, commit }: { life: Life; preview: Statement | null; commit: (r: Result) => void }) {
  const [pick, setPick] = useState<number | null>(null);
  const history = [...life.statements].reverse();
  const shown = history.find((s) => s.year === pick) ?? history[0];
  return (
    <div className="flex flex-col gap-4" data-testid="money">
      <MoneyChart statements={life.statements} />
      <div className="card p-4 text-sm">
        <p className="font-serif text-lg">How you handle money</p>
        <p className="mt-2 text-xs text-muted">Lifestyle: the share you spend of what is left after taxes, rent, needs, car, tuition and minimum payments. It grows with income.</p>
        <div className="mt-1 grid grid-cols-3 gap-1">
          {(["frugal", "normal", "lavish"] as const).map((s: Lifestyle) => (
            <button key={s} type="button" onClick={() => commit(setLifestyle(life, s))} aria-pressed={life.lifestyle === s}
              className={`rounded-md border px-2 py-1 text-xs capitalize ${life.lifestyle === s ? "border-gold text-gold" : "border-line text-ink-soft"}`}>
              {s} · {Math.round(ASSUME.lifestyleShare[s] * 100)}%
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">Debt: minimum payments are always made; this decides what happens with spare cash.</p>
        <div className="mt-1 grid grid-cols-3 gap-1">
          {([["minimum", "Minimum only"], ["balanced", `Keep ${ASSUME.emergencyFundMonths} months saved`], ["aggressive", "Pay it all down"]] as [Repayment, string][]).map(([k, label]) => (
            <button key={k} type="button" onClick={() => commit(setRepayment(life, k))} aria-pressed={life.repayment === k} data-testid={`repay-${k}`}
              className={`rounded-md border px-2 py-1 text-xs ${life.repayment === k ? "border-gold text-gold" : "border-line text-ink-soft"}`}>
              {label}
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">Prices and wages follow the economy: since 2026 prices are up {fmtPct(life.economy.price - 1)} and wages {fmtPct(life.economy.wage - 1)}.</p>
      </div>
      {preview && <StatementTable s={preview} title={`Forecast for ${life.year} (if nothing unexpected happens)`} />}
      {shown && (
        <div>
          <div className="mb-2 flex flex-wrap gap-1">
            {history.slice(0, 15).map((s) => <button key={s.year} type="button" onClick={() => setPick(s.year)} className={`chip ${s.year === shown.year ? "border-gold text-gold" : ""}`}>{s.year}</button>)}
          </div>
          <StatementTable s={shown} title={`Statement for ${shown.year}`} />
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ jobs
function Jobs({ data, life, commit }: TabProps) {
  const [q, setQ] = useState("");
  const [qualified, setQualified] = useState(true);
  const m = metroOf(data, life);
  const list = m.jobs
    .map((j) => ({ j, c: jobCheck(life, j) }))
    .filter(({ j, c }) => (!qualified || c.ok) && (!q || j.title.toLowerCase().includes(q.toLowerCase())))
    .slice(0, 40);
  const act = blocked(life, 0);
  return (
    <div data-testid="jobs">
      {life.job && (
        <div className="card mb-4 p-4">
          <p className="font-serif text-lg">{life.job.title}</p>
          <p className="text-sm text-gold">{life.job.employer}</p>
          <p className="text-sm text-ink-soft">{fmtMoney(life.job.salary)}/yr · {life.job.years} yr here · performance {Math.round(life.job.performance)}/100</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <ActionButton label="Work harder" reason={act} onClick={() => commit(workHarder(life))} />
            <ActionButton label="Ask for a raise" reason={act} onClick={() => commit(askForRaise(life))} />
            <ActionButton label="Quit" usesAction={false} reason={blocked(life, 0, false)} onClick={() => commit(quitJob(life))} />
            {life.age >= 62 && <ActionButton label="Retire" usesAction={false} reason={blocked(life, 0, false)} onClick={() => commit(retire(life))} />}
          </div>
        </div>
      )}
      {!life.job && life.age >= 62 && !life.retirementIncome && <div className="mb-4"><ActionButton label="Claim Social Security" usesAction={false} reason={blocked(life, 0, false)} onClick={() => commit(retire(life))} /></div>}
      <div className="card mb-4 flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-medium">Side gig</p>
          <p className="text-xs text-muted">{life.car && life.age >= 21 ? `Drive for Uber / DoorDash: about ${fmtMoney(wx(life, 3000))}–${fmtMoney(wx(life, 6000))}` : `Deliver for DoorDash: about ${fmtMoney(wx(life, 1200))}–${fmtMoney(wx(life, 2500))}`}, taxed as self-employment</p>
        </div>
        <ActionButton label="Work a side gig" reason={act} onClick={() => commit(sideGig(life))} testId="side-gig" />
      </div>
      <p className="mb-3 text-xs text-muted">Big employers in {m.name}: {m.employers.map((e) => e.name).join(" · ")}. Job market: unemployment {fmtPct(life.economy.unemployment)}.</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input className="field sm:max-w-xs" placeholder="Search jobs in this city" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search jobs" />
        <label className="flex items-center gap-2 text-sm text-ink-soft">
          <input type="checkbox" checked={qualified} onChange={(e) => setQualified(e.target.checked)} /> Only jobs I qualify for
        </label>
      </div>
      <p className="mt-2 text-xs text-muted">Pay: real {m.name} wages (BLS OEWS May 2024{life.economy.wage > 1.001 ? `, grown ${fmtPct(life.economy.wage - 1)} with the economy since 2026` : ""}). A new job pays from the month you start (now: {MONTHS[monthOf(life)]}) and takes free time.</p>
      <ul className="mt-3 flex flex-col gap-2">
        {list.map(({ j, c }) => (
          <li key={j.soc} className="card flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between" data-testid="job-row">
            <div className="min-w-0">
              <p className="font-medium">{j.title}</p>
              <p className="text-xs text-muted">
                Median {fmtMoney(wx(life, j.wage.p50))} · range {fmtMoney(wx(life, j.wage.p10))}–{fmtMoney(wx(life, j.wage.p90))} · {EDUCATION_LABELS[j.education]}
                {j.experienceYears ? ` · ${j.experienceYears}+ yrs experience` : ""} · {j.employment.toLocaleString("en-US")} employed here
              </p>
            </div>
            <ActionButton label={c.ok ? `Apply (${Math.round(c.odds * 100)}% chance)` : "Apply"} aria={`Apply for ${j.title}`} reason={c.ok ? act : c.reason!} onClick={() => commit(applyForJob(data, life, j.soc))} />
          </li>
        ))}
        {!list.length && <li className="text-sm text-muted">No matching jobs. Untick “Only jobs I qualify for” to see what you would need.</li>}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ school
function School({ life, commit }: { life: Life; commit: (r: Result) => void }) {
  const all = programs(life);
  const act = blocked(life, 0);
  const section = (title: string, items: typeof all) => (
    <>
      <h3 className="mt-6 font-serif text-xl">{title}</h3>
      <ul className="mt-2 flex flex-col gap-2">
        {items.map((p) => (
          <li key={p.id} className="card flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between" data-testid="program">
            <div className="min-w-0">
              <p className="font-medium">{p.label}</p>
              <p className="text-xs text-muted">
                {p.credential ? `→ ${CREDENTIAL_LABELS[p.credential]}` : p.target !== undefined ? `→ ${EDUCATION_LABELS[p.target]}` : ""}
                {p.target !== undefined && p.credential ? ` + ${EDUCATION_LABELS[p.target]}` : ""} · {p.years} yr · ~{fmtMoney(p.tuition)}/yr (estimate)
                {p.exam ? ` · ends with the ${p.exam.name}` : ""}{p.partTime ? " · part-time (10 h/week)" : " · full-time (30 h/week)"}
                {life.brightFutures && p.kind === "degree" && (p.target ?? 0) <= 5 ? " · Bright Futures covers tuition" : ""}
                {p.requires.minSmarts ? " · competitive admission" : ""}
              </p>
            </div>
            <ActionButton label="Enroll" aria={`Enroll: ${p.label}`} reason={life.study ? "Finish your current program first" : p.locked ?? act} onClick={() => commit(enroll(life, p.id))} />
          </li>
        ))}
      </ul>
    </>
  );
  return (
    <div data-testid="school">
      {life.study && (
        <div className="card p-4">
          <p className="font-serif text-lg">{life.study.label}</p>
          <p className="text-sm text-ink-soft">{life.study.yearsLeft} year(s) left · {fmtMoney(life.study.tuitionPerYear)}/yr{life.study.exam ? ` · exam: ${life.study.exam.name}` : ""}</p>
          <div className="mt-3"><ActionButton label="Drop out" usesAction={false} reason={blocked(life, 0, false)} onClick={() => commit(dropOut(life))} /></div>
        </div>
      )}
      {life.credentials.length > 0 && <p className="mt-3 text-sm text-mint">Your licenses: {life.credentials.map((c) => CREDENTIAL_LABELS[c]).join(" · ")}</p>}
      {section("Degrees", all.filter((p) => p.kind === "degree"))}
      {section("Career training and licenses", all.filter((p) => p.kind === "training"))}
      <p className="mt-3 text-xs text-muted">Full-time programs leave less free time and hurt work performance. Federal student loans are deferred while you are in a degree program. Costs are estimates until College Scorecard data is added.</p>
    </div>
  );
}

// ------------------------------------------------------------------ home
function HomeTab({ data, life, commit }: TabProps) {
  const m = metroOf(data, life);
  const [housing, setHousing] = useState<MoveHousing>("studio");
  const act = blocked(life, 0);
  const h = life.home;
  const share = Math.round(rentOf(life, m, "br2") / 2);
  const shareCheck = rentCheck(life, share);
  return (
    <div data-testid="home">
      {h.kind === "temp" && <p className="card mb-4 p-3 text-sm text-warn">You are living in temporary housing: {h.label}. Rent a place when you qualify.</p>}
      <h3 className="font-serif text-xl">Rent in {m.name}</h3>
      <p className="text-xs text-muted">HUD Fair Market Rents FY2026 (rent + utilities, ~40th percentile){life.economy.price > 1.001 ? `, up ${fmtPct(life.economy.price - 1)} with prices since 2026` : ""}. Landlords want income of 3× rent or a year saved, plus deposit + first month. The deposit comes back when you leave (minus wear).</p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {BEDROOMS.map((b) => {
          const monthly = rentOf(life, m, b.key);
          const c = rentCheck(life, monthly);
          const current = h.kind === "rent" && h.bedrooms === b.bedrooms && !h.roommate;
          return (
            <li key={b.key} className="card flex flex-col gap-2 p-3">
              <div><p className="font-medium">{b.label}</p><p className="text-xs text-muted">{fmtMoney(monthly)}/month · deposit {fmtMoney(monthly)}</p></div>
              {current ? <span className="chip self-start">Current</span> : <ActionButton label="Rent" aria={`Rent a ${b.label}`} cost={monthly} reason={c.ok ? act : c.reason!} onClick={() => commit(rentHome(data, life, b.bedrooms))} />}
            </li>
          );
        })}
        <li className="card flex flex-col gap-2 p-3">
          <div><p className="font-medium">2-bedroom with a roommate</p><p className="text-xs text-muted">Your half: {fmtMoney(share)}/month · deposit {fmtMoney(share)}</p></div>
          {h.kind === "rent" && h.roommate ? <span className="chip self-start">Current</span> : <ActionButton label="Find a roommate" cost={share} reason={shareCheck.ok ? act : shareCheck.reason!} onClick={() => commit(rentHome(data, life, 2, true))} testId="roommate" />}
        </li>
      </ul>
      {h.kind !== "parents" && <div className="mt-3"><ActionButton label="Move back in with parents" reason={act} onClick={() => commit(moveBackHome(life))} /></div>}

      <h3 className="mt-8 font-serif text-xl">Move to another city</h3>
      <p className="text-xs text-muted">Movers about {fmtMoney(px(life, ASSUME.movingCost))} (estimate). You leave your job and school, so landlords judge you on savings.</p>
      <fieldset className="mt-2 flex flex-wrap gap-1">
        <legend className="mb-1 text-xs text-muted">Where you&apos;ll stay at first</legend>
        {([["studio", "Studio"], ["roommate", "Roommate"], ["motel", "Extended-stay motel"], ["couch", "Friend's couch"]] as [MoveHousing, string][]).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setHousing(k)} aria-pressed={housing === k} className={`chip ${housing === k ? "border-gold text-gold" : ""}`}>{label}</button>
        ))}
      </fieldset>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {data.metros.filter((x) => x.slug !== m.slug).map((x) => {
          const q = moveQuote(data, life, x.slug, housing);
          return (
            <li key={x.slug} className="card flex flex-col gap-2 p-3">
              <div className="min-w-0">
                <p className="font-medium">{x.name}</p>
                <p className="text-xs text-muted">{q.label}{q.monthly ? ` · ${fmtMoney(q.monthly)}/mo` : ""} · 1BR {fmtMoney(rentOf(life, x, "br1"))} · hurricanes {Math.round(x.hurricaneAnnualProbability * 100)}%/yr</p>
              </div>
              <ActionButton label={`Move to ${x.name}`} cost={q.cost} reason={q.ok ? act : q.reason!} onClick={() => commit(moveCity(data, life, x.slug, housing))} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ car
function Garage({ data, life, commit }: TabProps) {
  const [financed, setFinanced] = useState(true);
  return (
    <div data-testid="garage">
      {life.car ? (
        <div className="card mb-4 p-4">
          <p className="font-serif text-lg">{life.car.name}</p>
          <p className="text-sm text-ink-soft">Worth about {fmtMoney(life.car.value)}{life.car.loan > 0 ? ` · loan balance ${fmtMoney(life.car.loan)} (${fmtMoney(life.car.annualPayment / 12)}/month)` : " · paid off"}</p>
          <div className="mt-3"><ActionButton label="Sell it" usesAction={false} reason={blocked(life, 0, false)} onClick={() => commit(sellCar(data, life))} /></div>
        </div>
      ) : (
        <p className="mb-4 text-sm text-ink-soft">No car. In Florida that means buses, rides and rental cars for trips.</p>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Pay with</span>
        <button type="button" className={financed ? "btn-primary" : "btn"} onClick={() => setFinanced(true)}>Auto loan (60 mo, {fmtPct(ASSUME.carLoanRate[life.difficulty])})</button>
        <button type="button" className={!financed ? "btn-primary" : "btn"} onClick={() => setFinanced(false)}>Cash</button>
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {data.cars.map((c) => {
          const q = carQuote(data, life, c.id);
          return (
            <li key={c.id} className="card flex flex-col gap-1 p-3" data-testid="car">
              <p className="font-medium">{c.name}</p>
              <p className="text-xs text-muted">{fmtMoney(q.price)} · {fmtMoney(q.total)} with tax and fees{q.tradeIn ? ` · trade-in ${fmtMoney(q.tradeIn)}` : ""}</p>
              <p className="text-xs text-ink-soft">{financed ? `${fmtMoney(q.down)} down + ${fmtMoney(q.monthly)}/month · ` : ""}insurance + gas ~{fmtMoney(q.yearlyRunning)}/yr</p>
              <ActionButton label="Buy" aria={`Buy ${c.name}`} cost={financed ? q.down : q.cashNeeded} reason={carCheck(data, life, c.id, financed)} onClick={() => commit(buyCar(data, life, c.id, financed))} />
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-muted">Prices are approximate 2026 starting prices grown with inflation; insurance and running costs are estimates (Florida insurance is among the priciest in the US; drivers under 25 pay more).</p>
    </div>
  );
}

// ------------------------------------------------------------------ people
function People({ life, commit }: { life: Life; commit: (r: Result) => void }) {
  const act = blocked(life, 0);
  return (
    <div data-testid="people">
      <p className="mb-3 text-xs text-muted">Your family. Their jobs and pay are real occupations in your city. Closeness fades if you don&apos;t spend time together.</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {life.people.map((p) => (
          <li key={p.id} className="card flex flex-col gap-2 p-3" data-testid="person">
            <div>
              <p className="font-medium">{p.name} <span className="text-xs text-muted">· {relation(p).replace("Your ", "")}{p.alive ? `, ${ageOf(life, p)}` : ""}</span></p>
              {p.alive ? (
                <p className="text-xs text-muted">{p.job ? `${p.job.title} · ${fmtMoney(p.job.salary)}/yr` : ageOf(life, p) >= 66 ? "Retired" : "Not working"}{p.conditions.length ? ` · ${p.conditions.join(", ")}` : ""}</p>
              ) : (
                <p className="text-xs text-muted">Died in {p.deathYear} at {(p.deathYear ?? life.year) - p.birthYear}, of {p.causeOfDeath}.</p>
              )}
            </div>
            {p.alive && (
              <>
                <div className="text-[11px] text-ink-soft"><span>Closeness {p.closeness}</span><Bar value={p.closeness} label={`Closeness with ${firstName(p)}`} /></div>
                <div className="text-[11px] text-ink-soft"><span>Health {p.vitality}</span><Bar value={p.vitality} label={`${firstName(p)}'s health`} /></div>
                <div className="flex flex-wrap gap-2">
                  <ActionButton label="Spend time together" aria={`Spend time with ${firstName(p)}`} reason={act} onClick={() => commit(spendTimeWith(life, p.id))} />
                  <ActionButton label="Ask for money" aria={`Ask ${firstName(p)} for money`} usesAction={false} reason={askBlocked(life, p)} onClick={() => commit(askForMoney(life, p.id))} />
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------------ activities
function ActivityCard({ a, life, onGo }: { a: GameActivity; life: Life; onGo: () => void }) {
  const q = activityQuote(life, a);
  return (
    <li className="card flex overflow-hidden" data-testid="activity">
      {a.image ? (
        // eslint-disable-next-line @next/next/no-img-element -- Wikimedia serves sized thumbnails
        <img src={a.image} alt="" loading="lazy" className="h-auto w-20 shrink-0 object-cover sm:w-28" />
      ) : (
        <div className="w-20 shrink-0 bg-navy-700 sm:w-28" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-3">
        <p className="font-medium leading-tight">{a.name}{life.visited.includes(a.slug) && <span className="ml-1 text-xs text-mint">✓ visited</span>}</p>
        <p className="text-[11px] text-muted">{a.place ? `${a.place} · ` : ""}{tripText(q, a.distance.roadKm)}</p>
        {a.summary && (
          <details className="text-xs text-ink-soft">
            <summary className="cursor-pointer text-muted"><span className="line-clamp-2 inline">{a.summary}</span></summary>
            <p className="mt-1">{a.summary}</p>
          </details>
        )}
        <div className="mt-auto pt-1"><ActionButton label="Go" aria={`Visit ${a.name}`} cost={q.total} reason={blocked(life, q.total)} onClick={onGo} /></div>
      </div>
    </li>
  );
}
const TIERS = ["in town", "nearby", "day trip", "overnight"] as const;
function Activities({ data, life, commit }: TabProps) {
  const m = metroOf(data, life);
  const groups = TIERS.map((t) => [t, m.activities.filter((a) => tier(a.distance.roadKm) === t)] as const).filter(([, items]) => items.length);
  return (
    <div data-testid="activities">
      <h3 className="font-serif text-xl">Go to a game</h3>
      <p className="text-xs text-muted">Local teams. Tickets are estimates (cheap seats + parking and food) plus getting there.</p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {m.teams.map((t) => {
          const q = gameQuote(life, t);
          return (
            <li key={t.name} className="card flex flex-col gap-2 p-3" data-testid="team">
              <div className="min-w-0">
                <p className="font-medium">{t.name}{life.gamesSeen.includes(t.name) && <span className="ml-1 text-xs text-mint">✓</span>}</p>
                <p className="text-xs text-muted">{t.league}{t.venue ? ` · ${t.venue}` : ""} · {tripText(q, t.distanceKm ? Math.round(t.distanceKm * 1.3) : undefined)}</p>
              </div>
              <ActionButton label="Go to a game" aria={`Go to a ${t.name} game`} cost={q.total} reason={blocked(life, q.total)} onClick={() => commit(attendGame(data, life, t.name))} />
            </li>
          );
        })}
      </ul>
      <p className="mt-6 text-xs text-muted">Real places (Wikidata/Wikipedia). Road distances and drive times are estimates (straight line × 1.3). Entry costs and effects are estimates.</p>
      {groups.map(([t, items]) => (
        <section key={t}>
          <h3 className="mt-6 font-serif text-xl capitalize">{t}</h3>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">{items.map((a) => <ActivityCard key={a.slug} a={a} life={life} onGo={() => commit(doActivity(data, life, a.slug))} />)}</ul>
        </section>
      ))}
      <h3 className="mt-8 font-serif text-xl">Trips: national parks and protected areas</h3>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">{m.trips.map((a) => <ActivityCard key={a.slug} a={a} life={life} onGo={() => commit(doActivity(data, life, a.slug))} />)}</ul>
    </div>
  );
}

// ------------------------------------------------------------------ outdoors
const OUTING_LABEL: Record<Outing, string> = { freshwater: "Fish (freshwater)", shore: "Fish from shore", charter: "Offshore charter", hunt: "Hunt" };
function Outdoors({ data, life, commit }: TabProps) {
  const m = metroOf(data, life);
  const exempt = licenseExempt(life);
  const safetyNeeded = life.birthYear > data.hunterSafetyBornAfter && !life.hunterSafety;
  const lifeList = Object.entries(life.lifeList).sort((a, b) => b[1] - a[1]);
  const hsCost = px(life, ASSUME.hunterSafetyCourse);
  return (
    <div data-testid="outdoors">
      <div className="card p-4 text-sm">
        <p className="font-serif text-lg">Licenses and permits ({life.year})</p>
        {exempt ? (
          <p className="mt-2 text-mint">At {life.age}, Florida residents don&apos;t need fishing or hunting licenses.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {data.licenses.map((x) => {
              const owned = x.grants.every((g) => hasLicense(life, g));
              const needsSafety = x.grants.includes("hunting") && safetyNeeded;
              const cost = licensePrice(life, x);
              return (
                <li key={x.id} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-ink-soft">{x.label}{x.note ? <span className="text-xs text-muted"> — {x.note}</span> : null}</span>
                  {owned ? <span className="chip self-start border-mint text-mint">✓ {life.year}</span> : (
                    <ActionButton label={x.cost ? "Buy" : "Get"} aria={`Get ${x.label}`} cost={cost} usesAction={false} reason={needsSafety ? "Take hunter safety first" : blocked(life, cost, false)} onClick={() => commit(buyLicense(data, life, x.id))} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {life.hunterSafety ? <span className="chip border-mint text-mint">Hunter safety ✓</span> : safetyNeeded ? (
            <ActionButton label="Take hunter safety course" cost={hsCost} reason={blocked(life, hsCost)} onClick={() => commit(takeHunterSafety(life))} />
          ) : null}
        </div>
        <p className="mt-2 text-xs text-muted">FWC resident prices. Under 16 and 65+ are exempt. A charter boat&apos;s license covers its customers. Hunter safety is required if born after {data.hunterSafetyBornAfter}.</p>
      </div>

      <h3 className="mt-6 font-serif text-xl">Spots near {m.name}</h3>
      <ul className="mt-3 flex flex-col gap-2">
        {m.spots.map((s) => (
          <li key={s.name} className="card p-3" data-testid="spot">
            <p className="font-medium">{s.name}</p>
            <p className="text-xs text-muted">{s.distance ? `${s.distance.roadKm} km by road (est.), ~${s.distance.driveMin} min` : ""}{s.publicHuntingLand ? " · public hunting land" : ""}</p>
            <div className="mt-2 flex flex-col gap-2">
              {outingsAt(s).map((o) => {
                const q = outingQuote(life, s, o);
                const species = spotSpecies(data, s, o);
                return (
                  <div key={o} className="flex flex-col gap-1 border-t border-line pt-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs text-ink-soft"><span className="text-ink">{OUTING_LABEL[o]}:</span> {species.map((x) => x.common).join(", ") || "—"}</p>
                    <ActionButton label={OUTING_LABEL[o]} aria={`${OUTING_LABEL[o]} at ${s.name}`} cost={q.total} reason={outingNeeds(data, life, s, o) ?? blocked(life, q.total)} onClick={() => commit(goOutdoors(data, life, s.name, o))} />
                  </div>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
      <h3 className="mt-6 font-serif text-xl">Your life list</h3>
      {lifeList.length ? (
        <ul className="mt-2 flex flex-wrap gap-2" data-testid="life-list">
          {lifeList.map(([name, n]) => {
            const sp = data.species.find((s) => s.common === name);
            return <li key={name} className="chip">{sp?.wikipedia ? <a href={sp.wikipedia} target="_blank" rel="noreferrer">{name}</a> : name} <span className="text-muted">×{n}</span></li>;
          })}
        </ul>
      ) : <p className="mt-2 text-sm text-muted">Nothing caught yet.</p>}
      <p className="mt-3 text-xs text-muted">Species are real (verified on Wikidata by scientific name); which spot holds which species and the catch odds are game assumptions. Seasons, bag limits and gear come later.</p>
    </div>
  );
}

// ------------------------------------------------------------------ health
function Health({ life, commit }: { life: Life; commit: (r: Result) => void }) {
  const items: { label: string; run: () => Result; hint: string; cost: number; extra?: string | null }[] = [
    { label: "Work out", run: () => workout(life), hint: "+Vitality", cost: gymCost(life) },
    { label: "See a doctor", run: () => seeDoctor(life), hint: life.job ? "Copay with your employer's insurance" : "No insurance: full price", cost: doctorCost(life) },
    { label: "Study on your own", run: () => study(life), hint: "+Smarts", cost: 0 },
    { label: "Hang out with friends", run: () => socialize(life), hint: "+Charisma, +Mood", cost: 0 },
    { label: "Night out", run: () => nightOut(life), hint: "Fun; risky if you drive home", cost: nightOutCost(life), extra: life.age < 21 ? "Florida's drinking age is 21" : null },
  ];
  return (
    <ul className="grid gap-2 sm:grid-cols-2" data-testid="health">
      {items.map((a) => (
        <li key={a.label} className="card flex flex-col gap-2 p-3">
          <div><p className="font-medium">{a.label}</p><p className="text-xs text-muted">{a.hint}</p></div>
          <ActionButton label={a.label} cost={a.cost} reason={a.extra ?? blocked(life, a.cost)} onClick={() => commit(a.run())} />
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ end
function Obituary({ data, life, onMenu }: { data: GameData; life: Life; onMenu: () => void }) {
  const m = metroOf(data, life);
  const jobs = life.log.filter((e) => e.text.startsWith("Hired!")).length;
  return (
    <div className="container-page pt-8" data-testid="obituary">
      <p className="eyebrow">Obituary</p>
      <h1 className="mt-2 text-4xl">{life.name}</h1>
      <p className="mt-1 text-ink-soft">{life.birthYear} – {life.year} · died at {life.age} in {m.name}, Florida, of {life.causeOfDeath}.</p>
      <div className="card mt-6 grid gap-1 p-4 text-sm sm:max-w-md">
        <Row k="Education" v={EDUCATION_LABELS[life.education]} />
        {life.credentials.length > 0 && <Row k="Licenses" v={life.credentials.map((c) => CREDENTIAL_LABELS[c]).join(", ")} />}
        <Row k="Years worked" v={String(life.workYears)} />
        <Row k="Jobs held" v={String(jobs)} />
        <Row k="Net worth" v={fmtMoney(netWorth(life))} />
        <Row k="Places visited" v={String(life.visited.length)} />
        <Row k="Teams seen live" v={String(life.gamesSeen.length)} />
        <Row k="Species on life list" v={String(Object.keys(life.lifeList).length)} />
        <Row k="Arrests / tickets" v={`${life.record.arrests} / ${life.record.tickets}`} />
      </div>
      <div className="mt-6"><MoneyChart statements={life.statements} /></div>
      <button type="button" className="btn-primary mt-6 min-h-12 px-8" onClick={onMenu} data-testid="new-life-button">Your lives</button>
      <h2 className="mt-10 font-serif text-2xl">The story</h2>
      <div className="mt-3"><LifeLog life={life} /></div>
    </div>
  );
}

function Sources({ data }: { data: GameData }) {
  return (
    <footer className="mt-10 border-t border-line pt-4 text-xs text-muted">
      <p>Real data: {data.sources.map((s, i) => <span key={s.url}>{i ? " · " : ""}<a href={s.url} target="_blank" rel="noreferrer">{s.label}</a></span>)}.</p>
      <p className="mt-1">Event odds, living costs, tuition, travel costs and stat effects are game estimates. Lives are saved in this browser (export them to keep a copy).</p>
    </footer>
  );
}
