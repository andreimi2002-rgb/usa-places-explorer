# Ideas for later (not being built now)

Projects that were started, then parked when the direction changed. Nothing here is deleted; each entry says what exists and where, so it can be picked up again.

## America 360: Life — a realistic life simulator (parked 2026-11-28)

**What it is.** A year-by-year life simulator set in six Florida metros (Jacksonville, Orlando, Miami, Tampa, Destin, Tallahassee). The player starts at 18 in 2026 and lives on real numbers:
- wages (BLS OEWS) and entry education (BLS EP);
- rents (HUD FMR) and taxes (IRS 2026);
- mortality (SSA period life table) and hurricane odds (NOAA HURDAT2);
- a real U.S. economy replayed year by year (FRED, Damodaran);
- real employers, teams and places (Wikidata);
- fishing and hunting under FWC rules.

**State when parked:**
- Phase 0.5 (trustworthy money, career pathways, FWC licenses) and Phase 1 (engine split into systems, the real economy over time, 34 events with choices, family NPCs, free time, save slots) are done and tested: 87 unit tests and E2E.
- The game is playable at `/play` on the PR #17 deploy preview (branch `life-sim-design`).

**Where everything is:**
| What | Where |
|---|---|
| Design bible | [LIFE_SIM_DESIGN.md](LIFE_SIM_DESIGN.md) |
| Phased roadmap (0.5 and 1 done; 2–14 open) | [LIFE_SIM_ROADMAP.md](LIFE_SIM_ROADMAP.md) |
| Engine, UI, data loader | `src/features/lifesim/` |
| Data snapshots | `seed/lifesim/` |
| Import scripts | `scripts/lifesim/` |
| Pages | `src/app/play/` |
| Tests | `tests/unit/lifesim-*.test.ts`, the "life sim" E2E tests |

**To resume:** read the two docs above, run `npm test`, then continue with roadmap Phase 2 (careers and education with real pathways).

**Why parked.** The owner chose Road Trip America (decision D12): shorter sessions, a smaller finished thing at each step.
