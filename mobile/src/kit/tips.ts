// The tip jar: two tips, which unlock nothing, and the founding backer's tier, which puts the person on the Supporters
// page (backers.ts), all through the App Store or Google Play. A small file on the website, phone.json (site/public/),
// says where tips show, so a switch there brings them to the Library without an update. The phone reads it at most once
// a day, while online, sends nothing with it, and keeps the last one it read; until it has read one, it goes by the copy
// built into the app.
//
// To compare two versions, the file names a test: each phone picks version a or b at random and keeps that to itself,
// and each version has its own store products (tip.a.1, tip.a.2 and backer.a; tip.b.1, tip.b.2 and backer.b), so the
// App Store's and Google Play's sales reports show which version earned more. The stores set the amounts: the tips are
// $1 and $10 in both, the backer's tier $25 in a and $100 in b. A test of amounts changes the prices of one version's
// products there, and a new test gets a new name, which splits the phones afresh.
import { AppState } from "react-native";

import * as native from "../../modules/kit-files";
import built from "../../../site/public/phone.json";
import { findBacker } from "./backers";
import { faked, FAILED, useFakes } from "./qa";
import { store, useKit, type State } from "./store";

export const SETTINGS = process.env.EXPO_PUBLIC_PHONE_SETTINGS || "https://tinfoilkit.com/phone.json";
const DAY = 24 * 60 * 60 * 1000;

export type Version = { library: boolean }; // library: a card on the Library too, as well as Settings
export type Tips = { a: Version; b?: Version; test?: string };
export type Tier = { title: string; line: string };

// The two tips, in both versions
export const TIERS: Tier[] = [
  { title: "Tip the dev", line: "A thank-you to the person who makes Tinfoil Kit." },
  { title: "Support continued development", line: "Helps keep Tinfoil Kit growing." },
];

function version(v: unknown): Version | undefined {
  if (!v || typeof v !== "object") return undefined;
  return { library: (v as { library?: unknown }).library === true };
}

// The tips in a phone.json, or nothing if it's not one this app understands: the phone then keeps what it had
export function parse(json: unknown): Tips | undefined {
  const tips = json && typeof json === "object" ? (json as { tips?: unknown }).tips : undefined;
  if (!tips || typeof tips !== "object") return undefined;
  const t = tips as Record<string, unknown>;
  const a = version(t.a);
  if (!a) return undefined;
  const b = version(t.b);
  return b && typeof t.test === "string" && t.test ? { a, b, test: t.test } : { a };
}

export const BUILT: Tips = parse(built) ?? { a: { library: false } };

// Where a phone falls, from 0 to 1, for a test: the same each time for the same seed and test (FNV-1a)
export function share(seed: string, test: string): number {
  let h = 0x811c9dc5;
  for (const ch of `${seed}/${test}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h / 2 ** 32;
}

export function versionOf(tips: Tips, seed: string): "a" | "b" {
  return tips.b && tips.test && share(seed, tips.test) >= 0.5 ? "b" : "a";
}

export type Jar = { version: "a" | "b"; library: boolean; ids: string[]; backer: string };

export function jar(s: State, fakes = faked()): Jar {
  const tips = s.tips ?? BUILT;
  const v = fakes.tipVersion ?? versionOf(tips, s.tipSeed ?? "");
  const { library } = (v === "b" && tips.b) || tips.a;
  return { version: v, library: fakes.tipCard ?? library, ids: [`tip.${v}.1`, `tip.${v}.2`], backer: `backer.${v}` };
}

export function useJar(): Jar {
  return jar(useKit(), useFakes());
}

let reading = false;

// phone.json again, if a day has gone by since the last one (or the testing menu asks): with no cookies, and nothing
// about the phone
export async function readSettings(now = Date.now(), force = false) {
  const last = store.get().tips?.at;
  if (reading || (!force && last !== undefined && now - last < DAY)) return;
  reading = true;
  try {
    const res = await fetch(SETTINGS, { credentials: "omit", headers: { Accept: "application/json" } });
    const tips = res.ok ? parse(await res.json()) : undefined;
    if (tips) store.setTips({ ...tips, at: now });
  } catch {
    // offline, or the site is down: the next time the app opens
  } finally {
    reading = false;
  }
}

// Once the store has loaded: the seed for tests, the settings, any purchase that went through while the app was closed,
// and a backer's purchase from before a reinstall
export function startTips() {
  store.seedTips();
  readSettings();
  AppState.addEventListener("change", (s) => {
    if (s === "active") readSettings();
  });
  native.settleTips();
  findBacker();
}

// What the testing menu's pretend store asks
export function pretendPrice(id: string): string {
  return id === "backer.b" ? "$100.00" : id === "backer.a" ? "$25.00" : id.endsWith(".1") ? "$1.00" : "$10.00";
}

// Each product's price as the store shows it, in the person's own currency, or nothing if the store can't offer them all
export async function prices(ids: string[]): Promise<string[] | undefined> {
  if (faked().tips) return ids.map(pretendPrice);
  const found = new Map((await native.tipPrices(ids)).map((p) => [p.id, p.price]));
  return ids.every((id) => found.has(id)) ? ids.map((id) => found.get(id)!) : undefined;
}

export type Given = "done" | "pending" | "cancelled"; // pending: waiting for someone's approval, such as a parent's

// A tip, through the store's own sheet
export async function give(id: string): Promise<Given> {
  const pretend = faked().tips;
  if (pretend) await new Promise((r) => setTimeout(r, 600));
  if (pretend === "fail") throw new Error(FAILED);
  const given = pretend ? "done" : await native.tip(id);
  if (given === "done") store.tipped();
  return given;
}
