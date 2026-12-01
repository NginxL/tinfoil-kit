// The places a map can be of: the kit's "Where do you live?" list (kit/tools/regions.json, copied beside the website's
// kit.json), each with its box and home, and a place with others beside it, as one.
import regionsJson from "../../../site/regions.json";

import type { Box } from "@/kit/pmtiles";

export type Place = {
  id: string; // the kit's name for it, e.g. us/alabama, or for several side by side, theirs joined by + (together)
  name: string;
  group: string; // part of the world
  country: string; // its code, such as us
  bbox: Box; // around all of it
  boxes: Box[]; // each place's own, which the map has in street detail
  home: { label: string; lat: number; lon: number };
  also: string[]; // other names people know it by
  langs: string[]; // its languages, the most spoken first
  pbfs: string[]; // its road data, for directions: Geofabrik's files, from download.geofabrik.de
  roadsMb: number; // about how big they are
  imperial: boolean; // miles and feet, not kilometres and metres
  near: string[]; // the places of its country that border it, which can come with it
};

type Region = Omit<Place, "bbox" | "boxes" | "also" | "langs" | "pbfs" | "roadsMb" | "imperial" | "near"> & {
  bbox: number[];
  pbf: string;
  also?: string[];
  langs?: string[];
  units?: string;
  mb?: { roads?: number };
  near?: string[];
};

export const places: Place[] = (regionsJson.regions as Region[]).map(
  ({ id, name, group, country, bbox: [w, s, e, n], home, also, langs, pbf, units, mb, near }) => ({
    id,
    name,
    group,
    country,
    bbox: [w, s, e, n],
    boxes: [[w, s, e, n]],
    home,
    also: also ?? [],
    langs: langs ?? [],
    pbfs: [pbf],
    roadsMb: mb?.roads || 1,
    imperial: units === "imperial",
    near: near ?? [],
  }),
);

const byId = new Map(places.map((p) => [p.id, p]));
const made = new Map<string, Place>();

// A place with places beside it, as one place's id: where the person lives first, then the others in the order its
// near lists them
export function together(id: string, more: string[]): string {
  const p = byId.get(id);
  return [id, ...(p?.near.filter((n) => more.includes(n)) ?? [])].join("+");
}

// The places in one, as together joined them
export const partsOf = (id: string) => id.split("+");

export function place(id: string): Place | undefined {
  const one = byId.get(id);
  if (one || !id.includes("+")) return one;
  if (made.has(id)) return made.get(id);
  const parts = partsOf(id).map((p) => byId.get(p));
  if (parts.some((p) => !p)) return undefined;
  const [first, ...more] = parts as Place[];
  const all = [first, ...more];
  const names = [first.name, ...more.map(shortName)]; // "Germany: Bayern, Hessen and Thüringen": the country once
  const boxes = all.flatMap((p) => p.boxes);
  const p: Place = {
    ...first,
    id,
    name: `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`,
    bbox: [
      Math.min(...boxes.map((b) => b[0])),
      Math.min(...boxes.map((b) => b[1])),
      Math.max(...boxes.map((b) => b[2])),
      Math.max(...boxes.map((b) => b[3])),
    ],
    boxes,
    also: [],
    pbfs: all.flatMap((p) => p.pbfs),
    roadsMb: all.reduce((n, p) => n + p.roadsMb, 0),
  };
  made.set(id, p);
  return p;
}

// Its name without its country's: Hessen for "Germany: Hessen", as a list of the places beside one says it
export const shortName = (p: Place) => p.name.replace(/^[^:]+: /, "");

// Places whose name, or another name for them, has a word starting with what was typed: "new" finds New York and
// New Zealand, "uk" the United Kingdom.
export function findPlaces(typed: string): Place[] {
  const words = typed.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return places;
  const starts = (text: string, word: string) =>
    text
      .toLowerCase()
      .split(/[\s,()/-]+/)
      .some((w) => w.startsWith(word));
  return places.filter((p) =>
    words.every((word) => [p.name, ...p.also].some((name) => starts(name, word) || name.toLowerCase() === word)),
  );
}

// Whether a point, as the map has them (longitude, latitude), is in a box
export const inside = ([w, s, e, n]: Box, [lon, lat]: [number, number]) => lon >= w && lon <= e && lat >= s && lat <= n;

// Whether it's in one of a place's own boxes, which its map has in street detail
export const within = (p: Place, at: [number, number]) => p.boxes.some((b) => inside(b, at));
