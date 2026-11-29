// Small OpenStreetMap extracts for tests, in the form Geofabrik publishes them (.osm.pbf: protocol buffers in zlib
// blocks), and a made-up town with something of each kind roads.c reads
import { zlibSync } from "fflate";

export type Tags = Record<string, string>;
export type OsmNode = { id: number; lat: number; lon: number; tags?: Tags };
export type OsmWay = { id: number; nodes: number[]; tags: Tags };
export type Member = { type: "node" | "way" | "relation"; ref: number; role: string };
export type OsmRelation = { id: number; members: Member[]; tags: Tags };
export type Osm = { nodes: OsmNode[]; ways: OsmWay[]; relations: OsmRelation[] };

const zigzag = (v: bigint) => (v >= 0n ? v * 2n : -v * 2n - 1n);
const deltas = (vs: number[]) => vs.map((v, i) => zigzag(BigInt(v - (i ? vs[i - 1] : 0))));

// Protocol buffers, as much of them as an extract needs
class Buf {
  b: number[] = [];
  varint(v: bigint) {
    if (v < 0n) v += 1n << 64n;
    for (; v > 0x7fn; v >>= 7n) this.b.push(Number(v & 0x7fn) | 0x80);
    this.b.push(Number(v));
    return this;
  }
  int(field: number, v: number | bigint) {
    return this.varint(BigInt(field * 8)).varint(BigInt(v));
  }
  bytes(field: number, data: ArrayLike<number>) {
    this.varint(BigInt(field * 8 + 2)).varint(BigInt(data.length));
    for (let i = 0; i < data.length; i++) this.b.push(data[i]);
    return this;
  }
  str(field: number, s: string) {
    return this.bytes(field, new TextEncoder().encode(s));
  }
  packed(field: number, vs: bigint[]) {
    const p = new Buf();
    for (const v of vs) p.varint(v);
    return this.bytes(field, p.b);
  }
}

// A block's strings, each once; the first is always the empty one
class Strings {
  list = [""];
  at = new Map<string, bigint>();
  s(text: string) {
    let i = this.at.get(text);
    if (i === undefined) this.at.set(text, (i = BigInt(this.list.push(text) - 1)));
    return i;
  }
  table() {
    const t = new Buf();
    for (const s of this.list) t.str(1, s);
    return t.b;
  }
}

export type Options = {
  sorted?: boolean; // in order of type then id, and saying so, as Geofabrik's are; otherwise shuffled
  perBlock?: number; // entities in each block
  granularity?: number; // nanodegrees a coordinate counts in: 100 unless said
  features?: string[]; // required features besides the two every extract has
  compression?: "zlib" | "none" | "zstd"; // zstd stands for any the kit doesn't read
};

function blob(type: string, data: Uint8Array, compression: Options["compression"]): number[] {
  const b = new Buf();
  if (compression === "none") b.bytes(1, data);
  else b.int(2, data.length).bytes(compression === "zstd" ? 7 : 3, zlibSync(data));
  const h = new Buf().str(1, type).int(3, b.b.length);
  return [h.b.length >>> 24, (h.b.length >>> 16) & 255, (h.b.length >>> 8) & 255, h.b.length & 255, ...h.b, ...b.b];
}

function primitives(strings: Strings, group: Buf, granularity = 100): Uint8Array {
  const block = new Buf().bytes(1, strings.table()).bytes(2, group.b);
  if (granularity !== 100) block.int(17, granularity);
  return Uint8Array.from(block.b);
}

function nodes(list: OsmNode[], granularity = 100): Uint8Array {
  const st = new Strings();
  const kv: bigint[] = [];
  for (const n of list) {
    for (const [k, v] of Object.entries(n.tags ?? {})) kv.push(st.s(k), st.s(v));
    kv.push(0n);
  }
  const scale = 1e9 / granularity;
  const dense = new Buf()
    .packed(1, deltas(list.map((n) => n.id)))
    .packed(8, deltas(list.map((n) => Math.round(n.lat * scale))))
    .packed(9, deltas(list.map((n) => Math.round(n.lon * scale))))
    .packed(10, kv);
  return primitives(st, new Buf().bytes(2, dense.b), granularity);
}

function ways(list: OsmWay[]): Uint8Array {
  const st = new Strings();
  const group = new Buf();
  for (const w of list) {
    const tags = Object.entries(w.tags);
    const way = new Buf()
      .int(1, w.id)
      .packed(
        2,
        tags.map(([k]) => st.s(k)),
      )
      .packed(
        3,
        tags.map(([, v]) => st.s(v)),
      )
      .packed(8, deltas(w.nodes));
    group.bytes(3, way.b);
  }
  return primitives(st, group);
}

function relations(list: OsmRelation[]): Uint8Array {
  const st = new Strings();
  const group = new Buf();
  for (const r of list) {
    const tags = Object.entries(r.tags);
    const rel = new Buf()
      .int(1, r.id)
      .packed(
        2,
        tags.map(([k]) => st.s(k)),
      )
      .packed(
        3,
        tags.map(([, v]) => st.s(v)),
      )
      .packed(
        8,
        r.members.map((m) => st.s(m.role)),
      )
      .packed(9, deltas(r.members.map((m) => m.ref)))
      .packed(
        10,
        r.members.map((m) => BigInt(["node", "way", "relation"].indexOf(m.type))),
      );
    group.bytes(4, rel.b);
  }
  return primitives(st, group);
}

const chunks = <T>(list: T[], n: number) =>
  Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

// An extract of these nodes, ways and relations
export function pbf(osm: Osm, options: Options = {}): Uint8Array {
  const { sorted = true, perBlock = 25, granularity = 100, features = [], compression = "zlib" } = options;
  const byId = <T extends { id: number }>(list: T[]) => [...list].sort((a, b) => a.id - b.id);
  const header = new Buf().str(4, "OsmSchema-V0.6").str(4, "DenseNodes");
  for (const f of features) header.str(4, f);
  if (sorted) header.str(5, "Sort.Type_then_ID");
  header.str(16, "Tinfoil Kit tests");
  const blocks = [
    ...chunks(byId(osm.nodes), perBlock).map((n) => nodes(n, granularity)),
    ...chunks(byId(osm.ways), perBlock).map(ways),
    ...chunks(byId(osm.relations), perBlock).map(relations),
  ];
  // shuffled the same way each time: the last block first, then every other one
  const order = sorted ? blocks : [...blocks.filter((_, i) => i % 2), ...blocks.filter((_, i) => !(i % 2))].reverse();
  const out = [
    ...blob("OSMHeader", Uint8Array.from(header.b), compression),
    ...order.flatMap((b) => blob("OSMData", b, compression)),
  ];
  return Uint8Array.from(out);
}

// A made-up town of a few streets near Huntsville, Alabama, with something of each kind roads.c reads: a turn that
// isn't allowed, a one-way street bikes may go both ways along, a bollard, a path, a roundabout, an interstate with
// an exit and its number, addresses, places, points of interest, a park, a lone road far from the rest, and a road
// with a node the extract left out. Streets are about 200 m apart: at(x, y) is x blocks east and y blocks north of
// the corner of 1st Avenue and Main Street.
export const LAT = 34.7;
export const LON = -86.6;
export const at = (x: number, y: number) => ({ lat: LAT + y * 0.0018, lon: LON + x * 0.00219 });

export function town(): Osm {
  const nodes: OsmNode[] = [];
  const node = (id: number, x: number, y: number, tags?: Tags) => {
    nodes.push({ id, ...at(x, y), ...(tags ? { tags } : {}) });
    return id;
  };
  // the grid's corners: 1000 + 100 x + 10 y
  for (let x = 0; x <= 4; x++) for (let y = 0; y <= 2; y++) node(1000 + 100 * x + 10 * y, x, y);
  const g = (x: number, y: number) => 1000 + 100 * x + 10 * y;
  const street = (name: string, highway = "residential", more: Tags = {}): Tags => ({ highway, name, ...more });
  const ways: OsmWay[] = [];
  const way = (id: number, ids: number[], tags: Tags) => ways.push({ id, nodes: ids, tags });

  // Main Street, cut at 2nd Avenue where the turn isn't allowed, as mappers cut ways at a restriction
  way(1, [g(0, 0), g(1, 0)], street("Main Street"));
  way(2, [g(1, 0), g(2, 0), g(3, 0), g(4, 0)], street("Main Street"));
  way(3, [g(0, 1), g(1, 1), g(2, 1), g(3, 1), g(4, 1)], street("Oak Street"));
  // Pine Street has a bollard between 4th and 5th Avenues
  node(2001, 3.5, 2, { barrier: "bollard" });
  way(4, [g(0, 2), g(1, 2), g(2, 2), g(3, 2), 2001, g(4, 2)], street("Pine Street"));
  // 1st Avenue goes on north past the ramp onto the interstate, to a dead end
  node(2002, 0, 3.5);
  node(2003, 0, 3.8);
  way(5, [g(0, 0), g(0, 1), g(0, 2), 2002, 2003], street("1st Avenue"));
  way(6, [g(1, 0), g(1, 1), g(1, 2)], street("2nd Avenue"));
  // one way north, except by bike
  way(7, [g(2, 0), g(2, 1), g(2, 2)], street("3rd Avenue", "residential", { oneway: "yes", "oneway:bicycle": "no" }));
  way(8, [g(3, 0), g(3, 1), g(3, 2)], street("4th Avenue"));
  way(9, [g(4, 0), g(4, 1), g(4, 2)], street("5th Avenue"));
  // a path across the park, for walking only
  way(10, [g(0, 1), g(1, 2)], { highway: "footway" });
  const relations: OsmRelation[] = [
    {
      id: 1,
      members: [
        { type: "way", ref: 1, role: "from" },
        { type: "node", ref: g(1, 0), role: "via" },
        { type: "way", ref: 6, role: "to" },
      ],
      tags: { type: "restriction", restriction: "no_left_turn" },
    },
  ];

  // a roundabout east of town, gone around counterclockwise, with four roads off it
  const [w, s, e, n] = [node(3001, 5.6, 1), node(3002, 6, 0.6), node(3003, 6.4, 1), node(3004, 6, 1.4)];
  way(20, [w, s, e, n, w], { highway: "tertiary", junction: "roundabout" });
  way(21, [g(4, 1), w], street("Oak Street"));
  node(3010, 8, 1);
  way(22, [e, 3010], street("East Road", "tertiary"));
  node(3011, 6, -1);
  way(23, [s, 3011], street("South Road", "tertiary"));
  node(3012, 6, 3.5);
  way(24, [n, 3012], street("North Road", "tertiary"));

  // Interstate 99, eastbound only, with a ramp from 1st Avenue and exit 12 to North Road
  const [m0, m1, m2, m3] = [
    node(4001, -2, 4),
    node(4002, 1, 4),
    node(4003, 5, 4, { highway: "motorway_junction", ref: "12" }),
    node(4004, 10, 4),
  ];
  way(30, [m0, m1, m2, m3], { highway: "motorway", ref: "I 99", oneway: "yes", maxspeed: "70 mph" });
  way(31, [2002, m1], { highway: "motorway_link", oneway: "yes" });
  way(32, [m2, 3012], { highway: "motorway_link", oneway: "yes", destination: "North Road" });

  // a road far off on its own, which no route can reach
  node(5001, 12, 0);
  node(5002, 12.5, 0);
  way(40, [5001, 5002], street("Lonely Lane"));
  // a road with a node the extract left out: what's either side of it is still a road
  node(5003, 8, 0);
  node(5004, 8, -1);
  node(5005, 9, -1);
  way(41, [3010, 5003, 99999, 5004, 5005], street("Broken Road"));

  // places
  node(6001, 2, 1, { place: "town", name: "Testville", population: "5200" });
  node(6002, 7, 2, { place: "village", name: "Elm Grove" });
  // points of interest: named, unnamed but of a kind the kit page's Nearest finds, and a cafe without a name, which
  // search leaves out
  node(6010, 3.5, 1.5, { amenity: "hospital", name: "Testville General Hospital" });
  node(6011, 1.5, 0.5, { amenity: "pharmacy" });
  node(6012, 4.5, 0.2, { amenity: "fuel", name: "Corner Gas" });
  node(6013, 0.5, 1.5, { amenity: "drinking_water" });
  node(6014, 1.2, 0.1, { amenity: "cafe", name: "Bean There" });
  node(6015, 1.3, 0.1, { amenity: "cafe" });
  node(6016, 2.5, 0.5, { amenity: "veterinary", name: "Happy Paws" });
  node(6017, 1.5, 1.5, { amenity: "community_centre", name: "Grange Hall" });
  // a supermarket mapped as its building
  const square = (id: number, x: number, y: number, d: number) => [
    node(id, x - d, y - d),
    node(id + 1, x + d, y - d),
    node(id + 2, x + d, y + d),
    node(id + 3, x - d, y + d),
  ];
  const shop = square(6100, 2.5, 2.5, 0.1);
  way(50, [...shop, shop[0]], { building: "retail", shop: "supermarket", name: "Fresh Market" });
  // a park mapped as a multipolygon
  const park = square(6200, 0.5, 1.5, 0.4);
  way(51, [...park, park[0]], {});
  relations.push({
    id: 2,
    members: [{ type: "way", ref: 51, role: "outer" }],
    tags: { type: "multipolygon", leisure: "park", name: "Riverside Park" },
  });

  // addresses on Main Street, one a building; one on East Road with no city, which is Elm Grove's, nearer than
  // Testville
  const address = (house: string, streetName: string, more: Tags = {}): Tags => ({
    "addr:housenumber": house,
    "addr:street": streetName,
    ...more,
  });
  const city = { "addr:city": "Testville", "addr:postcode": "35801" };
  node(7001, 1.5, 0.05, address("101", "Main Street", city));
  node(7002, 2.5, 0.05, address("103", "Main Street", city));
  node(7003, 3.5, 0.05, address("105", "Main Street", city));
  node(7004, 3.5, -0.05, address("110A", "Main Street", city));
  const house = square(7100, 1.5, 1.08, 0.03);
  way(52, [...house, house[0]], { building: "house", ...address("200", "Oak Street", city) });
  node(7005, 7.5, 1.05, address("12", "East Road"));
  return { nodes, ways, relations };
}
