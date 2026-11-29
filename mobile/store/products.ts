// Makes the tip jar's products in App Store Connect and Google Play through their APIs, so nobody types thirty of them in
// by hand: the seven tips once (tip.v.n) and yearly (yearly.v.n, in one subscription group), and the founding backer's
// spot (backer.v), for both halves of the price test, as src/kit/tips.ts sells them. It skips whatever is there already,
// so it can run again after a failure, and changes nothing it didn't make. The keys stay on the computer that runs it:
// the stores get only tokens signed with them.
// usage: node mobile/store/products.ts apple AuthKey_KEYID.p8 ISSUER_ID [--screenshots FOLDER] [--check]
//        node mobile/store/products.ts google service-account.json [--check]
// Apple's key is a team key with App Manager access, Google's a service account with Manage store presence on the app.
// FOLDER holds the store screenshots run's iPhone screens (tips-a.png, tips-yearly-a.png, backer-a.png and the b ones),
// which App Review asks to see with each product. --check only says what's there and what isn't.
import { createHash, sign } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";

const APP = "com.tinfoilkit.app";

export type Kind = "tip" | "yearly" | "backer";
export type Product = { id: string; kind: Kind; usd: number; name: string; line: string; more: string };

// Each amount's price in US dollars, in the order of their product IDs; the stores work out every other country's
const USD = [1, 10, 5, 25, 50, 100, 250];
const BACKER: Record<string, number> = { a: 25, b: 100 };

// What the stores show: Apple's name (30 characters at most) and description (45), and Google's description (200), which
// takes the same name as its title
const WORDS: Record<string, [string, string, string]> = {
  "tip.1": [
    "Tip the dev",
    "A thank-you to the person who makes it.",
    "A thank-you to the person who makes Tinfoil Kit.",
  ],
  "tip.2": ["Support continued development", "Helps keep Tinfoil Kit growing.", "Helps keep Tinfoil Kit growing."],
  tip: [
    "A tip for Tinfoil Kit",
    "A thank-you that keeps Tinfoil Kit free.",
    "A thank-you that keeps Tinfoil Kit free for everyone.",
  ],
  yearly: [
    "Yearly tip",
    "A tip each year that keeps Tinfoil Kit free.",
    "A tip each year that keeps Tinfoil Kit free for everyone, until you cancel it.",
  ],
  backer: [
    "Founding backer",
    "Your spot on the Supporters page, for good.",
    "Your name, an avatar made from your idea and a message on the Supporters page, added in a later version of the " +
      "app, for good.",
  ],
};

// For App Review, with each product
const REVIEW: Record<Kind, string> = {
  tip: "A tip, in Settings > Support Tinfoil Kit. It unlocks nothing; the whole app stays free.",
  yearly:
    "A yearly tip, in Settings > Support Tinfoil Kit, under Every year. It renews each year until cancelled and " +
    "unlocks nothing; the whole app stays free for everyone. It pays for the app's ongoing development: regular " +
    "updates with new books, maps and features. Another amount changes it, and the screen links to the App Store's " +
    "subscriptions, the terms of use and the privacy policy. Restore purchases is at the end of the screen.",
  backer:
    "A founding backer's spot on the Supporters page, in Settings > Support Tinfoil Kit: a name, an avatar and a " +
    "message, which we check and add in a later version. It unlocks nothing. Restore purchases is at the end of " +
    "the same screen.",
};

function product(kind: Kind, v: string, n?: number): Product {
  const [name, line, more] = WORDS[`${kind}.${n}`] ?? WORDS[kind];
  const usd = n ? USD[n - 1] : BACKER[v];
  return { id: n ? `${kind}.${v}.${n}` : `${kind}.${v}`, kind, usd, name, line, more: `${more} It unlocks nothing.` };
}

const AMOUNTS = [1, 2, 3, 4, 5, 6, 7];
export const PRODUCTS = ["a", "b"].flatMap((v) => [
  ...AMOUNTS.map((n) => product("tip", v, n)),
  ...AMOUNTS.map((n) => product("yearly", v, n)),
  product("backer", v),
]);

// Apple ranks a group's subscriptions by level, 1 the highest: the bigger tip first, and a before b, so a bigger yearly
// tip is an upgrade, which starts at once
export const LEVELS = PRODUCTS.filter((p) => p.kind === "yearly")
  .sort((x, y) => y.usd - x.usd || (x.id < y.id ? -1 : 1))
  .map((p) => p.id);
const GROUP = "Yearly tips";

// Only for the stores' own lists: the product ID and its price
const reference = (p: Product) => `${p.id}, $${p.usd}${p.kind === "yearly" ? " a year" : ""}`;

// The store screenshots run's name for a product's screen
const shotOf = (p: Product) =>
  `${p.kind === "tip" ? "tips" : p.kind === "yearly" ? "tips-yearly" : "backer"}-${p.id.split(".")[1]}`;

// The screens by name, from anywhere in the folder: an unzipped store-iPhone artifact
export function screenshots(folder: string): Map<string, string> {
  const files = (readdirSync(folder, { recursive: true }) as string[]).filter((f) => f.endsWith(".png")).sort();
  return new Map(files.map((f) => [basename(f, ".png"), join(folder, f)]));
}

const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

// App Store Connect's token: a JWT signed with the team key, good for 15 minutes
export function appleToken(keyId: string, issuer: string, pem: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const head = part({ alg: "ES256", kid: keyId, typ: "JWT" });
  const body = part({ iss: issuer, iat, exp: iat + 15 * 60, aud: "appstoreconnect-v1" });
  const signature = sign("sha256", Buffer.from(`${head}.${body}`), { key: pem, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${signature.toString("base64url")}`;
}

type Account = { client_email: string; private_key: string };
const OAUTH = "https://oauth2.googleapis.com/token";

// What a Google service account trades for an hour's access token: a JWT signed with its key
export function googleAssertion(account: Account, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const head = part({ alg: "RS256", typ: "JWT" });
  const scope = "https://www.googleapis.com/auth/androidpublisher";
  const body = part({ iss: account.client_email, scope, aud: OAUTH, iat, exp: iat + 3600 });
  return `${head}.${body}.${sign("sha256", Buffer.from(`${head}.${body}`), account.private_key).toString("base64url")}`;
}

async function googleToken(account: Account): Promise<string> {
  const assertion = googleAssertion(account);
  const grant = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion });
  const res = await fetch(OAUTH, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: grant.toString(),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Google turned the key down: ${json.error_description ?? json.error}`);
  return json.access_token;
}

export class Refused extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type Call = (method: string, path: string, body?: unknown) => Promise<any>;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

// A store's API: JSON both ways, a token with each call, and a minute's pause whenever it asks to slow down
function api(base: string, token: () => Promise<string>, why: (body: any) => string | undefined): Call {
  return async (method, path, body) => {
    for (let tries = 1; ; tries++) {
      const res = await fetch(path.startsWith("https://") ? path : base + path, {
        method,
        headers: { authorization: `Bearer ${await token()}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.status === 429 && tries < 5) {
        await wait(60_000);
        continue;
      }
      const text = await res.text();
      let json: any = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        json = {};
      }
      if (!res.ok) throw new Refused(res.status, `${method} ${path} → ${res.status}: ${why(json) || text}`);
      return json;
    }
  };
}

export const appleApi = (token: () => Promise<string>) =>
  api("https://api.appstoreconnect.apple.com", token, (j) => j.errors?.map((e: any) => e.detail ?? e.title).join(" "));
export const googleApi = (token: () => Promise<string>) =>
  api("https://androidpublisher.googleapis.com/androidpublisher/v3", token, (j) => j.error?.message);

// The resource, or nothing where the store has none
async function maybe(call: Call, path: string) {
  try {
    return await call("GET", path);
  } catch (e) {
    if (e instanceof Refused && e.status === 404) return undefined;
    throw e;
  }
}

// Every page of a list
async function all(call: Call, path: string) {
  const data: any[] = [];
  const included: any[] = [];
  for (let next: string | undefined = path; next;) {
    const page = await call("GET", next);
    data.push(...page.data);
    included.push(...(page.included ?? []));
    next = page.links?.next;
  }
  return { data, included };
}

const one = (type: string, id: string) => ({ data: { type, id } });

// The same steps for an in-app purchase and a subscription, under their own names
const IAP = {
  at: "/v2/inAppPurchases",
  type: "inAppPurchases",
  rel: "inAppPurchaseV2",
  names: "inAppPurchaseLocalizations",
  where: "inAppPurchaseAvailability",
  wheres: "inAppPurchaseAvailabilities",
  whereRel: "inAppPurchase",
  shots: "inAppPurchaseAppStoreReviewScreenshots",
};
const SUB: typeof IAP = {
  at: "/v1/subscriptions",
  type: "subscriptions",
  rel: "subscription",
  names: "subscriptionLocalizations",
  where: "subscriptionAvailability",
  wheres: "subscriptionAvailabilities",
  whereRel: "subscription",
  shots: "subscriptionAppStoreReviewScreenshots",
};

export type Options = { shots?: Map<string, string>; check?: boolean; log?: (line: string) => void };

export async function apple(call: Call, { shots, check = false, log = console.log }: Options = {}) {
  const apps = (await all(call, `/v1/apps?filter[bundleId]=${APP}`)).data;
  const app = apps.find((a) => a.attributes.bundleId === APP);
  if (!app) throw new Error(`App Store Connect has no app ${APP} yet: make it under Apps, then +.`);
  const territories: string[] = (await all(call, "/v1/territories?limit=200")).data.map((t) => t.id);
  const listed = async () =>
    new Map(
      (await all(call, `/v1/apps/${app.id}/inAppPurchasesV2?limit=200`)).data.map((r) => [r.attributes.productId, r]),
    );
  const said = (p: Product | string, did: string[]) =>
    log(`${(typeof p === "string" ? p : p.id).padEnd(12)} ${did.join(", ") || "there already"}`);

  // Does a step that's missing, or with --check only names it
  async function step(did: string[], what: string, missing: boolean, act: () => Promise<unknown>) {
    if (!missing) return;
    if (!check) await act();
    did.push(check ? `no ${what}` : what);
  }

  async function pointFor(path: string, usd: number): Promise<string> {
    const points = (await all(call, `${path}?filter[territory]=USA&limit=200`)).data;
    const point = points.find((pp) => Number(pp.attributes.customerPrice) === usd);
    if (!point) throw new Error(`The App Store has no $${usd} price.`);
    return point.id;
  }

  async function upload(s: typeof IAP, id: string, file: string, old?: string) {
    if (old) await call("DELETE", `/v1/${s.shots}/${old}`);
    const bytes = readFileSync(file);
    const attributes = { fileName: basename(file), fileSize: bytes.length };
    const made = (
      await call("POST", `/v1/${s.shots}`, {
        data: { type: s.shots, attributes, relationships: { [s.rel]: one(s.type, id) } },
      })
    ).data;
    for (const op of made.attributes.uploadOperations) {
      const headers = Object.fromEntries(op.requestHeaders.map((h: any) => [h.name, h.value]));
      const chunk = new Uint8Array(bytes.subarray(op.offset, op.offset + op.length));
      const res = await fetch(op.url, { method: op.method, headers, body: chunk });
      if (!res.ok) throw new Error(`Apple didn't take ${basename(file)}: ${res.status}`);
    }
    const checksum = createHash("md5").update(bytes).digest("hex");
    await call("PATCH", `/v1/${s.shots}/${made.id}`, {
      data: { type: s.shots, id: made.id, attributes: { uploaded: true, sourceFileChecksum: checksum } },
    });
  }

  // The name and every country, which every product needs
  async function details(s: typeof IAP, id: string, p: Product, did: string[]) {
    const names = (await all(call, `${s.at}/${id}/${s.names}`)).data;
    await step(did, "name", !names.some((l) => l.attributes.locale === "en-US"), () =>
      call("POST", `/v1/${s.names}`, {
        data: {
          type: s.names,
          attributes: { locale: "en-US", name: p.name, description: p.line },
          relationships: { [s.rel]: one(s.type, id) },
        },
      }),
    );
    const where = await maybe(call, `${s.at}/${id}/${s.where}`);
    await step(did, "countries", !where?.data, () =>
      call("POST", `/v1/${s.wheres}`, {
        data: {
          type: s.wheres,
          attributes: { availableInNewTerritories: true },
          relationships: {
            [s.whereRel]: one(s.type, id),
            availableTerritories: { data: territories.map((t) => ({ type: "territories", id: t })) },
          },
        },
      }),
    );
  }

  async function screenshot(s: typeof IAP, id: string, p: Product, did: string[]) {
    const shot = (await maybe(call, `${s.at}/${id}/appStoreReviewScreenshot`))?.data;
    const state = shot?.attributes?.assetDeliveryState?.state;
    const missing = !shot || state === "FAILED" || state === "AWAITING_UPLOAD";
    const file = shots?.get(shotOf(p));
    if (missing && !file) did.push(`no screenshot (${shotOf(p)}.png)`);
    else await step(did, "screenshot", missing, () => upload(s, id, file as string, shot?.id));
  }

  // In-app purchases: the tips given once, and the backer's spot, which the store keeps
  const iaps = await listed();
  for (const p of PRODUCTS.filter((p) => p.kind !== "yearly")) {
    let made = iaps.get(p.id);
    const did: string[] = [];
    if (!made && check) {
      said(p, ["missing"]);
      continue;
    }
    if (!made) {
      const type = p.kind === "backer" ? "NON_CONSUMABLE" : "CONSUMABLE";
      const attributes = { name: reference(p), productId: p.id, inAppPurchaseType: type, reviewNote: REVIEW[p.kind] };
      made = (
        await call("POST", "/v2/inAppPurchases", {
          data: { type: "inAppPurchases", attributes, relationships: { app: one("apps", app.id) } },
        })
      ).data;
      did.push("made");
    }
    const id = made.id;
    await details(IAP, id, p, did);
    // A price in the US, which Apple matches in every other country
    const schedule = await maybe(call, `/v2/inAppPurchases/${id}/iapPriceSchedule?include=manualPrices`);
    await step(did, "price", !schedule?.included?.some((r: any) => r.type === "inAppPurchasePrices"), async () => {
      const point = await pointFor(`/v2/inAppPurchases/${id}/pricePoints`, p.usd);
      const price = "${price}"; // Apple's way to name a price made in the same request
      await call("POST", "/v1/inAppPurchasePriceSchedules", {
        data: {
          type: "inAppPurchasePriceSchedules",
          relationships: {
            inAppPurchase: one("inAppPurchases", id),
            baseTerritory: one("territories", "USA"),
            manualPrices: { data: [{ type: "inAppPurchasePrices", id: price }] },
          },
        },
        included: [
          {
            type: "inAppPurchasePrices",
            id: price,
            attributes: { startDate: null },
            relationships: {
              inAppPurchaseV2: one("inAppPurchases", id),
              inAppPurchasePricePoint: one("inAppPurchasePricePoints", point),
            },
          },
        ],
      });
    });
    await screenshot(IAP, id, p, did);
    said(p, did);
  }

  // The yearly tips: subscriptions in one group, each country's price matched to the US one
  const groups = (await all(call, `/v1/apps/${app.id}/subscriptionGroups?limit=200`)).data;
  let group = groups.find((g) => g.attributes.referenceName === GROUP);
  const groupDid: string[] = [];
  if (!group && !check) {
    group = (
      await call("POST", "/v1/subscriptionGroups", {
        data: {
          type: "subscriptionGroups",
          attributes: { referenceName: GROUP },
          relationships: { app: one("apps", app.id) },
        },
      })
    ).data;
    groupDid.push("made");
  }
  const subs = new Map<string, any>();
  if (group) {
    const names = (await all(call, `/v1/subscriptionGroups/${group.id}/subscriptionGroupLocalizations`)).data;
    await step(groupDid, "name", !names.some((l) => l.attributes.locale === "en-US"), () =>
      call("POST", "/v1/subscriptionGroupLocalizations", {
        data: {
          type: "subscriptionGroupLocalizations",
          attributes: { locale: "en-US", name: GROUP },
          relationships: { subscriptionGroup: one("subscriptionGroups", group.id) },
        },
      }),
    );
    for (const s of (await all(call, `/v1/subscriptionGroups/${group.id}/subscriptions?limit=200`)).data)
      subs.set(s.attributes.productId, s);
  }
  said(GROUP, group ? groupDid : ["missing"]);
  for (const [i, id] of LEVELS.entries()) {
    const p = PRODUCTS.find((q) => q.id === id) as Product;
    let made = subs.get(p.id);
    const did: string[] = [];
    if (!made && check) {
      said(p, ["missing"]);
      continue;
    }
    if (!made) {
      const attributes = {
        name: reference(p),
        productId: p.id,
        subscriptionPeriod: "ONE_YEAR",
        groupLevel: i + 1,
        reviewNote: REVIEW.yearly,
      };
      made = (
        await call("POST", "/v1/subscriptions", {
          data: { type: "subscriptions", attributes, relationships: { group: one("subscriptionGroups", group.id) } },
        })
      ).data;
      did.push(`made at level ${i + 1}`);
    }
    const sub = made.id;
    await details(SUB, sub, p, did);
    const priced = (await all(call, `/v1/subscriptions/${sub}/prices?include=territory&limit=200`)).data;
    const has = new Set(priced.map((r) => r.relationships?.territory?.data?.id));
    const unpriced = territories.filter((t) => !has.has(t));
    const what = unpriced.length === territories.length ? "prices" : `prices in ${unpriced.length} more countries`;
    await step(did, what, unpriced.length > 0, async () => {
      const usa = await pointFor(`/v1/subscriptions/${sub}/pricePoints`, p.usd);
      const equalized = `/v1/subscriptionPricePoints/${encodeURIComponent(usa)}/equalizations?include=territory&limit=200`;
      const equal = (await all(call, equalized)).data;
      const point = new Map<string, string>([
        ["USA", usa],
        ...equal.map((pp): [string, string] => [pp.relationships.territory.data.id, pp.id]),
      ]);
      const none = unpriced.filter((t) => !point.has(t));
      if (none.length) log(`  the App Store has no price like it in ${none.join(", ")}`);
      const prices = unpriced
        .filter((t) => point.has(t))
        .map((t, n) => ({
          type: "subscriptionPrices",
          id: `\${price${n}}`,
          attributes: { startDate: null },
          relationships: {
            subscription: one("subscriptions", sub),
            territory: one("territories", t),
            subscriptionPricePoint: one("subscriptionPricePoints", point.get(t) as string),
          },
        }));
      try {
        await call("PATCH", `/v1/subscriptions/${sub}`, {
          data: {
            type: "subscriptions",
            id: sub,
            relationships: { prices: { data: prices.map(({ type, id }) => ({ type, id })) } },
          },
          included: prices,
        });
      } catch (e) {
        log(`  all the prices at once didn't take (${(e as Error).message}), so one country at a time`);
        for (const { type, attributes, relationships } of prices)
          await call("POST", "/v1/subscriptionPrices", { data: { type, attributes, relationships } });
      }
    });
    await screenshot(SUB, sub, p, did);
    said(p, did);
  }
  if (check) return;

  // Where each product stands for review: READY_TO_SUBMIT once it has everything
  const now = [
    ...(await listed()).values(),
    ...(await all(call, `/v1/subscriptionGroups/${group.id}/subscriptions?limit=200`)).data,
  ];
  const states = new Map<string, string[]>();
  for (const r of now.filter((r) => PRODUCTS.some((p) => p.id === r.attributes.productId)))
    states.set(r.attributes.state, [...(states.get(r.attributes.state) ?? []), r.attributes.productId]);
  for (const [state, ids] of states)
    log(`${state}: ${ids.length === PRODUCTS.length ? "all of them" : ids.join(", ")}`);
}

export async function google(call: Call, { check = false, log = console.log }: Options = {}) {
  const app = `/applications/${APP}`;
  for (const p of PRODUCTS) {
    const yearly = p.kind === "yearly";
    let made = await maybe(call, `${app}/${yearly ? "subscriptions" : "oneTimeProducts"}/${p.id}`);
    const did: string[] = [];
    if (!made && check) did.push("missing");
    if (!made && !check) {
      // Prices for every country, from the US one, as Play Console works them out
      const {
        convertedRegionPrices,
        convertedOtherRegionsPrice: other,
        regionVersion,
      } = await call("POST", `${app}/pricing:convertRegionPrices`, {
        price: { currencyCode: "USD", units: String(p.usd) },
      });
      const regions = Object.values(convertedRegionPrices) as { regionCode: string; price: object }[];
      const version = `regionsVersion.version=${encodeURIComponent(regionVersion.version)}`;
      const listings = [{ languageCode: "en-US", title: p.name, description: p.more }];
      made = yearly
        ? await call("POST", `${app}/subscriptions?productId=${p.id}&${version}`, {
            packageName: APP,
            productId: p.id,
            listings,
            basePlans: [
              {
                basePlanId: "yearly",
                autoRenewingBasePlanType: { billingPeriodDuration: "P1Y" },
                regionalConfigs: regions.map(({ regionCode, price }) => ({
                  regionCode,
                  price,
                  newSubscriberAvailability: true,
                })),
                otherRegionsConfig: { ...other, newSubscriberAvailability: true },
              },
            ],
          })
        : await call(
            "PATCH",
            `${app}/onetimeproducts/${p.id}?allowMissing=true&updateMask=listings,purchaseOptions&${version}`,
            {
              packageName: APP,
              productId: p.id,
              listings,
              purchaseOptions: [
                {
                  purchaseOptionId: "buy",
                  buyOption: { legacyCompatible: true, multiQuantityEnabled: false },
                  regionalPricingAndAvailabilityConfigs: regions.map(({ regionCode, price }) => ({
                    regionCode,
                    price,
                    availability: "AVAILABLE",
                  })),
                  newRegionsConfig: { ...other, availability: "AVAILABLE" },
                },
              ],
            },
          );
      did.push("made");
    }
    // Play makes them as drafts: switch on any that were never on, and leave alone any someone switched off
    const options: any[] = (yearly ? made?.basePlans : made?.purchaseOptions) ?? [];
    const drafts = options.filter((o) => [undefined, "STATE_UNSPECIFIED", "DRAFT"].includes(o.state));
    if (drafts.length && check) did.push("not active");
    if (drafts.length && !check) {
      if (yearly)
        for (const { basePlanId } of drafts)
          await call("POST", `${app}/subscriptions/${p.id}/basePlans/${basePlanId}:activate`, {
            packageName: APP,
            productId: p.id,
            basePlanId,
          });
      else
        await call("POST", `${app}/oneTimeProducts/${p.id}/purchaseOptions:batchUpdateStates`, {
          requests: drafts.map((o: any) => ({
            activatePurchaseOptionRequest: { packageName: APP, productId: p.id, purchaseOptionId: o.purchaseOptionId },
          })),
        });
      did.push("active");
    }
    log(`${p.id.padEnd(12)} ${did.join(", ") || "there already"}`);
  }
}

// What to do when a store turns the script down
const HINTS: [RegExp, string][] = [
  [/package not found|no application/i, "Make the app in Play Console first."],
  [
    /billing/i,
    "Upload a build to a test track first: Play offers products only to an app whose build has Play Billing.",
  ],
  [/agreement/i, "Accept the Paid Apps agreement under Business in App Store Connect first."],
  [
    /→ 40[13]/,
    "Check the key: App Manager access in App Store Connect, or Manage store presence on the app in Play Console.",
  ],
];

// A token for an hour, made again after 50 minutes
function every50Minutes(get: () => Promise<string>) {
  let token: Promise<string> | undefined;
  let at = 0;
  return () => {
    if (!token || Date.now() - at > 50 * 60_000) {
      token = get();
      at = Date.now();
    }
    return token;
  };
}

if (process.argv[1]?.endsWith("products.ts")) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { check: { type: "boolean" }, screenshots: { type: "string" } },
  });
  const [store, key, issuer] = positionals;
  const options = { check: values.check, shots: values.screenshots ? screenshots(values.screenshots) : undefined };
  const keyId = basename(key ?? "").match(/^AuthKey_([A-Z0-9]+)\.p8$/)?.[1];
  let run: Promise<void>;
  if (store === "apple" && keyId && issuer) {
    const pem = readFileSync(key, "utf8");
    run = apple(
      appleApi(async () => appleToken(keyId, issuer, pem)),
      options,
    );
  } else if (store === "google" && key) {
    const account = JSON.parse(readFileSync(key, "utf8"));
    run = google(googleApi(every50Minutes(() => googleToken(account))), options);
  } else
    run = Promise.reject(
      new Error(
        "usage: node mobile/store/products.ts apple AuthKey_KEYID.p8 ISSUER_ID [--screenshots FOLDER] [--check]\n" +
          "       node mobile/store/products.ts google service-account.json [--check]\n" +
          "Keep Apple's key file named as it came, AuthKey_ and the key's ID.",
      ),
    );
  run.catch((e: Error) => {
    console.error(e.message);
    for (const [when, hint] of HINTS) if (when.test(e.message)) console.error(hint);
    process.exit(1);
  });
}
