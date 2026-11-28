"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { ro } from "../locale/ro";
import { arrive, nextStop, progressOf, reachable, setNote } from "../progress";
import { CATEGORIES, type RouteSummary, type TripPlace, type TripStop } from "../types";
import { CATEGORY_COLORS, TripMap, nearestIndex, type MapPlace } from "./trip-map";
import { TripSources } from "./trip-home";
import { useSave } from "./use-save";

export function StopView({ route, stop }: { route: RouteSummary; stop: TripStop }) {
  const [save, setSave] = useSave();
  const router = useRouter();
  const arrived = useSearchParams().get("arrived") === "1";
  const p = save ? progressOf(save, route.id) : null;
  const idx = route.stops.findIndex((s) => s.id === stop.id);
  const stageIdx = route.stages.findIndex((s) => s.id === stop.stage);
  const prev = idx > 0 ? route.stops[idx - 1] : undefined;
  const next = p ? nextStop(route, p) : null;
  const places = useMemo<MapPlace[]>(() => CATEGORIES.flatMap((c) => (stop.places[c]?.items ?? []).map((x) => ({ id: x.osm, name: x.name, lat: x.lat, lon: x.lon, category: c }))), [stop]);
  const center = useMemo<[number, number]>(() => [stop.lon, stop.lat], [stop.lon, stop.lat]);
  const drivenTo = useMemo(() => nearestIndex(route.line, stop.lat, stop.lon), [route.line, stop.lat, stop.lon]);

  if (!save || !p) return <p className="container-page pt-10 text-muted">…</p>;
  if (!reachable(route, p, stop.id)) {
    return (
      <div className="container-page pt-10" data-testid="stop-locked">
        <p className="eyebrow">{route.title}</p>
        <h1 className="mt-2 text-3xl">{ro.notReachedTitle}</h1>
        <p className="mt-2 text-ink-soft">{ro.notReachedText}</p>
        <Link href={`/trip/${route.id}`} className="btn-primary mt-4">{ro.goToRoute}</Link>
      </div>
    );
  }
  const visited = p.visited.includes(stop.id);
  const note = p.notes[stop.id] ?? { liked: "", wantToSee: "" };
  const stampsHere = p.stamps.filter((s) => s.atStop === stop.id);
  const update = (patch: Partial<typeof note>) => setSave({ ...save, routes: { ...save.routes, [route.id]: setNote(p, stop.id, patch) } });
  const driveNext = () => {
    if (!next) return;
    const { progress } = arrive(route, p, next.id);
    setSave({ ...save, routes: { ...save.routes, [route.id]: progress } });
    router.push(`/trip/${route.id}/${next.id}?arrived=1`);
  };

  return (
    <div className="container-page pt-6" data-testid="stop-page">
      <p className="text-xs text-muted">
        <Link href={`/trip/${route.id}`}>{route.title}</Link> · {ro.stageOf(stageIdx + 1, route.stages.length)}: {route.stages[stageIdx]?.name} · {ro.stopOf(idx + 1, route.stops.length)}
      </p>
      {arrived && visited && <p className="mt-2 text-sm text-gold" role="status">{ro.arrived(stop.title)}</p>}
      <h1 className="mt-1 text-3xl sm:text-4xl" data-testid="stop-title">{stop.title}</h1>
      <p className="mt-1 text-sm text-ink-soft" data-testid="stop-header">
        {stop.exits.map((e) => (
          <span key={e.osmNode} className="mr-2 inline-block rounded bg-[#0b6b3a] px-1.5 py-0.5 text-xs font-semibold text-white" title={e.destinations.join(" · ")}>{ro.exit} {e.ref}</span>
        ))}
        {stop.town.name}{stop.town.county ? `, ${stop.town.county}` : ""}, {route.stateName} · {ro.mile} {stop.mile} / {route.lengthMiles}
      </p>
      {stop.exits.some((e) => e.destinations.length || e.exitTo) && (
        <p className="mt-1 text-xs text-muted">{stop.exits.map((e) => [e.exitTo, ...e.destinations].filter(Boolean).join(" · ")).filter(Boolean).join(" | ")}</p>
      )}
      {stop.finish && <p className="mt-2 text-sm text-gold">{route.finish.note}</p>}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <TripMap line={route.line} drivenTo={drivenTo} places={places} center={center} zoom={12.5} height={340} label={`${stop.title}: ${ro.map}`} />
        <aside className="flex flex-col gap-3">
          <div className="card p-4 text-sm" data-testid="town-facts">
            <p className="font-serif text-lg">{stop.town.name}</p>
            <p className="text-xs text-muted">{stop.town.typeLabel}{stop.town.county ? ` · ${stop.town.county}` : ""} · {stop.town.distanceKm} km {ro.fromExit}</p>
            {stop.town.population && (
              <p className="mt-2">{ro.population}: <strong>{stop.town.population.value.toLocaleString("en-US")}</strong> <span className="text-xs text-muted">({stop.town.population.asOf}, U.S. Census Bureau)</span></p>
            )}
            <Link href={`/places/${stop.town.slug}`} className="mt-2 inline-block text-xs">{ro.inEncyclopedia} →</Link>
          </div>
          {stampsHere.length > 0 && (
            <div className="card border-gold p-4" data-testid="stamps-here">
              <p className="text-xs font-semibold uppercase tracking-wide text-gold">{ro.newStamps}</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {stampsHere.map((s) => <li key={s.id} className="chip border-gold text-gold">{ro.stampKinds[s.kind]}: {s.label}</li>)}
              </ul>
            </div>
          )}
          <div className="flex flex-col gap-2">
            {next && visited && p.visited[p.visited.length - 1] === stop.id && (
              <button type="button" className="btn-primary min-h-12 flex-col gap-0" onClick={driveNext} data-testid="next-stop">{ro.nextStop}<span className="block text-xs font-normal opacity-80">{next.title}</span></button>
            )}
            {!next && <p className="card border-gold p-3 text-center text-gold">{ro.chapterDone}</p>}
            {prev && <Link href={`/trip/${route.id}/${prev.id}`} className="btn">{ro.previous}</Link>}
            <Link href={`/trip/${route.id}`} className="btn">{ro.backToRoute}</Link>
          </div>
        </aside>
      </div>

      <h2 className="mt-8 font-serif text-2xl">{ro.whatsHere}</h2>
      <p className="text-xs text-muted">{ro.distanceNote}</p>
      <div className="mt-3 grid gap-3 md:grid-cols-2" data-testid="whats-here">
        {CATEGORIES.filter((c) => stop.places[c]).map((c) => {
          const group = stop.places[c]!;
          return (
            <section key={c} className="card p-4" data-testid="place-group">
              <h3 className="flex items-center gap-2 font-medium"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: CATEGORY_COLORS[c] }} aria-hidden />{ro.categories[c]} <span className="text-xs font-normal text-muted">({group.total})</span></h3>
              <ul className="mt-2 flex flex-col gap-1.5 text-sm">
                {group.items.map((x) => <PlaceRow key={x.osm} x={x} />)}
              </ul>
              {group.total > group.items.length && <p className="mt-2 text-xs text-muted">{ro.more(group.total - group.items.length)}</p>}
            </section>
          );
        })}
        {!CATEGORIES.some((c) => stop.places[c]) && <p className="text-sm text-muted">{ro.noPlaces}</p>}
      </div>

      <section className="card mt-6 p-4" data-testid="journal">
        <h2 className="font-serif text-xl">{ro.journal}</h2>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-muted">
            {ro.liked}
            <textarea className="field min-h-24" defaultValue={note.liked} onBlur={(e) => update({ liked: e.target.value })} data-testid="note-liked" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">
            {ro.wantToSee}
            <textarea className="field min-h-24" defaultValue={note.wantToSee} onBlur={(e) => update({ wantToSee: e.target.value })} data-testid="note-want" />
          </label>
        </div>
        <p className="mt-2 text-[11px] text-muted">{ro.notesSaved}</p>
      </section>
      <TripSources route={route} />
    </div>
  );
}

function PlaceRow({ x }: { x: TripPlace }) {
  return (
    <li className="flex items-baseline justify-between gap-2">
      <span className="min-w-0">
        {x.entity ? <Link href={`/entities/${x.entity.slug}`} className="font-medium">{x.name}</Link> : <span className="font-medium">{x.name}</span>}
        <span className="text-xs text-muted"> · {x.kind}{x.brand && x.brand !== x.name ? ` · ${x.brand}` : ""}{x.travelCenter ? ` · ${ro.travelCenterBadge}` : ""}</span>
        {x.address && <span className="block text-[11px] text-muted">{x.address}</span>}
      </span>
      <span className="shrink-0 text-xs text-muted">
        {x.distanceKm} km
        {" · "}
        <a href={`https://www.openstreetmap.org/${x.osm}`} target="_blank" rel="noreferrer" title="OpenStreetMap">OSM</a>
        {x.website && <> · <a href={x.website} target="_blank" rel="noreferrer">{ro.website}</a></>}
      </span>
    </li>
  );
}
