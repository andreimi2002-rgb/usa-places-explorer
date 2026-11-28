"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef } from "react";
import type { Category } from "../types";

/**
 * Route map: OpenFreeMap vector tiles (free, no key; attribution added by MapLibre automatically),
 * route geometry and places from OpenStreetMap (ODbL). Loaded only in the browser.
 */
const STYLE = "https://tiles.openfreemap.org/styles/fiord";
/** Categorical colors validated for the dark map surface (reference palette, dark steps). */
export const CATEGORY_COLORS: Record<Category, string> = {
  fuel: "#e76624",
  food: "#d28e05",
  stores: "#e24d8b",
  nature: "#0aac23",
  sports: "#338ced",
  history: "#9887ef",
  rest: "#00a888",
};

export type MapStop = { id: string; title: string; lat: number; lon: number; status: "visited" | "next" | "locked" | "here" };
export type MapPlace = { id: string; name: string; lat: number; lon: number; category: Category };

export function TripMap({
  line, drivenTo, stops = [], places = [], center, zoom, height = 420, onStopClick, label,
}: {
  line: [number, number][];
  /** Index into `line` up to which the route has been driven (-1 = nothing yet). */
  drivenTo: number;
  stops?: MapStop[];
  places?: MapPlace[];
  center?: [number, number];
  zoom?: number;
  height?: number;
  onStopClick?: (id: string) => void;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const clickRef = useRef(onStopClick);
  useEffect(() => {
    clickRef.current = onStopClick;
  }, [onStopClick]);

  useEffect(() => {
    let map: import("maplibre-gl").Map | null = null;
    let cancelled = false;
    (async () => {
      const maplibregl = await import("maplibre-gl");
      if (cancelled || !ref.current) return;
      // the tile worker is served from /vendor (copied from node_modules by scripts/copy-vendor.mjs)
      maplibregl.setWorkerUrl(`/vendor/maplibre-gl-worker-${maplibregl.getVersion()}.mjs`);
      const m = new maplibregl.Map({ container: ref.current, style: STYLE, attributionControl: { compact: true }, cooperativeGestures: true });
      map = m;
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      if (center) m.jumpTo({ center, zoom: zoom ?? 12 });
      else {
        const b = new maplibregl.LngLatBounds();
        for (const p of line) b.extend(p);
        m.fitBounds(b, { padding: 30, animate: false });
      }
      map.on("load", () => {
        if (!map) return;
        const lineFeature = (coords: [number, number][]) => ({ type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: coords } });
        map.addSource("route", { type: "geojson", data: lineFeature(line) });
        map.addLayer({ id: "route", type: "line", source: "route", paint: { "line-color": "#93a6b2", "line-width": 3, "line-opacity": 0.6 }, layout: { "line-cap": "round", "line-join": "round" } });
        if (drivenTo > 0) {
          map.addSource("driven", { type: "geojson", data: lineFeature(line.slice(0, drivenTo + 1)) });
          map.addLayer({ id: "driven", type: "line", source: "driven", paint: { "line-color": "#d9b46c", "line-width": 5 }, layout: { "line-cap": "round", "line-join": "round" } });
        }
        if (places.length) {
          map.addSource("places", {
            type: "geojson",
            data: { type: "FeatureCollection", features: places.map((p) => ({ type: "Feature", properties: { id: p.id, name: p.name, color: CATEGORY_COLORS[p.category] }, geometry: { type: "Point", coordinates: [p.lon, p.lat] } })) },
          });
          map.addLayer({ id: "places", type: "circle", source: "places", paint: { "circle-radius": 6, "circle-color": ["get", "color"], "circle-stroke-color": "#0b1622", "circle-stroke-width": 2 } });
          map.on("click", "places", (e) => {
            const f = e.features?.[0];
            if (f) new maplibregl.Popup({ closeButton: false }).setLngLat(e.lngLat).setText(String(f.properties.name)).addTo(map!);
          });
        }
        if (stops.length) {
          const color = ["match", ["get", "status"], "visited", "#8fd3bd", "here", "#d9b46c", "next", "#d9b46c", "#36505f"];
          map.addSource("stops", {
            type: "geojson",
            data: { type: "FeatureCollection", features: stops.map((s) => ({ type: "Feature", properties: { id: s.id, title: s.title, status: s.status }, geometry: { type: "Point", coordinates: [s.lon, s.lat] } })) },
          });
          map.addLayer({ id: "stops", type: "circle", source: "stops", paint: { "circle-radius": ["match", ["get", "status"], "here", 9, "next", 8, 6], "circle-color": color as never, "circle-stroke-color": "#070f18", "circle-stroke-width": 2 } });
          map.on("click", "stops", (e) => {
            const id = e.features?.[0]?.properties.id;
            if (id && clickRef.current) clickRef.current(String(id));
          });
          map.on("mouseenter", "stops", () => { if (map) map.getCanvas().style.cursor = "pointer"; });
          map.on("mouseleave", "stops", () => { if (map) map.getCanvas().style.cursor = ""; });
        }
      });
    })();
    return () => {
      cancelled = true;
      map?.remove();
    };
    // the map is rebuilt when its data changes (route progress, stop)
  }, [line, drivenTo, stops, places, center, zoom]);

  return <div ref={ref} role="img" aria-label={label} className="w-full overflow-hidden rounded-[var(--radius-card)] border border-line bg-navy-900" style={{ height }} data-testid="trip-map" />;
}

/** Index of the line vertex closest to a point (for the driven part of the route). */
export function nearestIndex(line: [number, number][], lat: number, lon: number) {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < line.length; i++) {
    const [x, y] = line[i]!;
    const d = (x - lon) ** 2 + (y - lat) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
