// The founding backer's tier: one purchase, which the App Store or Google Play keeps for the person's account, that puts
// them on the Supporters page for good, and the earlier they bought, the bigger their spot. After paying, they send a
// card (the name to show, an idea for their avatar and a message, each optional) with the store's receipt, through
// Sentry, which tells the maintainer. Someone checks the receipt and the words, makes the avatar and adds them to
// supporters.ts for the next version (AGENTS.md, "Founding backers").
import * as native from "../../modules/kit-files";
import { faked, FAILED, type Fakes } from "./qa";
import { sendFeedback } from "./sentry";
import { store } from "./store";
import { SUPPORTERS, type Supporter } from "./supporters";
import type { Given } from "./tips";

// Every version's backer product: a phone keeps what it bought, whichever version it's in now
export const BACKERS = ["backer.a", "backer.b"];

export type Cohort = { title: string; from: number; to: number };

export const COHORTS: Cohort[] = [
  { title: "First 10", from: 1, to: 10 },
  { title: "First 100", from: 11, to: 100 },
  { title: "First 1,000", from: 101, to: 1000 },
  { title: "Backers", from: 1001, to: Infinity },
];

export function inCohort(c: Cohort, list: Supporter[]): Supporter[] {
  return list.filter((s) => s.n >= c.from && s.n <= c.to);
}

// The spots still open in a cohort, as far as this version knows: backers who bought since come in later versions
export function open(c: Cohort, list: Supporter[]): number {
  return c.to - c.from + 1 - inCohort(c, list).length;
}

// Where the next backer goes: the first cohort with a spot open
export function filling(list: Supporter[]): Cohort {
  return COHORTS.find((c) => open(c, list) > 0) ?? COHORTS[COHORTS.length - 1];
}

export function cohortOf(n: number): Cohort {
  return COHORTS.find((c) => n <= c.to) ?? COHORTS[COHORTS.length - 1];
}

// This phone's own spot, once a version has it
export function mine(list: Supporter[], key?: string): Supporter | undefined {
  return key ? list.find((s) => s.key === key) : undefined;
}

// The testing menu's pretend supporters: a page partly full, with names and words like real ones
const FIRST = ["Maya", "Ben", "Grace", "Sam", "Dana", "Luis", "Priya", "Tom", "Aisha", "Jonah", "Elena", "Marcus"];
const MORE = ["Hana", "Will", "Rosa", "Deepak", "Claire", "Andre", "Mei", "Owen", "Fatima", "Nico", "June", "Ray"];
const INITIALS = "RKLTMOBSWDCHPAGN";
const WORDS = [
  "Stay ready, stay kind.",
  "For the next ice storm.",
  "Check on your neighbors.",
  "Thanks for building this for everyone.",
  "Bought it the night the power went out.",
  "For my kids, who'll know what to do.",
  "Keep it free. Keep it offline.",
  "Hello from a cabin with no signal.",
];
const GROUPS = ["The Okafor family", "Northside CERT", "Ham radio club of Tulsa"];
const AVATAR = require("../../assets/supporters/example.jpg");

let pretend: Supporter[] | undefined;

export function pretendSupporters(): Supporter[] {
  if (pretend) return pretend;
  const taken = [...range(1, 7), ...range(11, 51), ...range(101, 250)];
  pretend = taken.map((n, i) => {
    const first = (i % 2 ? MORE : FIRST)[i % 12];
    const name = i % 17 === 4 ? GROUPS[i % GROUPS.length] : `${first} ${INITIALS[(i * 7) % INITIALS.length]}.`;
    const date = new Date(Date.UTC(2026, 11, 1 + Math.floor(i / 3))).toISOString().slice(0, 10);
    const message = i % 3 === 2 ? undefined : WORDS[i % WORDS.length];
    return { n, name, date, ...(message && { message }), avatar: AVATAR, key: `pretend${n}` };
  });
  return pretend;
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

export function supporters(fakes: Fakes = faked()): Supporter[] {
  return fakes.supporters ? pretendSupporters() : SUPPORTERS;
}

// The backer's purchase, through the store's own sheet
export async function back(id: string): Promise<Given> {
  const pretending = faked().tips;
  if (pretending) await new Promise((r) => setTimeout(r, 600));
  if (pretending === "fail") throw new Error(FAILED);
  if (pretending) {
    // No. 12 among the pretend supporters, so a tester sees each way the spot stands
    store.setBacker({ product: id, date: Date.now(), key: "pretend12", receipt: "", store: "pretend" });
    return "done";
  }
  const { state, proof } = await native.back(id);
  if (proof) store.setBacker(proof);
  return state;
}

// A backer's purchase this phone's store account owns, after a reinstall or one someone approved later. To restore, the
// App Store is asked first, which can ask the person to sign in.
export async function findBacker(restore = false) {
  if (faked().tips) return;
  const proof = await native.backed(BACKERS, restore).catch(() => undefined);
  if (proof) store.setBacker(proof);
}

export type Card = { name: string; idea: string; message: string };

export const LIMITS: Record<keyof Card, number> = { name: 40, idea: 200, message: 160 };

// The card, with the receipt that shows who's owed a spot. Sentry keeps it on the phone until it's online. Sending
// again is fine: the newest card counts.
export function sendCard(card: Card) {
  const b = store.get().backer;
  if (!b) return;
  const sent: Card = {
    name: card.name.trim().slice(0, LIMITS.name),
    idea: card.idea.trim().slice(0, LIMITS.idea),
    message: card.message.trim().slice(0, LIMITS.message),
  };
  if (b.store !== "pretend") {
    const text = [
      "Founding backer",
      `Name: ${sent.name || "(none)"}`,
      `Avatar idea: ${sent.idea || "(none)"}`,
      `Message: ${sent.message || "(none)"}`,
      `${b.product}, bought ${new Date(b.date).toISOString().slice(0, 10)}`,
    ].join("\n");
    const receipt = { store: b.store, product: b.product, date: b.date, key: b.key, receipt: b.receipt };
    sendFeedback(text, {
      name: sent.name || undefined,
      tags: { kind: "backer", product: b.product },
      attachments: [{ filename: "receipt.json", data: JSON.stringify(receipt), contentType: "application/json" }],
    });
  }
  store.cardSent(sent, Date.now());
}
