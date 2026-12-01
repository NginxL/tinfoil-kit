import { expect, jest, test } from "@jest/globals";

import { catalog } from "./catalog";
import {
  cleanCode,
  fileUrl,
  joinKit,
  KitError,
  kitMapFrom,
  kitPlaces,
  listKit,
  pageUrl,
  phoneBook,
  readAddress,
  type KitMap,
  type KitPart,
} from "./home";
import type { KitAnswer, KitRequest } from "../../modules/kit-files";

import { place } from "./places";
import { fake } from "./qa";

const kit = { name: "Kitchen Mac", address: "192.168.1.20:8000", code: "48217736" };
const PIN = "Qx4Vl0dTY2z9lA1lFmB8n3kq7yZ_cR5Ee6WwXoJpH-0"; // the kit's own key, as its QR code names it

// A kit from before TLS: TLS fails there, and plain HTTP answers
const older = Object.assign(new Error("not TLS"), { code: "ERR_TLS" });
const tlsFails = async (_o: KitRequest): Promise<KitAnswer> => Promise.reject(older);
const net = (get: typeof fetch, secure = tlsFails) => ({ get, secure });
let mockNetwork = "WIFI";
jest.mock("expo-network", () => ({
  NetworkStateType: { CELLULAR: "CELLULAR", WIFI: "WIFI" },
  getNetworkStateAsync: async () => ({ type: mockNetwork }),
}));

test("the kit's address as typed, or the link from Share with family with its code", () => {
  expect(readAddress("192.168.1.20")).toEqual({ address: "192.168.1.20:8000" });
  expect(readAddress(" 192.168.1.20:8001 ")).toEqual({ address: "192.168.1.20:8001" });
  expect(readAddress("kitchen.local")).toEqual({ address: "kitchen.local:8000" });
  expect(readAddress("http://192.168.1.20:8000/?code=4821%207736")).toEqual({
    address: "192.168.1.20:8000",
    code: "48217736",
  });
  // the QR code's link names the kit's key too
  expect(readAddress(`http://192.168.1.20:8000/?code=48217736&pin=${PIN}`)).toEqual({
    address: "192.168.1.20:8000",
    code: "48217736",
    pin: PIN,
  });
  expect(readAddress("http://192.168.1.20:8000/?code=48217736&pin=short")?.pin).toBeUndefined();
  expect(readAddress("Join my Wi-Fi")).toBeUndefined();
  expect(readAddress("https://example.com")).toBeUndefined(); // the kit is plain http, on the home network
  expect(readAddress("")).toBeUndefined();
  expect(cleanCode("4821 7736")).toBe("48217736");
});

test("the kit's files and page", () => {
  expect(fileUrl(kit, "downloads/library/a b.zim")).toBe(
    "http://192.168.1.20:8000/data/files/downloads/library/a%20b.zim",
  );
  expect(fileUrl({ ...kit, pin: PIN }, "downloads/library/a.zim")).toBe(
    "https://192.168.1.20:8000/data/files/downloads/library/a.zim",
  );
  expect(pageUrl(kit)).toBe("http://192.168.1.20:8000/?code=48217736"); // browsers stay plain HTTP
});

const answer = (status: number, body?: unknown) =>
  (async () => new Response(body === undefined ? "" : JSON.stringify(body), { status })) as unknown as typeof fetch;

test("what the kit has, asked with its code, and what to do when that fails", async () => {
  const asked: [string, RequestInit | undefined][] = [];
  const listing = { name: "Kitchen Mac", books: [], map: null };
  const get = (async (url: string, init?: RequestInit) => {
    asked.push([url, init]);
    return new Response(JSON.stringify(listing), { status: 200 });
  }) as unknown as typeof fetch;
  expect(await listKit(kit, net(get))).toEqual({ listing });
  expect(asked[0][0]).toBe("http://192.168.1.20:8000/data/files");
  expect(asked[0][1]?.headers).toEqual({ Authorization: "Bearer 48217736" });

  const problem = (get: typeof fetch) => listKit(kit, net(get)).catch((e: KitError) => e.problem);
  expect(await problem(answer(401, { error: "this needs the kit's access code" }))).toBe("code");
  expect(await problem(answer(429))).toBe("tries");
  expect(await problem(answer(404, { error: "Nothing here." }))).toBe("old"); // a kit from before phones
  const offline = (async () => Promise.reject(new TypeError("Network request failed"))) as typeof fetch;
  expect(await problem(offline)).toBe("unreachable");
  const told = () => listKit(kit, net(offline)).catch((e: KitError) => e.message);
  expect(await told()).not.toMatch(/mobile data/);
  mockNetwork = "CELLULAR"; // on a Wi-Fi without the internet, an Android phone may use mobile data instead
  expect(await told()).toMatch(/turn off mobile data while you copy/);
  mockNetwork = "WIFI";

  // a phone shared like a kit, always over TLS: where its code is, and where it shares, are on the phone
  const phone = { ...kit, phone: true };
  const over =
    (status: number, body: unknown) =>
    async (_o: KitRequest): Promise<KitAnswer> => ({ status, body: JSON.stringify(body), pin: PIN });
  const said = (secure: typeof tlsFails) => listKit(phone, net(get, secure)).catch((e: KitError) => e.message);
  expect(await said(over(401, { error: "this needs the phone's code" }))).toMatch(/on the other phone/);
  expect(await said(tlsFails)).toMatch(/Share with a phone/);
  expect(asked).toHaveLength(1); // never plain HTTP to a phone
});

test("the kit gives the phone a key of its own for its code, which the phone sends from then on", async () => {
  const key = "tk_" + "k".repeat(43);
  const asked: [string, RequestInit | undefined][] = [];
  const get = (async (url: string, init?: RequestInit) => {
    asked.push([url, init]);
    return new Response(JSON.stringify(url.endsWith("/_kit/join") ? { key } : { name: "Kitchen Mac", books: [] }), {
      status: 200,
    });
  }) as unknown as typeof fetch;
  expect(await joinKit(kit, net(get))).toEqual({ key });
  expect(asked[0][0]).toBe("http://192.168.1.20:8000/_kit/join");
  expect(asked[0][1]?.method).toBe("POST");
  expect(JSON.parse(String(asked[0][1]?.body))).toEqual({ code: "48217736", name: "Tinfoil Kit on iPhone" });
  // the code as a Bearer token too: a kit from before keys lets it through, and answers that there's no such page
  expect(asked[0][1]?.headers).toEqual({ "Content-Type": "application/json", Authorization: "Bearer 48217736" });
  await listKit({ ...kit, key }, net(get));
  expect(asked[1][1]?.headers).toEqual({ Authorization: `Bearer ${key}` });

  expect(await joinKit(kit, net(answer(404, { error: "Nothing here." })))).toEqual({}); // a kit from before keys
  expect(await joinKit(kit, net(answer(200, { key: "not one" })))).toEqual({});
  const problem = (p: Promise<unknown>): Promise<string[]> =>
    p.then(
      () => [],
      (e: KitError) => [e.problem, e.message],
    );
  expect((await problem(joinKit(kit, net(answer(401, { error: "That code didn't work." })))))[0]).toBe("code");
  expect(await problem(joinKit(kit, net(answer(429, { error: "Too many tries." }))))).toEqual([
    "tries",
    "Too many tries. Wait a few minutes, then try again.",
  ]);
  // after 100 wrong codes in a row the kit takes none until its computer lets new devices in; keys still work
  const [locked, said] = await problem(joinKit(kit, net(answer(429, { error: "The kit stopped…", locked: true }))));
  expect(locked).toBe("locked");
  expect(said).toMatch(/Let new devices in/);
  // signed out with Remove, or by a new code: the code again
  expect((await problem(listKit({ ...kit, key }, net(answer(401)))))[1]).toMatch(/signed this phone out/);

  fake({ locked: true }); // the testing menu's kit that takes no codes
  expect((await problem(joinKit(kit, net(get))))[0]).toBe("locked");
  expect((await problem(listKit(kit, net(get))))[0]).toBe("locked");
  expect(await listKit({ ...kit, key }, net(get))).toEqual({ listing: { name: "Kitchen Mac", books: [] } });
  fake({ locked: false });
});

test("over TLS to the kit's own key: the one it shows first, kept, then no other, and never plain HTTP again", async () => {
  const listing = { name: "Kitchen Mac", books: [], map: null };
  const asked: KitRequest[] = [];
  const plain: string[] = [];
  const get = (async (url: string) => {
    plain.push(url);
    return new Response(JSON.stringify(listing), { status: 200 });
  }) as unknown as typeof fetch;
  let shows = PIN; // the key whatever answers at the kit's address has
  const secure = async (o: KitRequest) => {
    asked.push(o);
    if (o.pin && o.pin !== shows) throw Object.assign(new Error("another key"), { code: "ERR_PIN" });
    return { status: 200, body: JSON.stringify(o.url.endsWith("/_kit/join") ? { key: "tk_k" } : listing), pin: shows };
  };
  // the first visit to a kit found on the Wi-Fi or typed in: the key it shows, to keep
  expect(await joinKit(kit, net(get, secure))).toEqual({ key: "tk_k", pin: PIN });
  expect(asked[0]).toMatchObject({ url: "https://192.168.1.20:8000/_kit/join", method: "POST", timeout: 10 });
  expect(asked[0].pin).toBeUndefined();
  // from then on, or from its QR code: that key only
  expect(await listKit({ ...kit, pin: PIN }, net(get, secure))).toEqual({ listing });
  expect(asked[1]).toMatchObject({ url: "https://192.168.1.20:8000/data/files", pin: PIN });
  expect(plain).toEqual([]);

  const problem = (p: Promise<unknown>): Promise<string[]> =>
    p.then(
      () => [],
      (e: KitError) => [e.problem, e.message],
    );
  shows = "another".padEnd(43, "x"); // set up again, or something posing as the kit
  const [changed, said] = await problem(listKit({ ...kit, pin: PIN }, net(get, secure)));
  expect(changed).toBe("changed");
  expect(said).toMatch(/scan its QR code/);
  // a kit whose key the phone has never answers without TLS: whatever does isn't the kit
  expect((await problem(listKit({ ...kit, pin: PIN }, net(get))))[0]).toBe("unreachable");
  expect(plain).toEqual([]);
  // a kit from before TLS answers plain HTTP
  expect(await listKit(kit, net(get))).toEqual({ listing });
  expect(plain).toEqual(["http://192.168.1.20:8000/data/files"]);

  // a phone has a key of its own, kept as a kit's is, and never answers plain HTTP: whatever does isn't the phone
  const phone = { ...kit, phone: true };
  shows = PIN;
  expect(await listKit(phone, net(get, secure))).toEqual({ listing, pin: PIN });
  expect((await problem(listKit(phone, net(get))))[0]).toBe("unreachable");
  expect(plain).toHaveLength(1);
  shows = "another".padEnd(43, "x"); // Tinfoil Kit installed on it again, or something posing as the phone
  const [again, told] = await problem(listKit({ ...phone, pin: PIN }, net(get, secure)));
  expect(again).toBe("changed");
  expect(told).toMatch(/^That phone can't prove it's the right one\. If Tinfoil Kit was installed on it again/);
});

test("a kit's book is the phone's own, in whichever edition the kit has", () => {
  const wiki = catalog.find((b) => /^wikipedia_en_all_/.test(b.id))!;
  const part = (id: string): KitPart => ({ id, title: id, group: "", why: "", files: [] });
  expect(phoneBook(part(wiki.id))).toBe(wiki.id);
  expect(phoneBook(part("wikipedia_en_all_nopic"))).toBe(wiki.id);
  expect(phoneBook(part(catalog[0].id))).toBe(catalog[0].id);
  expect(phoneBook(part("someones_own_book"))).toBeUndefined();
});

test("the places whose map the phone can cut from the kit's: the kit's own, and the phone's own inside them", () => {
  const ny = place("us/new-york")!;
  const map = (areas: KitMap["areas"]): KitMap => ({
    id: "map",
    title: "Map",
    group: "Maps",
    why: "",
    files: [{ path: "downloads/maps/tiles/basemap.pmtiles", bytes: 4e9, sha256: "ab".repeat(32) }],
    areas,
    day: "20261120",
    assets: "downloads/maps/viewer/basemaps-assets/2026-11-01/basemaps-assets-1a2b3c",
  });
  expect(kitPlaces(map([ny.bbox])).map((p) => p.id)).toEqual(["us/new-york"]);
  // Connecticut's box is inside New York's, so the kit's map has all of it
  expect(kitPlaces(map([ny.bbox]), "us/connecticut").map((p) => p.id)).toEqual(["us/connecticut", "us/new-york"]);
  expect(kitPlaces(map([ny.bbox]), "us/alabama").map((p) => p.id)).toEqual(["us/new-york"]);
  // A phone's map of New York with New Jersey beside it: the two together, as that phone has them, then each
  const nj = place("us/new-jersey")!;
  expect(kitPlaces(map([ny.bbox, nj.bbox])).map((p) => p.id)).toEqual([
    "us/new-york+us/new-jersey",
    "us/new-jersey",
    "us/new-york",
  ]);
  // and this phone's own map of places side by side, when the kit's has them all
  expect(kitPlaces(map([ny.bbox]), "us/new-york+us/connecticut").map((p) => p.id)).toEqual([
    "us/new-york",
    "us/new-york+us/connecticut",
  ]);
  expect(kitPlaces(map([]))).toEqual([]); // a kit from before phones could copy maps
  expect(kitPlaces(null)).toEqual([]);
  expect(kitMapFrom(map([ny.bbox]))).toEqual({
    path: "downloads/maps/tiles/basemap.pmtiles",
    day: "20261120",
    assets: "downloads/maps/viewer/basemaps-assets/2026-11-01/basemaps-assets-1a2b3c",
  });
  expect(kitMapFrom({ ...map(undefined), files: [] })).toBeUndefined();
});
