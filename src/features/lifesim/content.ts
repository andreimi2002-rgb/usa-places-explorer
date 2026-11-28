/**
 * Validation for game content written as data (seed/lifesim/events.json). Run on the server when the game
 * snapshot is built, and in unit tests, so a typo in an event never reaches the player.
 */
import { z } from "zod";
import type { GameEvent } from "./engine/types";

const stats = z.object({ vitality: z.number(), mood: z.number(), smarts: z.number(), drive: z.number(), charisma: z.number() }).partial().strict();
const role = z.enum(["mother", "father", "sibling"]);
const cond = z.object({
  minAge: z.number(), maxAge: z.number(), metros: z.array(z.string()), hasJob: z.boolean(), hasCar: z.boolean(), home: z.array(z.enum(["parents", "rent", "temp"])),
  roommate: z.boolean(), studying: z.boolean(), flags: z.array(z.string()), notFlags: z.array(z.string()), minCash: z.number(), jobGroups: z.array(z.string()),
  minWorkYears: z.number(), minPerformance: z.number(), person: z.object({ role, alive: z.boolean().optional(), minAge: z.number().optional() }).strict(),
  lifestyle: z.array(z.enum(["frugal", "normal", "lavish"])), coastal: z.boolean(), minStat: stats, maxStat: stats, minUnemployment: z.number(),
}).partial().strict();
const effects = z.object({
  cash: z.number(), stats, flags: z.array(z.string()), unflags: z.array(z.string()), schedule: z.array(z.object({ event: z.string(), years: z.number().int().min(1) }).strict()),
  condition: z.string(), record: z.enum(["arrest", "ticket"]), job: z.enum(["lose", "perfUp", "perfDown"]), raisePct: z.number(),
  closeness: z.object({ role, amount: z.number() }).strict(), personHealth: z.object({ role, amount: z.number() }).strict(),
  recurring: z.object({ id: z.string(), label: z.string(), amount: z.number(), stats: stats.optional() }).strict(), stopRecurring: z.string(), moveOut: z.boolean(),
}).partial().strict();
const outcome = z.object({ p: z.number().min(0).max(1).optional(), stat: z.enum(["vitality", "mood", "smarts", "drive", "charisma"]).optional(), text: z.string().min(1), effects: effects.optional() }).strict();
const choice = z.object({ label: z.string().min(1), cost: z.number().min(0).optional(), requires: cond.optional(), outcomes: z.array(outcome).min(1) }).strict()
  .refine((c) => c.outcomes.at(-1)!.p === undefined, "the last outcome must have no `p` (it is the fallback)");
const event = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/), title: z.string().min(1), text: z.string().min(1), weight: z.number().min(0),
  once: z.boolean().optional(), cooldown: z.number().int().min(0).optional(), when: cond.optional(), choices: z.array(choice).min(2).max(4),
}).strict();

export const EventsFile = z.object({ source: z.object({ note: z.string() }), events: z.array(event) });

/** Parse and cross-check events: unique ids, scheduled follow-ups exist, follow-ups (weight 0) are reachable. */
export function validateEvents(raw: unknown): GameEvent[] {
  const { events } = EventsFile.parse(raw);
  const ids = new Set<string>();
  for (const e of events) {
    if (ids.has(e.id)) throw new Error(`duplicate event id: ${e.id}`);
    ids.add(e.id);
  }
  const scheduled = new Set<string>();
  for (const e of events)
    for (const c of e.choices)
      for (const o of c.outcomes)
        for (const s of o.effects?.schedule ?? []) {
          if (!ids.has(s.event)) throw new Error(`event ${e.id} schedules unknown event ${s.event}`);
          scheduled.add(s.event);
        }
  for (const e of events) if (e.weight === 0 && !scheduled.has(e.id)) throw new Error(`event ${e.id} has weight 0 but nothing schedules it`);
  return events as GameEvent[];
}
