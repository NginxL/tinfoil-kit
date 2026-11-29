import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";
import { Platform } from "react-native";

import type { ShareOptions, Sharing } from "../../modules/kit-files";
import { catalog } from "@/kit/catalog";
import { store } from "@/kit/store";

import { Share } from "./share";

const PIN = "f".repeat(43); // this phone's own key, as its QR code names it
const mockPhone = {
  started: [] as ShareOptions[],
  stops: 0,
  state: { on: true, port: 8000, addresses: ["192.168.1.31"], sent: 0, copying: 0, stopped: "", pin: PIN } as Sharing,
  codes: ["48217736", "11112222"],
  name: "Galaxy S23", // the name the person gave it, on Android
};
// what each QR code drawn holds
const mockQR: string[] = [];
jest.mock("qrcode-generator", () => {
  const make = jest.requireActual<typeof import("qrcode-generator")>("qrcode-generator");
  return (...args: Parameters<typeof make>) => {
    const qr = make(...args);
    const add = qr.addData.bind(qr);
    qr.addData = (data: string) => {
      mockQR.push(data);
      add(data);
    };
    return qr;
  };
});
jest.mock("expo-router", () => ({ Stack: { Screen: () => null } }));
jest.mock("expo-keep-awake", () => ({ activateKeepAwakeAsync: async () => {}, deactivateKeepAwake: async () => {} }));
jest.mock("../../modules/kit-files", () => ({
  startSharing: async (o: ShareOptions) => {
    mockPhone.started.push(o);
    return 8000;
  },
  stopSharing: () => void mockPhone.stops++,
  sharing: () => mockPhone.state,
  newCode: () => mockPhone.codes.shift(),
  phoneName: () => mockPhone.name,
}));
jest.mock("@/kit/downloads", () => ({ libraryPath: () => "/docs/library" }));
jest.mock("@/kit/maps", () => ({ mapsPath: () => "/docs/maps" }));
// every file the screen looks for is there, at 70 MB
jest.mock("expo-file-system", () => ({
  ...jest.requireActual<object>("expo-file-system"),
  File: class {
    exists = true;
    size = 7e7;
  },
}));

const book = catalog[0];

beforeEach(() => store.setPermission({ network: true })); // past the pop-up before iOS's local network question
afterEach(() => act(() => store.remove(book.id)));

test("while the screen is open, the phone shares its books and map with its code, and stops when it's left", async () => {
  await act(async () => {
    store.welcome([book.id]);
    store.update(book.id, { status: "ready", file: `${book.id}_2026-10.zim`, sha256: "ab".repeat(32) });
    store.mapReady("us/alabama", "us-alabama-20261127.pmtiles");
  });
  const { unmount } = await render(<Share />);
  expect(await screen.findByText("4821 7736")).toBeOnTheScreen();
  expect(store.get().shareCode).toBe("48217736");
  const o = mockPhone.started.at(-1)!;
  expect(o).toMatchObject({ name: "iPhone", code: "48217736", folders: { "maps/style": "/docs/maps/style" } });
  expect(o.files).toEqual({
    [`library/${book.id}_2026-10.zim`]: `/docs/library/${book.id}_2026-10.zim`,
    "maps/us-alabama-20261127.pmtiles": "/docs/maps/us-alabama-20261127.pmtiles",
  });
  expect(JSON.parse(o.listing)).toMatchObject({ name: "iPhone", phone: true, books: [{ id: book.id }] });
  expect(screen.getByText(book.title)).toBeOnTheScreen();
  expect(screen.getByText("Map of Alabama")).toBeOnTheScreen();
  // once it has looked at how it's going: that it's sharing, and where the other phone finds it
  expect(await screen.findByTestId("share-on", {}, { timeout: 3000 })).toBeOnTheScreen();
  expect(screen.getByText("Sharing as iPhone")).toBeOnTheScreen();
  expect(await screen.findByText(/type 192\.168\.1\.31, then type this code/, {}, { timeout: 3000 })).toBeOnTheScreen();
  // and its QR code, whose link, as a kit's, has the code and this phone's own key
  expect(screen.getByTestId("share-qr")).toBeOnTheScreen();
  expect(screen.getByText(/then Scan its QR code/)).toBeOnTheScreen();
  expect(mockQR.at(-1)).toBe(`http://192.168.1.31/?code=48217736&pin=${PIN}`);

  const stops = mockPhone.stops;
  await act(async () => unmount());
  expect(mockPhone.stops).toBe(stops + 1);
});

test("after 10 wrong codes it stops, and shares again with a new code", async () => {
  const user = userEvent.setup();
  mockPhone.state = { ...mockPhone.state, on: false, stopped: "tries" };
  await render(<Share />);
  await user.press(await screen.findByTestId("share-again", {}, { timeout: 3000 }));
  expect(store.get().shareCode).toBe("11112222");
  expect(await screen.findByText("1111 2222")).toBeOnTheScreen();
  expect(mockPhone.started.at(-1)?.code).toBe("11112222");
});

test("on Android, other phones see the name the person gave this one, not its model's code", async () => {
  const os = jest.replaceProperty(Platform, "OS", "android");
  mockPhone.state = { ...mockPhone.state, on: true, stopped: "" };
  try {
    const { unmount } = await render(<Share />);
    expect(await screen.findByText("Sharing as Galaxy S23", {}, { timeout: 3000 })).toBeOnTheScreen();
    expect(mockPhone.started.at(-1)?.name).toBe("Galaxy S23");
    await act(async () => unmount());
  } finally {
    os.restore();
  }
});
