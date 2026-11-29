import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, fireEvent, render, screen, userEvent } from "@testing-library/react-native";

import { PermissionPopUp } from "@/components/permission";
import { catalog } from "@/kit/catalog";
import { place } from "@/kit/places";
import { store } from "@/kit/store";

import { KitAtHome } from "./kit-at-home";

jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
const mockKits = [
  { name: "Kitchen Mac", host: "192.168.1.20", port: 8000, phone: false },
  { name: "Pixel 9", host: "192.168.1.31", port: 8000, phone: true },
];
jest.mock("expo-router", () => ({ Stack: { Screen: () => null } }));
// Kits that speak TLS: their own key and their listing, by address. The rest are from before TLS. A phone always
// speaks it, with its own key, and answers over it as the plain HTTP below does.
const mockTls = new Map<string, { pin: string; key: string }>();
const PHONE_PIN = "f".repeat(43);
const mockPhones = new Map([["192.168.1.31:8000", PHONE_PIN]]);
const mockCamera = { allowed: true };
jest.mock("../../modules/kit-files", () => ({
  findKits: async () => mockKits,
  // the camera's view: a test hands it what it "reads", as a scan event
  scannerView: () => jest.requireActual<typeof import("react-native")>("react-native").View,
  cameraAccess: async () => mockCamera.allowed,
  kitRequest: async (o: {
    url: string;
    pin?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  }) => {
    const phone = mockPhones.get(new URL(o.url).host);
    if (phone) {
      if (o.pin && o.pin !== phone) throw Object.assign(new Error("another key"), { code: "ERR_PIN" });
      const got = await fetch(o.url.replace(/^https:/, "http:"), {
        method: o.method,
        headers: o.headers,
        body: o.body,
      });
      return { status: got.status, body: await got.text(), pin: phone };
    }
    const kit = mockTls.get(new URL(o.url).host);
    if (!kit) throw Object.assign(new Error("not TLS"), { code: "ERR_TLS" });
    if (o.pin && o.pin !== kit.pin) throw Object.assign(new Error("another key"), { code: "ERR_PIN" });
    const body = o.url.endsWith("/_kit/join") ? { key: kit.key } : { name: "Garage Mac", books: [], map: null };
    return { status: 200, body: JSON.stringify(body), pin: kit.pin };
  },
}));

const book = catalog[0];
const zim = { path: `downloads/library/${book.id}_2026-10.zim`, bytes: 7e7, sha256: "cd".repeat(32) };
const listing = {
  name: "Kitchen Mac",
  books: [
    { id: book.id, title: book.title, group: book.group, why: book.why, files: [zim] },
    {
      id: "someones_own_book",
      title: "Someone's own",
      group: "",
      why: "",
      files: [{ path: "downloads/library/x.zim", bytes: 1 }],
    },
  ],
  map: {
    id: "map",
    title: "Map with directions",
    group: "Maps",
    why: "Streets and places in Alabama.",
    files: [{ path: "downloads/maps/tiles/basemap.pmtiles", bytes: 3e9, sha256: "ab".repeat(32) }],
    areas: [place("us/alabama")!.bbox],
    day: "20261120",
    assets: "downloads/maps/viewer/basemaps-assets/2026-11-01/basemaps-assets-1a2b3c",
  },
};
const asked: { url: string; auth?: string }[] = [];
// another phone shared like a kit: the same listing, from a phone
const phoneListing = { ...listing, name: "Pixel 9", phone: true };
const KEY = "tk_" + "k".repeat(43); // the kit's key for this phone
global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
  const auth = (init?.headers as Record<string, string>)?.Authorization;
  asked.push({ url, auth });
  const phone = url.startsWith("http://192.168.1.31:8000/");
  const older = url.startsWith("http://192.168.1.40:8000/"); // a kit from before keys
  const no = new Response(JSON.stringify({ error: "this needs the kit's access code" }), { status: 401 });
  if (url.endsWith("/_kit/join")) {
    if (phone) return new Response(JSON.stringify({ error: "only GET and HEAD" }), { status: 405 });
    if (older) return new Response("Not found", { status: auth === "Bearer 48217736" ? 404 : 401 });
    return JSON.parse(String(init?.body)).code === "48217736"
      ? new Response(JSON.stringify({ key: KEY }), { status: 200 })
      : no;
  }
  return auth === "Bearer 48217736" || (auth === `Bearer ${KEY}` && !phone && !older)
    ? new Response(JSON.stringify(phone ? phoneListing : listing), { status: 200 })
    : no;
}) as unknown as typeof fetch;

beforeEach(() => store.setPermission({ network: true })); // the pop-up before iOS's local network question, once
afterEach(() =>
  act(() => {
    store.stopMap();
    store.setHome(undefined);
  }),
);

test("an iPhone says why before it first looks on the Wi-Fi, where iOS asks", async () => {
  store.setPermission({ network: false });
  const user = userEvent.setup();
  await render(
    <>
      <KitAtHome />
      <PermissionPopUp />
    </>,
  );
  expect(await screen.findByText("Find kits on your Wi-Fi")).toBeOnTheScreen();
  expect(screen.getByText("Looking…")).toBeOnTheScreen();
  await user.press(screen.getByText("Continue"));
  expect(await screen.findByTestId("kit-Kitchen Mac")).toBeOnTheScreen();
});

test("a kit found on the Wi-Fi lets the phone in with its code, then its books copy with a tap", async () => {
  const user = userEvent.setup();
  await render(<KitAtHome />);
  await user.press(await screen.findByTestId("kit-Kitchen Mac"));
  await user.type(screen.getByTestId("kit-code"), "1111 2222");
  await user.press(screen.getByTestId("kit-connect"));
  expect(await screen.findByText(/That code didn't work/)).toBeOnTheScreen();
  expect(store.get().home).toBeUndefined();

  await user.clear(screen.getByTestId("kit-code"));
  await user.type(screen.getByTestId("kit-code"), "4821 7736");
  await user.press(screen.getByTestId("kit-connect"));
  expect(await screen.findByText("Its books")).toBeOnTheScreen();
  // the code crossed the Wi-Fi once, for a key of the phone's own, which it sends from then on
  expect(store.get().home).toEqual({ name: "Kitchen Mac", address: "192.168.1.20:8000", code: "48217736", key: KEY });
  expect(asked.at(-1)).toEqual({ url: "http://192.168.1.20:8000/data/files", auth: `Bearer ${KEY}` });
  expect(screen.queryByText("Someone's own")).toBeNull(); // a book this app can't open

  await user.press(screen.getByTestId(`copy-get-${book.id}`));
  expect(store.get().items[book.id]).toMatchObject({ status: "queued", total: 7e7, from: zim });

  // its map, of where the kit is, cut to fit this phone
  expect(screen.getByText("Map of Alabama")).toBeOnTheScreen();
  await user.press(screen.getByTestId("copy-map-get-us/alabama"));
  expect(store.get().mapDownload).toMatchObject({
    place: "us/alabama",
    status: "queued",
    from: { path: "downloads/maps/tiles/basemap.pmtiles", day: "20261120", assets: listing.map.assets },
  });
  expect(screen.getByText("Copying")).toBeOnTheScreen();
  await act(async () => store.mapReady("us/alabama", "us-alabama-20261120.pmtiles"));
  expect(screen.getByTestId("map-ready-us/alabama")).toBeOnTheScreen();
  // the phone's own map from an older world map: the kit's is newer
  await act(async () => store.mapReady("us/alabama", "us-alabama-20261001.pmtiles"));
  expect(screen.getByText("Newer than this phone's")).toBeOnTheScreen();
});

test("a kit typed in: its address, or the link from Share with family, which has the code", async () => {
  const user = userEvent.setup();
  await render(<KitAtHome />);
  await user.press(await screen.findByTestId("kit-type"));
  await user.type(screen.getByTestId("kit-address"), "http://192.168.1.31:8001/?code=48217736");
  await user.press(screen.getByTestId("kit-connect"));
  expect(await screen.findByText("Its books")).toBeOnTheScreen();
  expect(store.get().home).toEqual({ name: "Kitchen Mac", address: "192.168.1.31:8001", code: "48217736", key: KEY });
});

test("a kit let in before kits gave keys gets one; a kit from before keys keeps taking the code", async () => {
  await act(async () => store.setHome({ name: "Kitchen Mac", address: "192.168.1.20:8000", code: "48217736" }));
  await render(<KitAtHome />);
  expect(await screen.findByText("Its books")).toBeOnTheScreen();
  expect(store.get().home?.key).toBe(KEY);
  expect(asked.at(-1)).toEqual({ url: "http://192.168.1.20:8000/data/files", auth: `Bearer ${KEY}` });

  await act(async () => store.setHome({ name: "Old Mac", address: "192.168.1.40:8000", code: "48217736" }));
  expect(await screen.findByText("Its books")).toBeOnTheScreen();
  expect(store.get().home).toEqual({ name: "Old Mac", address: "192.168.1.40:8000", code: "48217736" });
  expect(asked.at(-1)).toEqual({ url: "http://192.168.1.40:8000/data/files", auth: "Bearer 48217736" });
});

test("a kit that speaks TLS: its own key is kept on the first visit, or comes from its QR code's link", async () => {
  const PIN = "p".repeat(43);
  mockTls.set("192.168.1.50:8000", { pin: PIN, key: KEY });
  const user = userEvent.setup();
  await render(<KitAtHome />);
  await user.press(await screen.findByTestId("kit-type"));
  await user.type(screen.getByTestId("kit-address"), "http://192.168.1.50:8000/?code=48217736");
  await user.press(screen.getByTestId("kit-connect"));
  expect(await screen.findByText("Its books")).toBeOnTheScreen();
  expect(store.get().home).toEqual({
    name: "Garage Mac",
    address: "192.168.1.50:8000",
    code: "48217736",
    key: KEY,
    pin: PIN,
  });

  // set up again, or something posing as it: it can't prove it's the kit, and connecting again is the way on
  mockTls.set("192.168.1.50:8000", { pin: "q".repeat(43), key: KEY });
  await act(async () => store.setHome({ ...store.get().home! }));
  expect(await screen.findByText(/can't prove it's the right one/)).toBeOnTheScreen();
  await user.press(screen.getByText("Connect again"));
  expect(store.get().home).toBeUndefined();

  // the QR code's link names the key: no other gets the code
  await user.press(await screen.findByTestId("kit-type"));
  await user.type(screen.getByTestId("kit-address"), `http://192.168.1.50:8000/?code=48217736&pin=${PIN}`);
  await user.press(screen.getByTestId("kit-connect"));
  expect(await screen.findByText(/can't prove it's the right one/)).toBeOnTheScreen();
  expect(store.get().home).toBeUndefined();

  // a kit let in before kits spoke TLS: its own key, from now on
  const home = { name: "Garage Mac", address: "192.168.1.50:8000", code: "48217736", key: KEY };
  await act(async () => store.setHome(home));
  expect(await screen.findByText("Its books")).toBeOnTheScreen();
  expect(store.get().home).toEqual({ ...home, pin: "q".repeat(43) });
  mockTls.clear();
});

test("a kit's QR code: its link has the code and the kit's own key, so the phone connects at once", async () => {
  const PIN = "p".repeat(43);
  mockTls.set("192.168.1.50:8000", { pin: PIN, key: KEY });
  const user = userEvent.setup();
  await render(<KitAtHome />);
  await user.press(await screen.findByTestId("kit-scan"));
  const camera = await screen.findByTestId("kit-scanner");
  // another QR code, a Wi-Fi network's: a word on which one to scan
  await act(async () => fireEvent(camera, "scan", { nativeEvent: { data: "WIFI:S:Home;T:WPA;P:secret;;" } }));
  expect(screen.getByText(/That's not a kit's or a phone's QR code/)).toBeOnTheScreen();
  expect(store.get().home).toBeUndefined();

  const link = `http://192.168.1.50:8000/?code=48217736&pin=${PIN}`;
  await act(async () => fireEvent(camera, "scan", { nativeEvent: { data: link } }));
  expect(await screen.findByText("Its books")).toBeOnTheScreen();
  expect(store.get().home).toEqual({
    name: "Garage Mac",
    address: "192.168.1.50:8000",
    code: "48217736",
    key: KEY,
    pin: PIN,
  });
  mockTls.clear();
});

test("the camera not allowed: Settings, or the address typed", async () => {
  mockCamera.allowed = false;
  const user = userEvent.setup();
  await render(<KitAtHome />);
  await user.press(await screen.findByTestId("kit-scan"));
  expect(await screen.findByText(/may not use the camera/)).toBeOnTheScreen();
  expect(screen.getByTestId("kit-settings")).toBeOnTheScreen();
  expect(screen.queryByTestId("kit-scanner")).toBeNull();
  await user.press(screen.getByTestId("kit-type"));
  expect(screen.queryByText(/may not use the camera/)).toBeNull();
  mockCamera.allowed = true;
});

test("a phone sharing on the Wi-Fi: its code is on its screen, and it has no page to open", async () => {
  const user = userEvent.setup();
  await render(<KitAtHome />);
  await user.press(await screen.findByTestId("kit-Pixel 9"));
  expect(screen.getByText(/on the other phone's screen/)).toBeOnTheScreen();
  await user.type(screen.getByTestId("kit-code"), "1111 2222");
  await user.press(screen.getByTestId("kit-connect"));
  expect(await screen.findByText(/It's on the other phone/)).toBeOnTheScreen();

  await user.clear(screen.getByTestId("kit-code"));
  await user.type(screen.getByTestId("kit-code"), "48217736");
  await user.press(screen.getByTestId("kit-connect"));
  expect(await screen.findByText("Its books")).toBeOnTheScreen();
  // its own key, kept from this first visit, as a kit's is
  expect(store.get().home).toEqual({
    name: "Pixel 9",
    address: "192.168.1.31:8000",
    code: "48217736",
    pin: PHONE_PIN,
    phone: true,
  });
  expect(screen.getByText("Map of Alabama")).toBeOnTheScreen();
  expect(screen.queryByTestId("kit-open")).toBeNull();
  expect(screen.getByText("Forget this phone")).toBeOnTheScreen();

  // Tinfoil Kit installed on it again, or something posing as it: the phone's own words for it
  await act(async () => store.setHome({ ...store.get().home!, pin: "g".repeat(43) }));
  expect(await screen.findByText(/^That phone can't prove it's the right one/)).toBeOnTheScreen();
});

test("a phone's QR code names its own key, as a kit's does", async () => {
  const user = userEvent.setup();
  await render(<KitAtHome />);
  await user.press(await screen.findByTestId("kit-scan"));
  const camera = await screen.findByTestId("kit-scanner");
  const link = `http://192.168.1.31:8000/?code=48217736&pin=${PHONE_PIN}`;
  await act(async () => fireEvent(camera, "scan", { nativeEvent: { data: link } }));
  expect(await screen.findByText("Its books")).toBeOnTheScreen();
  expect(store.get().home).toEqual({
    name: "Pixel 9",
    address: "192.168.1.31:8000",
    code: "48217736",
    pin: PHONE_PIN,
    phone: true,
  });
  // asked for a key as a kit would be, which a phone doesn't give
  expect(asked.filter((a) => a.url === "http://192.168.1.31:8000/_kit/join")).toHaveLength(1);
});
