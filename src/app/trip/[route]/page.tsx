import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { listRouteIds, routeSummary } from "@/features/road-trip/data";
import { TripHome } from "@/features/road-trip/ui/trip-home";

type Props = { params: Promise<{ route: string }> };

export function generateStaticParams() {
  return listRouteIds().map((route) => ({ route }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const r = routeSummary((await params).route);
  return { title: r ? `${r.title} · Road Trip America` : "Not found" };
}

export default async function RoutePage({ params }: Props) {
  const r = routeSummary((await params).route);
  if (!r) notFound();
  return <div lang="ro"><TripHome route={r} /></div>;
}
