import type { Metadata } from "next";
import { listRouteIds, routeSummary } from "@/features/road-trip/data";
import { Passport } from "@/features/road-trip/ui/passport";

export const metadata: Metadata = { title: "Pașaport · Road Trip America" };

export default function PassportPage() {
  const routes = listRouteIds().map((id) => routeSummary(id)!).sort((a, b) => a.chapter - b.chapter);
  return <div lang="ro"><Passport routes={routes} /></div>;
}
