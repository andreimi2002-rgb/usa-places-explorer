/** Road Trip America — data shapes of the precomputed route files (seed/routes/<route>/*.json). */

export const CATEGORIES = ["fuel", "food", "stores", "nature", "sports", "history", "rest"] as const;
export type Category = (typeof CATEGORIES)[number];

export type TripPlace = {
  osm: string;
  name: string;
  category: Category;
  kind: string;
  brand: string | null;
  lat: number;
  lon: number;
  distanceKm: number;
  wikidata: string | null;
  entity: { slug: string; prominence: number } | null;
  website: string | null;
  address: string | null;
  travelCenter: boolean;
};

export type TripStop = {
  id: string;
  order: number;
  stage: string;
  title: string;
  finish: boolean;
  mile: number;
  /** Search radius for nearby places (km). */
  radiusKm: number;
  exits: { ref: string; osmNode: number; name: string | null; exitTo: string | null; destinations: string[] }[];
  lat: number;
  lon: number;
  town: {
    slug: string; name: string; typeLabel: string; countySlug: string | null; county: string | null;
    population: { value: number; asOf: string; sourceId: string } | null; distanceKm: number;
  };
  placeCounts: Partial<Record<Category, number>>;
  places: Partial<Record<Category, { total: number; items: TripPlace[] }>>;
};

export type TripRoute = {
  id: string;
  title: string;
  subtitle: string;
  chapter: number;
  state: string;
  stateName: string;
  direction: string;
  description: string;
  finish: { name: string; note: string };
  status: "draft" | "reviewed";
  lengthMiles: number;
  stages: { id: string; name: string }[];
  /** [lon, lat] pairs, simplified. */
  line: [number, number][];
  exits: { ref: string; osmNode: number; mile: number; lat: number; lon: number }[];
  sources: {
    osm: { title: string; url: string; license: string; dataTimestamp: string; relation: number; wikidata: string | null; md5?: string };
    census: { title: string; sourceIds: string[] };
    entities: { title: string };
  };
};

/** What the client needs for the home/map screen (no places, to keep it small). */
export type StopSummary = Omit<TripStop, "places"> & { travelCenters: number };
export type RouteSummary = TripRoute & { stops: StopSummary[] };
