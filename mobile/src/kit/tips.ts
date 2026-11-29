// The tip jar: tips through the App Store or Google Play, which unlock nothing. A small file on the website, phone.json
// (site/public/), says where tips show and in which words, so a switch there brings them to the Library without an
// update. The phone reads it at most once a day, while online, sends nothing with it, and keeps the last one it read;
// until it has read one, it goes by the copy built into the app.
//
// To compare two versions, the file names a test: each phone picks version a or b at random and keeps that to itself,
// and each version tips with its own store products (tip.a.1 to tip.a.3, tip.b.1 to tip.b.3), so the App Store's and
// Google Play's sales reports show which version earned more. The stores set the amounts: a test of amounts changes the
// prices of one version's products there, and a new test gets a new name, which splits the phones afresh.
import { AppState, Platform } from "react-native";

import * as native from "../../modules/kit-files";
import built from "../../../site/public/phone.json";
import { faked, FAILED, useFakes } from "./qa";
import { store, useKit, type State } from "./store";

export const SETTINGS = process.env.EXPO_PUBLIC_PHONE_SETTINGS || "https://tinfoilkit.com/phone.json";
const DAY = 24 * 60 * 60 * 1000;

export type Style = "pays" | "supply";
export type Version = { style: Style; library: boolean }; // library: a card on the Library too, as well as Settings
export type Tips = { a: Version; b?: Version; test?: string };
export type Tier = { title: string; line: string };

// The two sets of words. The App Store's fee is $99 a year, so a $1 tip, less Apple's cut, pays for about three days.
export const STYLES: Record<Style, Tier[]> = {
  pays: [
    {
      title: "Keep the lights on",
      line:
        Platform.OS === "ios"
          ? "About three days of Apple's yearly fee to be in the App Store."
          : "Helps pay for the website and the app store accounts.",
    },
    { title: "Buy me a coffee", line: "Fuel for the next fix." },
    { title: "Fund the next update", line: "The AI and the hours that keep Tinfoil Kit growing." },
  ],
  supply: [
    { title: "A can of beans", line: "Every pantry starts somewhere." },
    { title: "A cup of coffee", line: "Fuel for the person who makes Tinfoil Kit." },
    { title: "A pack of batteries", line: "Keeps the updates coming." },
  ],
};

function version(v: unknown): Version | undefined {
  if (!v || typeof v !== "object") return undefined;
  const { style, library } = v as Record<string, unknown>;
  if (typeof style !== "string" || !Object.keys(STYLES).includes(style)) return undefined;
  return { style: style as Style, library: library === true };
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

export const BUILT: Tips = parse(built) ?? { a: { style: "pays", library: false } };

// Where a phone falls, from 0 to 1, for a test: the same each time for the same seed and test (FNV-1a)
export function share(seed: string, test: string): number {
  let h = 0x811c9dc5;
  for (const ch of `${seed}/${test}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h / 2 ** 32;
}

export function versionOf(tips: Tips, seed: string): "a" | "b" {
  return tips.b && tips.test && share(seed, tips.test) >= 0.5 ? "b" : "a";
}

export type Jar = { version: "a" | "b"; style: Style; library: boolean; ids: string[]; tiers: Tier[] };

export function jar(s: State, fakes = faked()): Jar {
  const tips = s.tips ?? BUILT;
  const v = fakes.tipVersion ?? versionOf(tips, s.tipSeed ?? "");
  const { style, library } = (v === "b" && tips.b) || tips.a;
  return {
    version: v,
    style,
    library: fakes.tipCard ?? library,
    ids: [1, 2, 3].map((n) => `tip.${v}.${n}`),
    tiers: STYLES[style],
  };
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

// Once the store has loaded: the seed for tests, the settings, and any tip that went through while the app was closed
export function startTips() {
  store.seedTips();
  readSettings();
  AppState.addEventListener("change", (s) => {
    if (s === "active") readSettings();
  });
  native.settleTips();
}

// What the testing menu's pretend store asks
export const PRETEND = ["$1.00", "$5.00", "$10.00"];

// Each tip's price as the store shows it, in the person's own currency, or nothing if the store can't offer them all
export async function prices(ids: string[]): Promise<string[] | undefined> {
  if (faked().tips) return PRETEND;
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
