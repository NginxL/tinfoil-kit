// Checks a founding backer's receipt, the receipt.json their card brings to Sentry (src/kit/backers.ts): whether the App
// Store or Google Play signed it, for this app and a backer's spot, outside a sandbox, and what the spot needs: the
// product, the day it was bought and the purchase's key. AGENTS.md, Adding a founding backer.
// usage: node mobile/store/backer.ts receipt.json...
import { createHash, createPublicKey, verify, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";

const APP = "com.tinfoilkit.app";
const PRODUCTS = ["backer.a", "backer.b"];

// Apple Root CA - G3, which every App Store receipt chains to: its SHA-256 fingerprint, as Apple lists it
// (support.apple.com/126047)
export const APPLE_ROOT =
  "63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79";

// The marks Apple puts in the certificates that sign App Store receipts, in their DER bytes: the intermediate's
// (1.2.840.113635.100.6.2.1) and the signing certificate's (1.2.840.113635.100.6.11.1)
const MIDDLE = Buffer.from("060a2a864886f76364060201", "hex");
const LEAF = Buffer.from("060a2a864886f76364060b01", "hex");

// The app's licensing key from Play Console (Monetization setup, Licensing), which signs its Google Play purchases.
// It's public. Fill it in once the app is in Play Console.
export const PLAY_KEY = "";

export type Receipt = { store: string; product: string; date: number; key: string; receipt: string };
export type Checked = {
  store: string;
  product?: string;
  bought?: string;
  key?: string;
  where?: string;
  problems: string[];
};
type Bought = { app: string; product: string; at: number; id: string; where?: string };

// As the phone works out a purchase's key: the first 16 hex digits of the SHA-256 of Apple's original transaction ID
// or Google's purchase token (Tips.swift, Tips.kt)
const keyOf = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 16);
const part = (text: string) => JSON.parse(Buffer.from(text, "base64url").toString());

// StoreKit's signed transaction: a JWS whose certificates must run from Apple's root to the key that signed it
function apple(jws: string, root: string, problems: string[]): Bought {
  const [header, payload, signature] = jws.split(".");
  const { alg, x5c = [] } = part(header);
  const t = part(payload);
  const chain = (x5c as string[]).map((c) => new X509Certificate(Buffer.from(c, "base64")));
  const [leaf, middle, top] = chain;
  const signed = new Date(t.signedDate);
  const ok =
    alg === "ES256" &&
    chain.length === 3 &&
    top.fingerprint256 === root &&
    middle.verify(top.publicKey) &&
    leaf.verify(middle.publicKey) &&
    middle.raw.includes(MIDDLE) &&
    leaf.raw.includes(LEAF) &&
    chain.every((c) => new Date(c.validFrom) <= signed && signed <= new Date(c.validTo)) &&
    verify(
      "sha256",
      Buffer.from(`${header}.${payload}`),
      { key: leaf.publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    );
  if (!ok) problems.push("not signed by the App Store");
  if (t.environment !== "Production") problems.push(`a ${t.environment} purchase, not a real one`);
  const at = t.originalPurchaseDate ?? t.purchaseDate;
  return { app: t.bundleId, product: t.productId, at, id: String(t.originalTransactionId), where: t.storefront };
}

// Google Play's purchase: its JSON, signed with the app's licensing key
function google(receipt: string, key: string, problems: string[]): Bought {
  const { json, signature } = JSON.parse(receipt);
  const p = JSON.parse(json);
  if (!key) problems.push("no Play licensing key yet: fill in PLAY_KEY");
  else {
    const pub = createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
    if (!verify("sha1", Buffer.from(json), pub, Buffer.from(signature, "base64")))
      problems.push("not signed by Google Play");
  }
  if (!p.orderId) problems.push("no order number: a test purchase");
  if (p.purchaseState !== 0) problems.push("not paid for");
  return { app: p.packageName, product: p.productId, at: p.purchaseTime, id: String(p.purchaseToken) };
}

export function check(r: Receipt, trust = { appleRoot: APPLE_ROOT, playKey: PLAY_KEY }): Checked {
  const problems: string[] = [];
  let got: Bought | undefined;
  try {
    if (r.store === "apple") got = apple(r.receipt, trust.appleRoot, problems);
    if (r.store === "google") got = google(r.receipt, trust.playKey, problems);
  } catch {
    got = undefined;
  }
  if (!got) return { store: r.store, problems: ["not a receipt from the App Store or Google Play"] };
  if (got.app !== APP) problems.push(`for another app, ${got.app}`);
  if (!PRODUCTS.includes(got.product)) problems.push(`for ${got.product}, not a backer's spot`);
  const key = keyOf(got.id);
  if (key !== r.key) problems.push("its key isn't the one on the card");
  if (got.product !== r.product) problems.push("its product isn't the one on the card");
  const bought = new Date(got.at).toISOString().slice(0, 10);
  return { store: r.store, product: got.product, bought, key, where: got.where, problems };
}

if (process.argv[1]?.endsWith("backer.ts")) {
  const files = process.argv.slice(2);
  const checked = files.map((file) => ({ file, ...check(JSON.parse(readFileSync(file, "utf8"))) }));
  for (const c of checked) console.log(JSON.stringify(c));
  process.exit(checked.every((c) => !c.problems.length) ? 0 : 1);
}
