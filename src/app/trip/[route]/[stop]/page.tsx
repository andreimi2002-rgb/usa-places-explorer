import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { listRouteIds, loadRoute, routeSummary } from "@/features/road-trip/data";
import { StopView } from "@/features/road-trip/ui/stop-view";

type Props = { params: Promise<{ route: string; stop: string }> };

export function generateStaticParams() {
  return listRouteIds().flatMap((route) => loadRoute(route)!.stops.map((s) => ({ route, stop: s.id })));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { route, stop } = await params;
  const s = loadRoute(route)?.stops.find((x) => x.id === stop);
  return { title: s ? `${s.title} · Road Trip America` : "Not found" };
}

export default async function StopPage({ params }: Props) {
  const { route, stop } = await params;
  const r = loadRoute(route);
  const s = r?.stops.find((x) => x.id === stop);
  const summary = routeSummary(route);
  if (!r || !s || !summary) notFound();
  return (
    <div lang="ro">
      <Suspense>
        <StopView route={summary} stop={s} />
      </Suspense>
    </div>
  );
}
