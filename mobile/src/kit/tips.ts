// The tip jar: seven amounts, each given once or every year, which unlock nothing, and the founding backer's tier, which
// puts the person on the Supporters page (backers.ts), all through the App Store or Google Play. A yearly tip renews
// until the person cancels it in the store, and giving another amount every year changes it. A small file on the website, phone.json (site/public/),
// says where tips show, so a switch there brings them to Reading without an update. The phone reads it at most once
// a day, while online, sends nothing with it, and keeps the last one it read; until it has read one, it goes by the copy
// built into the app.
//
// To compare two versions, the file names a test: each phone picks version a or b at random and keeps that to itself,
// and each version has its own store products (tip.a.1 to tip.a.7, given once, yearly.a.1 to yearly.a.7, every year,
// and backer.a; the same for b), so the App Store's and Google Play's sales reports show which version earned more. The
// stores set the amounts: in both versions, .1 is $1, .2 $10, .3 $5, .4 $25, .5 $50, .6 $100 and .7 $250, once or a
// year, and the backer's tier is $25 in a and $100 in b. A test of amounts changes the prices of one version's products
// there, and a new test gets a new name, which splits the phones afresh.
import { AppState } from "react-native";

import * as native from "../../modules/kit-files";
import built from "../../../site/public/phone.json";
import { findBacker } from "./backers";
import { faked, FAILED, useFakes } from "./qa";
import { store, useKit, type State } from "./store";

export const SETTINGS = process.env.EXPO_PUBLIC_PHONE_SETTINGS || "https://tinfoilkit.com/phone.json";
const DAY = 24 * 60 * 60 * 1000;

export type Version = { library: boolean }; // library: a card in Reading too, as well as Settings
export type Tips = { a: Version; b?: Version; test?: string };
export type Tier = { title: string; line: string };

// The first two amounts, in both versions, with names; Another amount has the other five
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

const AMOUNTS = [1, 2, 3, 4, 5, 6, 7];
const products = (kind: string, v: string) => AMOUNTS.map((n) => `${kind}.${v}.${n}`);

// Every version's yearly tips: a phone keeps giving what it picked, whichever version it's in now
export const YEARLY = [...products("yearly", "a"), ...products("yearly", "b")];

export type Jar = { version: "a" | "b"; library: boolean; ids: string[]; yearly: string[]; backer: string };

export function jar(s: Pick<State, "tips" | "tipSeed">, fakes = faked()): Jar {
  const tips = s.tips ?? BUILT;
  const v = fakes.tipVersion ?? versionOf(tips, s.tipSeed ?? "");
  const { library } = (v === "b" && tips.b) || tips.a;
  const ids = products("tip", v);
  return { version: v, library: fakes.tipCard ?? library, ids, yearly: products("yearly", v), backer: `backer.${v}` };
}

// Which of the seven amounts a product is, from 0: the same in each version, given once or every year
export function amountOf(id: string): number {
  return Number(id.split(".")[2]) - 1;
}

export function useJar(): Jar {
  const tips = useKit((s) => s.tips);
  const tipSeed = useKit((s) => s.tipSeed);
  return jar({ tips, tipSeed }, useFakes());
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
const PRETEND = ["$1.00", "$10.00", "$5.00", "$25.00", "$50.00", "$100.00", "$250.00"];

export function pretendPrice(id: string): string {
  return id === "backer.b" ? "$100.00" : id === "backer.a" ? "$25.00" : (PRETEND[amountOf(id)] ?? "$1.00");
}

// Each product's price as the store shows it, in the person's own currency, or nothing if the store can't offer them all
export async function prices(ids: string[]): Promise<string[] | undefined> {
  if (faked().tips) return ids.map(pretendPrice);
  const found = new Map((await native.tipPrices(ids)).map((p) => [p.id, p.price]));
  return ids.every((id) => found.has(id)) ? ids.map((id) => found.get(id)!) : undefined;
}

export type Given = "done" | "pending" | "cancelled"; // pending: waiting for someone's approval, such as a parent's

let pretendYearly: string | undefined; // the pretend store's yearly tip, until the app restarts

// A tip, once or every year, through the store's own sheet. A yearly tip while one's already given changes it: the
// App Store moves it within its subscription group, and Google Play replaces it, with what's left of the year credited.
export async function give(id: string): Promise<Given> {
  const pretend = faked().tips;
  if (pretend) await new Promise((r) => setTimeout(r, 600));
  if (pretend === "fail") throw new Error(FAILED);
  if (pretend && id.startsWith("yearly.")) pretendYearly = id;
  const given = pretend ? "done" : await native.tip(id);
  if (given === "done") store.tipped();
  return given;
}

export type Yearly = { id: string; renews: boolean }; // renews: false once it's cancelled, until its year is up

// The yearly tip this phone's store account gives, if any
export async function yearlyTip(): Promise<Yearly | undefined> {
  if (faked().tips) return pretendYearly ? { id: pretendYearly, renews: true } : undefined;
  try {
    return await native.yearly(YEARLY);
  } catch {
    return undefined; // no store on this phone
  }
}
