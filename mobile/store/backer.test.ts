import { createHash } from "node:crypto";

import { expect, test } from "@jest/globals";

import { check, type Receipt } from "./backer";
// Receipts signed as the stores sign them, with a made-up root, intermediate and signing certificate in Apple's shape and
// a made-up Play key: their public halves only
import F from "./backer.test.json";

const TRUST = { appleRoot: F.root, playKey: F.playKey };
const keyOf = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 16);
const APPLE_KEY = keyOf("2000001234567890");
const GOOGLE_KEY = keyOf(JSON.parse(F.google.json).purchaseToken);

const card = (r: Partial<Receipt>): Receipt => ({
  store: "apple",
  product: "backer.b",
  date: 0,
  key: APPLE_KEY,
  receipt: F.apple,
  ...r,
});

// The same JWS with its payload changed and its signature kept
function changed(jws: string, change: object): string {
  const [header, payload, signature] = jws.split(".");
  const was = JSON.parse(Buffer.from(payload, "base64url").toString());
  return [header, Buffer.from(JSON.stringify({ ...was, ...change })).toString("base64url"), signature].join(".");
}

test("an App Store receipt that chains to the root checks out, with the product, the day and the key", () => {
  expect(check(card({}), TRUST)).toEqual({
    store: "apple",
    product: "backer.b",
    bought: "2026-12-03",
    key: APPLE_KEY,
    where: "USA",
    problems: [],
  });
});

test("a receipt not chained to Apple's own root, or changed after signing, is turned down", () => {
  expect(check(card({})).problems).toEqual(["not signed by the App Store"]); // the made-up root isn't Apple's
  const cheaper = check(card({ receipt: changed(F.apple, { productId: "backer.a" }), product: "backer.a" }), TRUST);
  expect(cheaper.problems).toEqual(["not signed by the App Store"]);
  const later = check(card({ receipt: changed(F.apple, { signedDate: Date.UTC(2040, 0, 1) }) }), TRUST);
  expect(later.problems).toEqual(["not signed by the App Store"]); // after its certificates ran out, and changed too
});

test("a sandbox purchase, a card for someone else's purchase, or not a receipt at all is left out", () => {
  const sandbox = check(card({ receipt: F.sandbox, key: keyOf("2000009999") }), TRUST);
  expect(sandbox.problems).toEqual(["a Sandbox purchase, not a real one"]);
  expect(check(card({ key: "0000000000000000" }), TRUST).problems).toEqual(["its key isn't the one on the card"]);
  expect(check(card({ product: "backer.a" }), TRUST).problems).toEqual(["its product isn't the one on the card"]);
  expect(check(card({ receipt: "not.a.jws" }), TRUST).problems).toEqual([
    "not a receipt from the App Store or Google Play",
  ]);
  expect(check(card({ store: "pretend" }), TRUST).problems).toEqual([
    "not a receipt from the App Store or Google Play",
  ]);
});

test("a Google Play purchase checks out with the app's licensing key, and not without it or changed", () => {
  const google = card({ store: "google", product: "backer.a", key: GOOGLE_KEY, receipt: JSON.stringify(F.google) });
  expect(check(google, TRUST)).toEqual({
    store: "google",
    product: "backer.a",
    bought: "2026-12-02",
    key: GOOGLE_KEY,
    where: undefined,
    problems: [],
  });
  expect(check(google).problems).toEqual(["no Play licensing key yet: fill in PLAY_KEY"]);
  const json = F.google.json.replace('"purchaseState":0', '"purchaseState":0 ');
  const edited = { ...google, receipt: JSON.stringify({ ...F.google, json }) };
  expect(check(edited, TRUST).problems).toEqual(["not signed by Google Play"]);
  const test = F.google.json.replace(/"orderId":"[^"]*",/, "");
  const tester = { ...google, receipt: JSON.stringify({ ...F.google, json: test }) };
  expect(check(tester, TRUST).problems).toEqual(["not signed by Google Play", "no order number: a test purchase"]);
});
