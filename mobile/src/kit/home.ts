// A kit at home: a Tinfoil Kit shared on this Wi-Fi, whose books and map the phone copies without the internet. The
// kit asks for its access code, the one Share with family shows on its computer, once: for it, the kit gives the phone
// a key of its own, which the phone sends with each request instead (gate.go takes either as a Bearer token). So the
// code crosses the Wi-Fi only then, and the kit can sign this phone out alone. Its notes server lists what a phone
// can copy (/data/files) and hands over each file, whole or in parts. Another phone shared like a kit (share.ts)
// answers the same way, with its code each time, as does a kit from before keys.
//
// The phone talks to the kit over TLS, on the same port, to the kit's own key: the one its QR code names (`pin`), or
// on a first visit to a kit found on the Wi-Fi or typed in, the one it shows then, which the phone keeps and holds it
// to. So nobody else on the Wi-Fi can read or change what it copies, or pose as the kit. Another phone has a key of its
// own, and a QR code that names it, in the same way. A kit from before TLS answers plain HTTP.
import { getNetworkStateAsync, NetworkStateType } from "expo-network";
import { Platform } from "react-native";

import { kitRequest } from "../../modules/kit-files";

import { catalog } from "./catalog";
import { place, places, type Place } from "./places";
import type { Box } from "./pmtiles";
import { faked } from "./qa";

export type KitFile = { path: string; bytes: number; sha256?: string };
export type KitPart = { id: string; title: string; group: string; why: string; files: KitFile[] };
// The kit's map: the areas it has in street detail, the day of the world map it's from (20261120), and the folder of
// its fonts and icons. A kit from before phones could copy maps has none of them.
export type KitMap = KitPart & { areas?: Box[]; day?: string; assets?: string };
export type KitListing = { name: string; phone?: boolean; books: KitPart[]; map: KitMap | null };
// address: host:port. key: the kit's key for this phone, sent instead of the code; none from a phone or an older kit.
// pin: the kit's or phone's own key, which its TLS must show (the SHA-256 of its public key, as its QR code gives
// it); none from a kit from before TLS.
export type HomeKit = { name: string; address: string; code: string; key?: string; pin?: string; phone?: boolean };
// A map the phone cuts from the kit's: its file there, and what the listing said of it
export type KitMapFrom = { path: string; day?: string; assets?: string };

export type Problem = "code" | "tries" | "locked" | "unreachable" | "old" | "changed";

export class KitError extends Error {
  constructor(
    readonly problem: Problem,
    message: string,
  ) {
    super(message);
  }
}

const PORT = 8000; // share_port's own

export const FORGOTTEN = "The kit or phone this came from was forgotten. Find it again in Settings.";
export const NEW_CODE = "The code for the kit or phone this comes from has changed. Type the new one in Settings.";
export const CHANGED =
  "The kit at this address can't prove it's the right one. If the kit was set up again, forget it here and scan its " +
  "QR code. If not, another device on this Wi-Fi may be posing as it, so copy nothing from it.";
export const PHONE_CHANGED =
  "That phone can't prove it's the right one. If Tinfoil Kit was installed on it again, forget it here and scan its " +
  "QR code. If not, another device on this Wi-Fi may be posing as it, so copy nothing from it.";

const WAIT = 10_000; // for the kit to answer

// The access code as typed: its 8 digits, whatever spaces or dashes came with them
export function cleanCode(typed: string): string {
  return typed.replace(/\D/g, "");
}

const PIN = /^[A-Za-z0-9_-]{43}$/; // a SHA-256 in URL-safe base64, without padding

// What the person typed or pasted for the kit's address: 192.168.1.20, 192.168.1.20:8000, a name, or the whole link
// from Share with family's message (http://192.168.1.20:8000/?code=48217736), which has the code too, or its QR
// code's, which also names the kit's key (&pin=), as a phone's QR code does.
export function readAddress(typed: string): { address: string; code?: string; pin?: string } | undefined {
  const text = typed.trim();
  if (!text) return undefined;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `http://${text}`);
    if (url.protocol !== "http:" || !url.hostname || url.username || url.password) return undefined;
    const code = cleanCode(url.searchParams.get("code") ?? "");
    const pin = url.searchParams.get("pin") ?? "";
    return { address: `${url.hostname}:${url.port || PORT}`, ...(code && { code }), ...(PIN.test(pin) && { pin }) };
  } catch {
    return undefined;
  }
}

export function fileUrl(kit: Pick<HomeKit, "address" | "pin">, path: string): string {
  const files = `/data/files/${path.split("/").map(encodeURIComponent).join("/")}`;
  return `${kit.pin ? "https" : "http"}://${kit.address}${files}`;
}

export function headers(kit: Pick<HomeKit, "code" | "key">): Record<string, string> {
  return { Authorization: `Bearer ${kit.key ?? kit.code}` };
}

// The kit's page in the phone's browser: the link lets the browser in, as the QR code's does
export function pageUrl(kit: HomeKit): string {
  return `http://${kit.address}/?code=${kit.code}`;
}

export const LOCKED =
  "The kit stopped taking access codes after too many wrong ones. On its computer: More, then Share with family, " +
  "then Let new devices in.";

// How the kit lists this phone among the phones and laptops that are in, beside "Safari on iPhone"
function deviceName(): string {
  return `Tinfoil Kit on ${Platform.OS === "ios" ? (Platform.isPad ? "iPad" : "iPhone") : "Android"}`;
}

// How the phone reaches a kit: TLS (kitRequest), and plain HTTP for a kit from before TLS. Tests stand in.
export type Net = { secure: typeof kitRequest; get: typeof fetch };
const NET: Net = { secure: (o) => kitRequest(o), get: (url, init) => fetch(url, init) };

type Reach = Pick<HomeKit, "address" | "pin" | "phone">;
type Answer = { status: number; text: string; pin?: string }; // pin: the key the kit showed, over TLS

const json = (text: string) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// The kit's key for this phone, for its code, and the kit's own key when the phone had none for it (`pin`, to keep).
// No key from another phone, or a kit from before keys, which keep taking the code: it goes as a Bearer token too, so
// such a kit lets the request through to a page that isn't there, rather than turning it away.
export async function joinKit(
  kit: Pick<HomeKit, "address" | "code" | "pin" | "phone">,
  net: Net = NET,
): Promise<{ key?: string; pin?: string }> {
  if (faked().locked && !kit.phone) throw new KitError("locked", LOCKED);
  const answer = await ask(kit, "/_kit/join", net, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${kit.code}` },
    body: JSON.stringify({ code: kit.code, name: deviceName() }),
  });
  const no = refused(kit, answer);
  if (no) throw no;
  const key = answer.status === 200 ? json(answer.text)?.key : undefined;
  return {
    ...(typeof key === "string" && key.startsWith("tk_") && { key }),
    ...(answer.pin && !kit.pin && { pin: answer.pin }),
  };
}

// What the kit, or a phone shared like one, has for this phone to copy, and the kit's own key when the phone had none
// for it (`pin`, to keep). Its errors say what to do, in the person's words.
export async function listKit(
  kit: Pick<HomeKit, "address" | "code" | "key" | "pin" | "phone">,
  net: Net = NET,
): Promise<{ listing: KitListing; pin?: string }> {
  if (faked().locked && !kit.phone && !kit.key) throw new KitError("locked", LOCKED);
  const answer = await ask(kit, "/data/files", net, { headers: headers(kit) });
  const no = refused(kit, answer);
  if (no) throw no;
  const listing = answer.status === 200 ? json(answer.text) : undefined;
  if (!listing || !Array.isArray(listing.books))
    throw new KitError("old", "This kit can't share with phones yet. Update it: run SETUP on its computer, online.");
  return { listing: listing as KitListing, ...(answer.pin && !kit.pin && { pin: answer.pin }) };
}

// Asks the kit, or a phone shared like one, giving up after a while: over TLS to its key, or with none kept yet, to
// the one it shows. Plain HTTP only for a kit that answers without TLS, and only while the phone has no key for it:
// whatever answers without TLS then isn't the kit, and a phone always has TLS. When it can't be reached, the error
// says what to check.
async function ask(
  kit: Reach,
  path: string,
  net: Net,
  init: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<Answer> {
  try {
    const url = `https://${kit.address}${path}`;
    const got = await net.secure({ url, ...init, ...(kit.pin && { pin: kit.pin }), timeout: WAIT / 1000 });
    return { status: got.status, text: got.body, pin: got.pin };
  } catch (e) {
    if ((e as { code?: string }).code === "ERR_PIN") throw new KitError("changed", kit.phone ? PHONE_CHANGED : CHANGED);
    if (kit.pin || kit.phone) throw await unreachable(kit);
  }
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT);
  try {
    const got = await net.get(`http://${kit.address}${path}`, { ...init, signal: stop.signal });
    return { status: got.status, text: await got.text() };
  } catch {
    throw await unreachable(kit);
  } finally {
    clearTimeout(timer);
  }
}

async function unreachable(kit: Reach): Promise<KitError> {
  // On a Wi-Fi without the internet, Android uses mobile data where it can, and the kit isn't there
  const cellular = (await getNetworkStateAsync().catch(() => undefined))?.type === NetworkStateType.CELLULAR;
  return new KitError(
    "unreachable",
    (kit.phone
      ? "Can't reach that phone. Check that both phones are on the same Wi-Fi, and that it's still on Share with " +
        "a phone."
      : "Can't reach the kit. Check that this phone is on the same Wi-Fi, and that the kit is shared: on its " +
        "computer, More, then Share with family.") +
      (cellular ? " If the Wi-Fi has no internet, turn off mobile data while you copy." : ""),
  );
}

// What it means when the kit, or a phone shared like one, turns this phone away, in the person's words
function refused(kit: Pick<HomeKit, "phone" | "key">, answer: Answer): KitError | undefined {
  if (answer.status === 401)
    return new KitError(
      "code",
      kit.phone
        ? "That code didn't work. It's on the other phone, under Share with a phone."
        : kit.key
          ? "The kit signed this phone out, or has a new code. Type its code again: it's on the kit's computer, " +
            "More, then Share with family."
          : "That code didn't work. It's on the kit's computer: More, then Share with family.",
    );
  if (answer.status !== 429) return undefined;
  return json(answer.text)?.locked
    ? new KitError("locked", LOCKED)
    : new KitError("tries", "Too many tries. Wait a few minutes, then try again.");
}

const byEdition = new Map(catalog.flatMap((b) => b.editions.map((e) => [e, b.id] as const)));

// Which of the phone's books a kit's book is: the same one, or another edition of it (the kit may have Wikipedia with
// pictures, the phone's own is the smallest). Undefined for a book this version of the app doesn't know.
export function phoneBook(part: KitPart): string | undefined {
  return byEdition.get(part.id);
}

// The book's file: its one ZIM
export function zimOf(part: KitPart): KitFile | undefined {
  return part.files.find((f) => f.path.endsWith(".zim"));
}

export function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

const NEAR = 1e-6; // degrees: the same box, as the kit and this app each have it from regions.json

// The places whose map the phone can cut from the kit's: the kit's own, whose areas its map has (all of them together
// first, as a phone's map of a place and the places beside it lists them), and the place the phone's map is of when
// it's inside them
export function kitPlaces(map: KitMap | null, mine?: string): Place[] {
  const areas = map?.areas ?? [];
  if (!kitMapFile(map)) return [];
  const same = (a: Box, b: Box) => a.every((x, i) => Math.abs(x - b[i]) < NEAR);
  const inside = (b: Box) =>
    areas.some((a) => b[0] >= a[0] - NEAR && b[1] >= a[1] - NEAR && b[2] <= a[2] + NEAR && b[3] <= a[3] + NEAR);
  const own = areas.map((a) => places.find((p) => same(p.bbox, a)));
  const all = own.length > 1 && own.every((p) => p) ? place(own.map((p) => p!.id).join("+")) : undefined;
  const yours = mine?.includes("+") && mine !== all?.id ? place(mine) : undefined; // with places beside it
  return [
    ...(all ? [all] : []),
    ...places.filter((p) => areas.some((a) => same(p.bbox, a)) || (p.id === mine && inside(p.bbox))),
    ...(yours?.boxes.every(inside) ? [yours] : []),
  ];
}

// Where the phone cuts its map from: the kit's map file, with what the listing said of it
export function kitMapFrom(map: KitMap | null): KitMapFrom | undefined {
  const file = kitMapFile(map);
  if (!map || !file) return undefined;
  return { path: file.path, ...(map.day && { day: map.day }), ...(map.assets && { assets: map.assets }) };
}

function kitMapFile(map: KitMap | null): KitFile | undefined {
  return map?.files.find((f) => f.path.endsWith(".pmtiles"));
}
