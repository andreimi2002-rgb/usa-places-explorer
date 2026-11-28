import type { Metadata } from "next";
import Link from "next/link";
import { listRouteIds, routeSummary } from "@/features/road-trip/data";
import { ro } from "@/features/road-trip/locale/ro";

export const metadata: Metadata = { title: "Road Trip America" };

export default function TripIndex() {
  const routes = listRouteIds().map((id) => routeSummary(id)!).sort((a, b) => a.chapter - b.chapter);
  return (
    <div className="container-page pt-8" lang="ro" data-testid="trip-index">
      <p className="eyebrow">{ro.appName}</p>
      <h1 className="mt-2 text-4xl sm:text-5xl">{ro.tagline}</h1>
      <h2 className="mt-8 font-serif text-2xl">{ro.chapterList}</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {routes.map((r) => (
          <li key={r.id}>
            <Link href={`/trip/${r.id}`} className="card-link">
              <span className="text-xs text-muted">{ro.chapter(r.chapter)}</span>
              <span className="block font-serif text-2xl">{r.title}</span>
              <span className="block text-sm text-ink-soft">{r.subtitle} · {r.lengthMiles} mi · {r.stops.length} {ro.stops.toLowerCase()}</span>
            </Link>
          </li>
        ))}
      </ul>
      <Link href="/trip/passport" className="btn mt-6">{ro.passport} →</Link>
    </div>
  );
}
