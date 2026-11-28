"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { ro } from "../locale/ro";
import { arrive, counters, nextStop, progressOf } from "../progress";
import type { RouteSummary } from "../types";
import { TripMap, nearestIndex, type MapStop } from "./trip-map";
import { useSave } from "./use-save";

export function TripHome({ route }: { route: RouteSummary }) {
  const [save, setSave] = useSave();
  const router = useRouter();
  const p = save ? progressOf(save, route.id) : null;
  const next = p ? nextStop(route, p) : null;
  const last = p?.visited.length ? route.stops.find((s) => s.id === p.visited[p.visited.length - 1]) : undefined;
  const c = p ? counters(route, p) : null;

  const mapStops: MapStop[] = useMemo(
    () => route.stops.map((s) => ({ id: s.id, title: s.title, lat: s.lat, lon: s.lon, status: !p ? "locked" : s.id === last?.id ? "here" : p.visited.includes(s.id) ? "visited" : s.id === next?.id ? "next" : "locked" })),
    [route.stops, p, last?.id, next?.id],
  );
  const drivenTo = last ? nearestIndex(route.line, last.lat, last.lon) : -1;

  const drive = () => {
    if (!save || !p || !next) return;
    const { progress } = arrive(route, p, next.id);
    setSave({ ...save, routes: { ...save.routes, [route.id]: progress } });
    router.push(`/trip/${route.id}/${next.id}?arrived=1`);
  };

  return (
    <div className="container-page pt-6" data-testid="trip-home">
      <p className="eyebrow">{ro.appName} · {ro.chapter(route.chapter)}</p>
      <h1 className="mt-1 text-3xl sm:text-4xl">{route.title} <span className="text-ink-soft">· {route.subtitle}</span></h1>
      <p className="mt-2 max-w-2xl text-sm text-ink-soft">{route.description}</p>
      {route.status === "draft" && <p className="mt-2 text-xs text-warn">{ro.draft}</p>}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          <TripMap line={route.line} drivenTo={drivenTo} stops={mapStops} height={420} label={`${route.title}: ${ro.map}`}
            onStopClick={(id) => { if (p?.visited.includes(id) || id === next?.id) router.push(`/trip/${route.id}/${id}`); }} />
        </div>
        <aside className="flex flex-col gap-3">
          {!p ? (
            <p className="text-muted">…</p>
          ) : next ? (
            <button type="button" className="btn-primary min-h-14 flex-col gap-0 text-base" onClick={drive} data-testid="next-stop">
              {p.visited.length ? ro.nextStop : ro.startTrip}
              <span className="block text-xs font-normal opacity-80">{next.title} · {ro.exit} {next.exits.map((e) => e.ref).join("/")} · {ro.mile} {next.mile}</span>
            </button>
          ) : (
            <p className="card border-gold p-4 text-center font-serif text-xl text-gold" data-testid="chapter-done">{ro.chapterDone}</p>
          )}
          {last && <Link href={`/trip/${route.id}/${last.id}`} className="btn">{ro.continueAt(last.title)}</Link>}
          {c && (
            <dl className="card grid grid-cols-2 gap-3 p-4 text-sm" data-testid="progress">
              <Stat v={`${c.miles} / ${c.totalMiles}`} l={ro.milesDriven} />
              <Stat v={`${c.stops} / ${c.totalStops}`} l={ro.stopsVisited} />
              <Stat v={`${c.stages} / ${c.totalStages}`} l={ro.stagesDone} />
              <Stat v={String(c.cities)} l={ro.cities} />
              <Stat v={String(c.states)} l={ro.states} />
              <Stat v={String(c.travelCenters)} l={ro.travelCenters} />
              <div className="col-span-2">
                <div className="h-2 overflow-hidden rounded-full bg-navy-700" role="progressbar" aria-valuenow={c.stops} aria-valuemin={0} aria-valuemax={c.totalStops} aria-label={ro.progress}>
                  <div className="h-full rounded-full bg-gold" style={{ width: `${(c.stops / c.totalStops) * 100}%` }} />
                </div>
              </div>
            </dl>
          )}
          <Link href="/trip/passport" className="btn">{ro.passport} →</Link>
        </aside>
      </div>

      <h2 className="mt-8 font-serif text-2xl">{ro.stages}</h2>
      <ol className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="stages">
        {route.stages.map((st, i) => {
          const stops = route.stops.filter((s) => s.stage === st.id);
          const done = p ? stops.every((s) => p.visited.includes(s.id)) : false;
          return (
            <li key={st.id} className={`card p-3 ${done ? "border-mint/60" : ""}`}>
              <p className="text-xs text-muted">{ro.stageOf(i + 1, route.stages.length)}{done ? " · ✓" : ""}</p>
              <p className="font-medium">{st.name}</p>
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {stops.map((s) => {
                  const v = p?.visited.includes(s.id);
                  const isNext = s.id === next?.id;
                  return (
                    <li key={s.id} className="flex items-baseline justify-between gap-2">
                      {v ? <Link href={`/trip/${route.id}/${s.id}`} className="min-w-0 truncate">{s.title}</Link> : <span className={`min-w-0 truncate ${isNext ? "text-gold" : "text-muted"}`}>{s.title}</span>}
                      <span className="shrink-0 text-xs text-muted">{v ? `✓ ${ro.visited}` : isNext ? "→" : `${ro.exit} ${s.exits.map((e) => e.ref).join("/")}`}</span>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ol>
      <TripSources route={route} />
    </div>
  );
}

function Stat({ v, l }: { v: string; l: string }) {
  return (
    <div>
      <dd className="text-lg font-semibold">{v}</dd>
      <dt className="text-xs text-muted">{l}</dt>
    </div>
  );
}

export function TripSources({ route }: { route: Pick<RouteSummary, "sources"> }) {
  return (
    <footer className="mt-10 border-t border-line pt-4 text-xs text-muted" data-testid="trip-sources">
      <p className="font-semibold text-ink-soft">{ro.sources}</p>
      <p className="mt-1">
        {ro.attributionOsm} (<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">openstreetmap.org/copyright</a>; {ro.osmDataAsOf(route.sources.osm.dataTimestamp.slice(0, 10))}, relation {route.sources.osm.relation}).
      </p>
      <p>Hartă: <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> © <a href="https://openmaptiles.org" target="_blank" rel="noreferrer">OpenMapTiles</a>, date OpenStreetMap.</p>
      <p>{ro.censusSource}. {ro.wikiSource}.</p>
    </footer>
  );
}
