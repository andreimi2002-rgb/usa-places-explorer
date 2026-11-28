# ROAD TRIP AMERICA — Development brief & coding-agent prompt v0.1

**Drive the real America, one stop at a time.**

**Direction confirmed: 28 November 2026.** Road Trip America replaces the America 360 encyclopedia and the American Life Simulator as the active project. It lives in the existing America 360 repository and reuses its code and data. Nothing from America 360 is deleted: the encyclopedia becomes "what you find at each stop". The American Life Simulator moves to `docs/IDEAS_LATER.md` and is not built now.

## Instructions to the coding agent

Act as the senior product engineer, UX designer and GIS/data engineer for Road Trip America. Work in the existing America 360 workspace in VS Code. Read this brief, `docs/PROGRESS.md`, `docs/DECISIONS.md`, the existing code and the earlier briefs before changing anything. Implement real, runnable code; do not stop at a plan or a mockup. Show a short plan before edits, then build, run real checks and report honestly.

**Personal use.** Single user, no accounts, no monetization, no public launch. No login, no analytics.

**Tool installation permission.** You may install, without asking, any free development tool the project needs (Git, Node.js, npm/pnpm, Python, GDAL/ogr2ogr, osmium, psql, etc.) and project dependencies from standard registries. Record installed tools and versions in `docs/PROGRESS.md`. No paid software, services or API calls. Docker is installed by the user; do not install it yourself.

**Repository and deployment check (do this first).** A previous deploy preview of America 360 appeared on the Netlify site `american-sports-encyclopedia`. Verify which Git repository and which Netlify site this workspace is linked to. If it is linked to the sports encyclopedia repo or site, stop and report the exact facts to the user before changing anything; do not move, delete or relink anything without approval. Do not deploy without explicit authorization.

## 1. Product

A virtual road trip along real US highways. The user "drives" stop by stop; at each stop they discover what is really there: towns, travel centers and gas stations, food, stores and malls, parks and nature, sports venues, history. Everything shown is real and sourced; only the car is imaginary.

Designed for short sessions (15–30 minutes, one new stop) with visible progress, so there is always a small thing to finish.

UI language: Romanian, with US proper names and terms kept in English (Exit, county, rest area, Buc-ee's). Keep strings in a locale file. Mobile-first (iPhone) and desktop.

## 2. First chapter: I-95 Florida

From the southern end of I-95 in Miami north to the Georgia state line at the St. Marys River (about 380 miles). Northbound only for v0.1.

30–40 curated stops, grouped into stages:

1. Miami (start)
2. Fort Lauderdale → Boca Raton
3. West Palm Beach → Jupiter
4. Treasure Coast: Port St. Lucie, Fort Pierce, Vero Beach
5. Space Coast: Melbourne, Cocoa, Titusville
6. Daytona Beach
7. St. Augustine
8. Jacksonville (reuse the existing America 360 Jacksonville data)
9. Yulee / Fernandina Beach → Georgia line (chapter finish)

The exact stops are a curated data file the user can edit (`data/routes/i95-fl/stops.json` or similar): each stop has an id, order, stage, linked exit(s) from OSM, nearest town, and the list of featured places. Propose an initial list from real data, mark it as a draft, and let the user adjust it. Do not invent exits, exit numbers or places; every exit and place must come from a source.

## 3. Screens

**Map / home**
- Route line of the chapter on a map; the driven part highlighted; current position marker.
- Big **"Next stop →"** button; also free navigation back to any visited stop.
- Progress: miles driven, stops visited, stages, cities, states, special counters (e.g. travel centers visited).

**Stop page**
- Header: exit (as signed in OSM), town, county, state, mile position on the route.
- Short facts about the place (population, what it is known for) from Census / Wikidata, with source and date.
- "What's here", grouped by category: fuel & travel centers, food, stores & malls, nature & parks, sports, history & culture, rest areas. Each place links to its America 360 entity page when one exists.
- Real photos only where rights allow (Wikimedia Commons with author and license). No photo is better than a wrong one.
- Small map of the stop with the featured places.
- **Journal:** the user's own notes for that stop ("what I liked", "want to see in real life").
- **Passport stamp** when the stop, a stage, a city, a state or the chapter is completed.

**Passport / progress page:** stamps collected, chapter progress, list of stops with notes.

## 4. Data (free sources only)

- **Route and exits:** OpenStreetMap (e.g. Geofabrik Florida extract): the I-95 route relation and `highway=motorway_junction` nodes with `ref` exit numbers.
- **Places near each stop:** OpenStreetMap POIs within a configurable radius of the exit (fuel, restaurants, shops, malls, parks, stadiums, museums, rest areas), cleaned of duplicates.
- **Descriptions, photos, links:** Wikidata and Wikimedia Commons, with attribution.
- **Town facts:** Census data already in America 360.
- **Map tiles:** a free, properly licensed tile provider or self-hosted vector tiles; check current terms before use and show attribution.

Verify current dataset access and terms before downloading. Record every source in the existing America 360 source registry (URL, license, version, retrieval date). Respect ODbL attribution for OSM data. Imports must be scripted, repeatable and idempotent; no manual copying of data into code. Data is precomputed into static JSON per route, so the site does not need the database at runtime; PostGIS in Docker may be used for the processing step.

## 5. Technical notes

- Reuse the existing America 360 stack and components (Next.js + TypeScript + Tailwind, map component, entity pages, source panel). Put the feature under its own route and folder, e.g. `/trip` and `src/features/road-trip/`.
- Routes are data: a new route = a new folder under `data/routes/` plus an import run. Build v0.1 so that adding a second route (Overseas Highway, Miami → Key West) needs no code changes.
- Progress, journal notes and stamps are saved locally (IndexedDB or localStorage) with export/import as JSON.
- No AI API, no paid services.

## 6. Phases and gates

**Phase 0 — Audit:** repository and Netlify check, read existing code and docs, move the life simulator to `docs/IDEAS_LATER.md`, record the new direction in `docs/DECISIONS.md`.

**Phase 1 — Data for I-95 Florida:** import route geometry, exits and nearby places; draft list of 30–40 stops; source registry updated. Gate: every exit on the draft list exists in OSM with its exit number; every place has a source; reruns don't duplicate.

**Phase 2 — Playable chapter:** map/home, stop page, Next stop, progress, journal, passport stamps, local save. Gate: the user can drive Miami → Georgia line stop by stop on phone and desktop, and progress survives a reload.

**Phase 3 — Polish and second route:** photos, stop facts, special counters, then the Overseas Highway as the second chapter using the same code.

**Later chapters (one at a time, each finished before the next):** I-95 through Georgia and the Carolinas to Maine, Route 66, Pacific Coast Highway, Blue Ridge Parkway, I-10. Never start a chapter before the previous one is complete.

## 7. Acceptance criteria for the first session

- Repository and Netlify check reported.
- I-95 Florida route and exits imported from OSM with a repeatable script; draft stop list created and marked as draft.
- At least the first stages (Miami → West Palm Beach) are playable end to end: map, Next stop, stop page with real places, journal, stamp.
- Every displayed fact and place has a source; no invented exits, places or photos.
- Progress survives a page reload.
- Lint, typecheck, unit tests and production build pass; do not claim tests passed that did not run.
- No deployment, no paid calls, no deletion of existing America 360 work.
- Final report: files changed, commands run, real results, what works, what remains; `docs/PROGRESS.md` updated.

## 8. Execute now

Start with Phase 0, then Phase 1, then as much of Phase 2 as fits. If the session ends early, leave a working smaller slice and record exactly what remains in `docs/PROGRESS.md`.
