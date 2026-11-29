import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, test } from "@jest/globals";

import {
  apple,
  appleApi,
  appleToken,
  google,
  googleApi,
  googleAssertion,
  LEVELS,
  PRODUCTS,
  screenshots,
  type Product,
} from "./products";

type Rec = { id: string; type: string; attributes: any; relationships: any };
const reply = (status: number, body?: unknown) =>
  ({ ok: status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) }) as Response;
const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});
const lines = () => {
  const said: string[] = [];
  return { said, log: (line: string) => said.push(line) };
};
const md5 = (text: string) => createHash("md5").update(text).digest("hex");
const shotOf = (p: Product) =>
  `${p.kind === "tip" ? "tips" : p.kind === "yearly" ? "tips-yearly" : "backer"}-${p.id.split(".")[1]}`;

// An unzipped store-iPhone artifact: each screen a file whose bytes are its own name
function folder() {
  const dir = mkdtempSync(join(tmpdir(), "screens-"));
  mkdirSync(join(dir, "iPhone"));
  for (const name of ["tips-a", "tips-yearly-a", "backer-a", "tips-b", "tips-yearly-b", "backer-b"])
    writeFileSync(join(dir, "iPhone", `${name}.png`), name);
  writeFileSync(join(dir, "iPhone", "notes.txt"), "not a screen");
  return dir;
}

// App Store Connect as the script sees it: records tied to each other, prices in three countries and two pages of them
function appStore() {
  const recs: Rec[] = [{ id: "app", type: "apps", attributes: { bundleId: "com.tinfoilkit.app" }, relationships: {} }];
  const writes: string[] = [];
  const uploads = new Map<string, string>();
  let made = 0;
  const add = (r: Partial<Rec>, id = `r${made++}`) => {
    const rec = { id, type: r.type as string, attributes: { ...r.attributes }, relationships: { ...r.relationships } };
    recs.push(rec);
    return rec;
  };
  const under = (type: string, rel: string, id: string) =>
    recs.filter((r) => r.type === type && r.relationships[rel]?.data.id === id);
  const COUNTRIES = ["USA", "CAN", "JPN"];
  const PRICES = ["0.99", "1.00", "4.99", "5.00", "9.99", "10.00", "25.00", "50.00", "100.00", "250.00"];
  // A resource's own list, by the last part of its path: the type and the relationship back to it
  const LISTS: Record<string, [string, string]> = {
    inAppPurchasesV2: ["inAppPurchases", "app"],
    subscriptionGroups: ["subscriptionGroups", "app"],
    subscriptions: ["subscriptions", "group"],
    inAppPurchaseLocalizations: ["inAppPurchaseLocalizations", "inAppPurchaseV2"],
    subscriptionLocalizations: ["subscriptionLocalizations", "subscription"],
    subscriptionGroupLocalizations: ["subscriptionGroupLocalizations", "subscriptionGroup"],
    prices: ["subscriptionPrices", "subscription"],
  };
  const ONES: Record<string, [string, string]> = {
    inAppPurchaseAvailability: ["inAppPurchaseAvailabilities", "inAppPurchase"],
    subscriptionAvailability: ["subscriptionAvailabilities", "subscription"],
    iapPriceSchedule: ["inAppPurchasePriceSchedules", "inAppPurchase"],
  };
  const SHOTS: Record<string, [string, string]> = {
    inAppPurchases: ["inAppPurchaseAppStoreReviewScreenshots", "inAppPurchaseV2"],
    subscriptions: ["subscriptionAppStoreReviewScreenshots", "subscription"],
  };

  async function fetch(input: string, init: RequestInit = {}) {
    const url = new URL(input);
    const method = init.method ?? "GET";
    if (url.host === "upload.example") {
      uploads.set(url.pathname.slice(1), new TextDecoder().decode(init.body as Uint8Array));
      return reply(200);
    }
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer token");
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    const [, , kind, id, part] = url.pathname.split("/").map(decodeURIComponent);
    if (method !== "GET") writes.push(`${method} ${url.pathname}`);
    if (method === "GET" && kind === "apps" && !id) return reply(200, { data: recs.filter((r) => r.type === "apps") });
    if (method === "GET" && kind === "territories")
      return reply(200, { data: COUNTRIES.map((c) => ({ type: "territories", id: c })) });
    if (method === "GET" && part === "pricePoints") {
      const page = url.searchParams.get("page") === "2";
      const data = PRICES.slice(page ? 5 : 0, page ? 10 : 5).map((price) => ({
        id: `${kind}:${id}:USA:${price}`,
        attributes: { customerPrice: price },
      }));
      return reply(200, { data, links: page ? {} : { next: `${url.href}&page=2` } });
    }
    if (method === "GET" && part === "equalizations")
      return reply(200, {
        data: ["CAN", "JPN"].map((c) => ({ id: `${id}→${c}`, relationships: { territory: { data: { id: c } } } })),
      });
    if (method === "GET" && LISTS[part]) return reply(200, { data: under(...LISTS[part], id) });
    if (method === "GET" && (ONES[part] || part === "appStoreReviewScreenshot")) {
      const [type, rel] = ONES[part] ?? SHOTS[kind];
      const [rec] = under(type, rel, id);
      const included = part === "iapPriceSchedule" ? under("inAppPurchasePrices", "inAppPurchaseV2", id) : [];
      return rec ? reply(200, { data: rec, included }) : reply(404, { errors: [{ title: "Not found" }] });
    }
    if (method === "POST") {
      const rec = add(body.data);
      if (rec.type === "inAppPurchases" || rec.type === "subscriptions") rec.attributes.state = "READY_TO_SUBMIT";
      if (rec.type.endsWith("ReviewScreenshots")) {
        const { fileSize } = rec.attributes;
        const headers = [{ name: "Content-Type", value: "image/png" }];
        rec.attributes.uploadOperations = [
          {
            method: "PUT",
            url: `https://upload.example/${rec.id}`,
            offset: 0,
            length: fileSize,
            requestHeaders: headers,
          },
        ];
        rec.attributes.assetDeliveryState = { state: "AWAITING_UPLOAD" };
      }
      for (const price of body.included ?? []) add(price);
      return reply(201, { data: rec });
    }
    if (method === "PATCH" && kind === "subscriptions") {
      for (const price of body.included) add(price);
      return reply(200, { data: recs.find((r) => r.id === id) });
    }
    if (method === "PATCH") {
      const rec = recs.find((r) => r.id === id) as Rec;
      Object.assign(rec.attributes, body.data.attributes, { assetDeliveryState: { state: "COMPLETE" } });
      return reply(200, { data: rec });
    }
    return reply(404, { errors: [{ detail: `nothing at ${method} ${url.pathname}` }] });
  }
  return { recs, writes, uploads, under, fetch };
}

test("each product the app sells, with words that fit the stores' fields", () => {
  expect(PRODUCTS.map((p) => `${p.id} ${p.usd}`)).toEqual(
    ["a", "b"].flatMap((v) => [
      ...[1, 10, 5, 25, 50, 100, 250].map((usd, n) => `tip.${v}.${n + 1} ${usd}`),
      ...[1, 10, 5, 25, 50, 100, 250].map((usd, n) => `yearly.${v}.${n + 1} ${usd}`),
      `backer.${v} ${v === "a" ? 25 : 100}`,
    ]),
  );
  for (const p of PRODUCTS) {
    expect(p.name.length).toBeLessThanOrEqual(30);
    expect(p.line.length).toBeLessThanOrEqual(45);
    expect(p.more.length).toBeLessThanOrEqual(200);
  }
  expect(LEVELS).toEqual([7, 6, 5, 4, 2, 3, 1].flatMap((n) => [`yearly.a.${n}`, `yearly.b.${n}`]));
});

test("App Store Connect: every product named, priced, in every country and with its screen, and nothing twice", async () => {
  const store = appStore();
  globalThis.fetch = store.fetch as typeof fetch;
  const call = appleApi(async () => "token");
  const { said, log } = lines();
  await apple(call, { shots: screenshots(folder()), log });

  const iaps = store.recs.filter((r) => r.type === "inAppPurchases");
  expect(iaps.map((r) => `${r.attributes.productId} ${r.attributes.inAppPurchaseType}`)).toEqual(
    PRODUCTS.filter((p) => p.kind !== "yearly").map(
      (p) => `${p.id} ${p.kind === "tip" ? "CONSUMABLE" : "NON_CONSUMABLE"}`,
    ),
  );
  const [group] = store.recs.filter((r) => r.type === "subscriptionGroups");
  expect(group.attributes.referenceName).toBe("Yearly tips");
  expect(store.under("subscriptionGroupLocalizations", "subscriptionGroup", group.id)[0].attributes.name).toBe(
    "Yearly tips",
  );
  const subs = store.under("subscriptions", "group", group.id);
  expect(
    subs.map((r) => `${r.attributes.productId} ${r.attributes.groupLevel} ${r.attributes.subscriptionPeriod}`),
  ).toEqual(LEVELS.map((id, i) => `${id} ${i + 1} ONE_YEAR`));

  for (const p of PRODUCTS) {
    const rec = store.recs.find((r) => r.attributes.productId === p.id) as Rec;
    const [names, where, shots, rel] =
      rec.type === "inAppPurchases"
        ? [
            "inAppPurchaseLocalizations",
            "inAppPurchaseAvailabilities",
            "inAppPurchaseAppStoreReviewScreenshots",
            "inAppPurchaseV2",
          ]
        : [
            "subscriptionLocalizations",
            "subscriptionAvailabilities",
            "subscriptionAppStoreReviewScreenshots",
            "subscription",
          ];
    expect(store.under(names, rel, rec.id).map((r) => r.attributes)).toEqual([
      { locale: "en-US", name: p.name, description: p.line },
    ]);
    const avail = store.under(where, rec.type === "inAppPurchases" ? "inAppPurchase" : "subscription", rec.id);
    expect(avail.map((r) => r.relationships.availableTerritories.data.map((t: Rec) => t.id))).toEqual([
      ["USA", "CAN", "JPN"],
    ]);
    const usd = p.usd.toFixed(2);
    if (rec.type === "inAppPurchases") {
      // A US price, which Apple matches everywhere else
      const [schedule] = store.under("inAppPurchasePriceSchedules", "inAppPurchase", rec.id);
      expect(schedule.relationships.baseTerritory.data.id).toBe("USA");
      const prices = store.under("inAppPurchasePrices", "inAppPurchaseV2", rec.id);
      expect(prices.map((r) => r.relationships.inAppPurchasePricePoint.data.id)).toEqual([
        `inAppPurchases:${rec.id}:USA:${usd}`,
      ]);
    } else {
      const prices = store.under("subscriptionPrices", "subscription", rec.id);
      const base = `subscriptions:${rec.id}:USA:${usd}`;
      expect(
        prices.map((r) => `${r.relationships.territory.data.id} ${r.relationships.subscriptionPricePoint.data.id}`),
      ).toEqual([`USA ${base}`, `CAN ${base}→CAN`, `JPN ${base}→JPN`]);
    }
    const [shot] = store.under(shots, rel, rec.id);
    expect(shot.attributes).toMatchObject({
      fileName: `${shotOf(p)}.png`,
      uploaded: true,
      sourceFileChecksum: md5(shotOf(p)),
    });
    expect(store.uploads.get(shot.id)).toBe(shotOf(p));
  }
  expect(said.at(-1)).toBe("READY_TO_SUBMIT: all of them");

  // Again, after it's all there: nothing new, and nothing missing when checked
  const writes = store.writes.length;
  await apple(call, { shots: screenshots(folder()), log });
  await apple(call, { check: true, log });
  expect(store.writes.length).toBe(writes);
  expect(said.slice(-31).every((line) => line.endsWith("there already"))).toBe(true);
});

test("App Store Connect: --check changes nothing, and without a screen the rest still goes in", async () => {
  const store = appStore();
  globalThis.fetch = store.fetch as typeof fetch;
  const call = appleApi(async () => "token");
  const checked = lines();
  await apple(call, { check: true, log: checked.log });
  expect(store.writes).toEqual([]);
  expect(checked.said.filter((line) => line.endsWith("missing")).length).toBe(PRODUCTS.length + 1); // and the group

  const first = lines();
  await apple(call, { log: first.log });
  expect(first.said[0]).toBe("tip.a.1      made, name, countries, price, no screenshot (tips-a.png)");
  expect(store.recs.some((r) => r.type.endsWith("ReviewScreenshots"))).toBe(false);
  const then = lines();
  await apple(call, { log: then.log, shots: screenshots(folder()) });
  expect(then.said.filter((line) => line.endsWith(" screenshot")).length).toBe(PRODUCTS.length);
});

test("App Store Connect: no app yet, or a store that says no, stops with what it said", async () => {
  const store = appStore();
  store.recs.length = 0;
  globalThis.fetch = store.fetch as typeof fetch;
  await expect(
    apple(
      appleApi(async () => "token"),
      { log: () => {} },
    ),
  ).rejects.toThrow("App Store Connect has no app com.tinfoilkit.app yet");
  globalThis.fetch = (async () => reply(403, { errors: [{ detail: "A key without access." }] })) as typeof fetch;
  await expect(
    apple(
      appleApi(async () => "token"),
      { log: () => {} },
    ),
  ).rejects.toThrow("GET /v1/apps?filter[bundleId]=com.tinfoilkit.app → 403: A key without access.");
});

// Google Play as the script sees it: products made as drafts, prices worked out for two countries
function playStore() {
  const products = new Map<string, any>();
  const writes: string[] = [];
  async function fetch(input: string, init: RequestInit = {}) {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer token");
    const path = url.pathname.replace("/androidpublisher/v3/applications/com.tinfoilkit.app/", "");
    if (path === "pricing:convertRegionPrices") {
      const usd = Number(body.price.units);
      const at = (currencyCode: string, units: number) => ({ currencyCode, units: String(units) });
      return reply(200, {
        regionVersion: { version: "2026/11" },
        convertedRegionPrices: {
          US: { regionCode: "US", price: at("USD", usd), taxAmount: at("USD", 0) },
          JP: { regionCode: "JP", price: at("JPY", usd * 150), taxAmount: at("JPY", usd * 14) },
        },
        convertedOtherRegionsPrice: { usdPrice: at("USD", usd), eurPrice: at("EUR", usd) },
      });
    }
    if (method !== "GET") writes.push(`${method} ${path}`);
    const [kind, id, more] = path.split("/");
    const key = id?.split(/[?:]/)[0];
    if (method === "GET")
      return products.has(key) ? reply(200, products.get(key)) : reply(404, { error: { message: "Not found" } });
    if (method === "PATCH" && kind === "onetimeproducts") {
      expect(url.searchParams.get("allowMissing")).toBe("true");
      expect(url.searchParams.get("regionsVersion.version")).toBe("2026/11");
      body.purchaseOptions = body.purchaseOptions.map((o: any) => ({ ...o, state: "DRAFT" }));
      products.set(key, body);
      return reply(200, body);
    }
    if (method === "POST" && kind === "subscriptions" && !id) {
      expect(url.searchParams.get("regionsVersion.version")).toBe("2026/11");
      body.basePlans = body.basePlans.map((b: any) => ({ ...b, state: "DRAFT" }));
      products.set(url.searchParams.get("productId") as string, body);
      return reply(200, body);
    }
    if (method === "POST" && more?.startsWith("purchaseOptions:batchUpdateStates")) {
      for (const { activatePurchaseOptionRequest: r } of body.requests)
        products.get(key).purchaseOptions.find((o: any) => o.purchaseOptionId === r.purchaseOptionId).state = "ACTIVE";
      return reply(200, {});
    }
    if (method === "POST" && path.endsWith(":activate")) {
      products.get(key).basePlans.find((b: any) => b.basePlanId === body.basePlanId).state = "ACTIVE";
      return reply(200, {});
    }
    return reply(404, { error: { message: `nothing at ${method} ${path}` } });
  }
  return { products, writes, fetch };
}

test("Google Play: every product with the price worked out for each country, switched on, and nothing twice", async () => {
  const store = playStore();
  globalThis.fetch = store.fetch as typeof fetch;
  const call = googleApi(async () => "token");
  const { said, log } = lines();
  await google(call, { check: true, log });
  expect(store.writes).toEqual([]);
  await google(call, { log });
  for (const p of PRODUCTS) {
    const got = store.products.get(p.id);
    expect(got.listings).toEqual([{ languageCode: "en-US", title: p.name, description: p.more }]);
    const usd = { currencyCode: "USD", units: String(p.usd) };
    const jpy = { currencyCode: "JPY", units: String(p.usd * 150) };
    if (p.kind === "yearly")
      expect(got.basePlans).toEqual([
        {
          basePlanId: "yearly",
          autoRenewingBasePlanType: { billingPeriodDuration: "P1Y" },
          regionalConfigs: [
            { regionCode: "US", price: usd, newSubscriberAvailability: true },
            { regionCode: "JP", price: jpy, newSubscriberAvailability: true },
          ],
          otherRegionsConfig: {
            usdPrice: usd,
            eurPrice: { currencyCode: "EUR", units: String(p.usd) },
            newSubscriberAvailability: true,
          },
          state: "ACTIVE",
        },
      ]);
    else
      expect(got.purchaseOptions).toEqual([
        {
          purchaseOptionId: "buy",
          buyOption: { legacyCompatible: true, multiQuantityEnabled: false },
          regionalPricingAndAvailabilityConfigs: [
            { regionCode: "US", price: usd, availability: "AVAILABLE" },
            { regionCode: "JP", price: jpy, availability: "AVAILABLE" },
          ],
          newRegionsConfig: {
            usdPrice: usd,
            eurPrice: { currencyCode: "EUR", units: String(p.usd) },
            availability: "AVAILABLE",
          },
          state: "ACTIVE",
        },
      ]);
  }
  expect(said.filter((line) => line.endsWith("made, active")).length).toBe(PRODUCTS.length);

  // One someone switched off stays off
  store.products.get("tip.a.1").purchaseOptions[0].state = "INACTIVE";
  const writes = store.writes.length;
  await google(call, { log });
  expect(store.writes.length).toBe(writes);
  expect(said.slice(-PRODUCTS.length).every((line) => line.endsWith("there already"))).toBe(true);
});

test("the tokens: Apple's signed with the team key, Google's with the service account's", () => {
  const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = ec.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const [head, body, signature] = appleToken("KEY123", "issuer-1", pem, 1_800_000_000_000).split(".");
  const part = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString());
  expect(part(head)).toEqual({ alg: "ES256", kid: "KEY123", typ: "JWT" });
  expect(part(body)).toEqual({ iss: "issuer-1", iat: 1_800_000_000, exp: 1_800_000_900, aud: "appstoreconnect-v1" });
  const signed = Buffer.from(`${head}.${body}`);
  const key = { key: ec.publicKey, dsaEncoding: "ieee-p1363" as const };
  expect(verify("sha256", signed, key, Buffer.from(signature, "base64url"))).toBe(true);

  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const account = {
    client_email: "setup@tinfoil.iam.gserviceaccount.com",
    private_key: rsa.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
  const [h, b, s] = googleAssertion(account, 1_800_000_000_000).split(".");
  expect(part(h)).toEqual({ alg: "RS256", typ: "JWT" });
  expect(part(b)).toEqual({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/androidpublisher",
    aud: "https://oauth2.googleapis.com/token",
    iat: 1_800_000_000,
    exp: 1_800_003_600,
  });
  expect(verify("sha256", Buffer.from(`${h}.${b}`), rsa.publicKey, Buffer.from(s, "base64url"))).toBe(true);
});
