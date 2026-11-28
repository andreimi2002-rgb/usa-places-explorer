"use client";

import Link from "next/link";
import { useState } from "react";
import { ro } from "../locale/ro";
import { counters, emptyProgress, importSave, progressOf } from "../progress";
import type { RouteSummary } from "../types";
import { useSave } from "./use-save";

export function Passport({ routes }: { routes: RouteSummary[] }) {
  const [save, setSave] = useSave();
  const [msg, setMsg] = useState<string | null>(null);
  if (!save) return <p className="container-page pt-10 text-muted">…</p>;
  const all = routes.flatMap((r) => progressOf(save, r.id).stamps);

  const exportSave = () => {
    const blob = new Blob([JSON.stringify(save, null, 1)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `road-trip-america-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="container-page pt-6" data-testid="passport">
      <p className="eyebrow">{ro.appName}</p>
      <h1 className="mt-1 text-4xl">{ro.passport}</h1>

      <h2 className="mt-6 font-serif text-2xl">{ro.chapterList}</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {routes.map((r) => {
          const p = progressOf(save, r.id);
          const c = counters(r, p);
          return (
            <li key={r.id} className="card p-4">
              <p className="text-xs text-muted">{ro.chapter(r.chapter)}</p>
              <p className="font-serif text-xl">{r.title} · {r.subtitle}</p>
              <p className="mt-1 text-sm text-ink-soft">{c.stops}/{c.totalStops} {ro.stopsVisited} · {c.miles}/{c.totalMiles} {ro.milesDriven} · {c.stages}/{c.totalStages} {ro.stagesDone}</p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-navy-700"><div className="h-full bg-gold" style={{ width: `${(c.stops / c.totalStops) * 100}%` }} /></div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href={`/trip/${r.id}`} className="btn-primary min-h-9 text-xs">{ro.open}</Link>
                <button type="button" className="btn min-h-9 text-xs" onClick={() => {
                  if (window.confirm(ro.resetConfirm)) setSave({ ...save, routes: { ...save.routes, [r.id]: emptyProgress() } });
                }}>{ro.resetRoute}</button>
              </div>
            </li>
          );
        })}
      </ul>

      <h2 className="mt-8 font-serif text-2xl">Ștampile ({all.length})</h2>
      {all.length ? (
        <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" data-testid="stamps">
          {all.map((s) => (
            <li key={s.id} className={`flex flex-col items-center rounded-full border-2 p-3 text-center ${s.kind === "stop" ? "border-line" : "border-gold"}`}>
              <span className="text-[10px] uppercase tracking-wider text-muted">{ro.stampKinds[s.kind]}</span>
              <span className="text-sm font-medium leading-tight">{s.label}</span>
              <span className="text-[10px] text-muted">{s.earnedAt}</span>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-sm text-muted">{ro.noStamps}</p>}

      {routes.map((r) => {
        const p = progressOf(save, r.id);
        const withNotes = r.stops.filter((s) => p.visited.includes(s.id));
        if (!withNotes.length) return null;
        return (
          <section key={r.id}>
            <h2 className="mt-8 font-serif text-2xl">{ro.journal}: {r.title}</h2>
            <ul className="mt-3 flex flex-col gap-2">
              {withNotes.map((s) => {
                const n = p.notes[s.id];
                return (
                  <li key={s.id} className="card p-3 text-sm">
                    <Link href={`/trip/${r.id}/${s.id}`} className="font-medium">{s.title}</Link>
                    <span className="text-xs text-muted"> · {ro.exit} {s.exits.map((e) => e.ref).join("/")}</span>
                    {n?.liked && <p className="mt-1"><span className="text-xs text-muted">{ro.liked}: </span>{n.liked}</p>}
                    {n?.wantToSee && <p className="mt-1"><span className="text-xs text-muted">{ro.wantToSee}: </span>{n.wantToSee}</p>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <div className="mt-8 flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={exportSave} data-testid="export">{ro.exportSave}</button>
        <label className="btn cursor-pointer">
          {ro.importSave}
          <input type="file" accept="application/json,.json" className="sr-only" data-testid="import" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const s = importSave(await f.text());
            if (s) {
              setSave(s);
              setMsg(ro.importOk);
            } else setMsg(ro.importBad);
          }} />
        </label>
      </div>
      {msg && <p className="mt-2 text-sm" role="status">{msg}</p>}
    </div>
  );
}
