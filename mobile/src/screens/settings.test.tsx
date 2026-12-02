import { expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";
import { Alert } from "react-native";

import { router } from "expo-router";

import { catalog } from "@/kit/catalog";
import { size } from "@/kit/format";
import { ESSENTIALS } from "@/kit/guide";
import { fake } from "@/kit/qa";
import { store } from "@/kit/store";

import { Settings } from "./settings";

let mockReachable: boolean | undefined = true;
jest.mock("expo-network", () => ({
  NetworkStateType: { WIFI: "WIFI", ETHERNET: "ETHERNET" },
  useNetworkState: () => ({ isInternetReachable: mockReachable, type: "WIFI" }),
}));
// The menu's button at the top left, which iOS draws in its bar
jest.mock("expo-router", () => ({
  router: { push: jest.fn() },
  Stack: { Screen: () => null, Toolbar: Object.assign(() => null, { Button: () => null, View: () => null }) },
}));
const mockRemoved: string[] = [];
const mockEmptied: string[] = [];
const mockForgetPages = jest.fn(async () => {});
jest.mock("../../modules/kit-files", () => ({
  forgetPages: () => mockForgetPages(),
  closeRoads: async () => {},
  useMetered: () => false,
}));
jest.mock("@/kit/downloads", () => ({
  libraryPath: () => "/docs/library",
  removeBook: (id: string) => {
    mockRemoved.push(id);
    jest.requireActual<typeof import("@/kit/store")>("@/kit/store").store.remove(id);
  },
}));
jest.mock("@/kit/maps", () => ({ mapsPath: () => "/docs/maps" }));
jest.mock("@/kit/roads", () => ({ roadsPath: () => "/docs/roads", usePreparing: () => 0.42 }));
jest.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///caches/" }, totalDiskSpace: 128e9 },
  Directory: class {
    exists = true;
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    list() {
      return [{ delete: () => void mockEmptied.push(this.uri) }];
    }
  },
}));

test("with internet, getting ready comes first; with none, what works when it's down does", async () => {
  const order = () => screen.getAllByTestId(/^chapter-/).map((e) => e.props.testID as string);
  const { rerender } = await render(<Settings />);
  expect(order()).toEqual(["chapter-online", "chapter-offline"]);
  expect(screen.getByText("Needs the internet")).toBeOnTheScreen();
  expect(screen.getByText("Works without the internet")).toBeOnTheScreen();
  expect(screen.getByTestId("kit-at-home")).toBeOnTheScreen();
  expect(screen.getByText("Support Tinfoil Kit")).toBeOnTheScreen(); // tips and backing, first
  expect(screen.getByText("Supporters")).toBeOnTheScreen();

  mockReachable = false;
  await rerender(<Settings />);
  expect(order()).toEqual(["chapter-offline", "chapter-online"]);
  expect(screen.getByText("There's no internet right now. Books you pick download once it's back.")).toBeOnTheScreen();
  expect(screen.queryByText("Support Tinfoil Kit")).toBeNull(); // a tip needs the internet
  expect(screen.getByText("Supporters")).toBeOnTheScreen(); // the page is on the phone

  mockReachable = undefined; // not known yet: as with internet
  await rerender(<Settings />);
  expect(order()).toEqual(["chapter-online", "chapter-offline"]);
});

test("the card at the top: not ready, then getting ready, then ready, with the room left", async () => {
  await render(<Settings />);
  expect(screen.getByText("Not ready yet")).toBeOnTheScreen();
  expect(screen.getByText("Choose what to download")).toBeOnTheScreen();
  expect(screen.getByText("Nothing downloaded yet")).toBeOnTheScreen();

  await act(async () => store.welcome(ESSENTIALS));
  expect(screen.getByText("Getting your phone ready")).toBeOnTheScreen();
  expect(screen.getByTestId("download-band")).toBeOnTheScreen(); // and the band above it, while they download

  await act(async () => {
    for (const id of ESSENTIALS) store.update(id, { status: "ready", received: 5e8, total: 5e8 });
  });
  expect(screen.getByText("Ready for when the internet goes down")).toBeOnTheScreen();
  expect(screen.getByText(`${size(5e8 * ESSENTIALS.length)} of books and maps`)).toBeOnTheScreen();
  expect(screen.queryByTestId("download-band")).toBeNull();
  // Directions being prepared on the phone, all else in: the band says so, not a full bar that looks stuck
  await act(async () => {
    store.getRoads("us/rhode-island");
    store.updateRoads({ status: "preparing", received: 1e8, total: 1e8 });
  });
  expect(screen.getByRole("button", { name: "Preparing directions, 42%" })).toBeOnTheScreen();
  await act(async () => store.stopRoads());
  await userEvent.setup().press(screen.getByText("Add more"));
  expect(router.push).toHaveBeenLastCalledWith("/downloads");

  // The room left, read again when the testing menu pretends the phone is full
  expect(screen.queryByText("200 MB free")).toBeNull();
  await act(async () => fake({ full: true }));
  expect(screen.getByText("200 MB free")).toBeOnTheScreen();
  await act(async () => fake({ full: false }));
  await act(async () => store.startOver(false));
});

test("Wipe all data, once you say so, leaves the phone as a fresh install has it, books' stored pages too", async () => {
  const [one, two] = catalog;
  await act(async () => {
    store.welcome([one.id, two.id]);
    store.setCellular(true);
    store.mapReady("us/alabama", "us-alabama-20261127.pmtiles");
    store.roadsReady("us/alabama", "us-alabama-2026-11-28.bin", "2026-11-28");
  });
  const alert = jest.spyOn(Alert, "alert");
  await render(<Settings />);
  await userEvent.setup().press(screen.getByRole("button", { name: "Wipe all data" }));
  expect(store.get().items[one.id]).toBeDefined(); // not until it's confirmed
  const buttons = alert.mock.calls[0][2]!;
  expect(buttons.map((b) => b.text)).toEqual(["Cancel", "Wipe"]);
  await act(async () => buttons[1].onPress!());
  expect(mockRemoved.sort()).toEqual([one.id, two.id].sort());
  expect(mockEmptied).toEqual(
    expect.arrayContaining(["file:///docs/library", "file:///docs/maps", "file:///docs/roads", "file:///caches/"]),
  );
  expect(mockForgetPages).toHaveBeenCalled();
  expect(store.get()).toEqual({ welcomed: false, cellular: false, items: {} });
});
