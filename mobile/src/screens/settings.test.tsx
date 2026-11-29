import { expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";
import { router } from "expo-router";
import { Alert } from "react-native";

import { catalog } from "@/kit/catalog";
import { fake } from "@/kit/qa";
import { store } from "@/kit/store";

import { Settings } from "./settings";

let mockReachable: boolean | undefined = true;
jest.mock("expo-network", () => ({ useNetworkState: () => ({ isInternetReachable: mockReachable }) }));
// The menu's button at the top left, which iOS draws in its bar
jest.mock("expo-router", () => ({
  router: { push: jest.fn() },
  Stack: { Toolbar: Object.assign(() => null, { Button: () => null }) },
}));
const mockRemoved: string[] = [];
const mockEmptied: string[] = [];
const mockForgetPages = jest.fn(async () => {});
jest.mock("../../modules/kit-files", () => ({ forgetPages: () => mockForgetPages(), closeRoads: async () => {} }));
jest.mock("@/kit/downloads", () => ({
  libraryPath: () => "/docs/library",
  removeBook: (id: string) => {
    mockRemoved.push(id);
    jest.requireActual<typeof import("@/kit/store")>("@/kit/store").store.remove(id);
  },
}));
jest.mock("@/kit/maps", () => ({ mapsPath: () => "/docs/maps" }));
jest.mock("@/kit/roads", () => ({ roadsPath: () => "/docs/roads" }));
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

test("getting books: the download guide, and every download by topic", async () => {
  const user = userEvent.setup();
  await render(<Settings />);
  await user.press(screen.getByText("What to download"));
  expect(router.push).toHaveBeenCalledWith("/guide");
  await user.press(screen.getByText("All downloads"));
  expect(router.push).toHaveBeenCalledWith("/downloads");
});

test("This phone shows the room left again when the testing menu pretends the phone is full", async () => {
  await render(<Settings />);
  expect(screen.queryByText(/^200 MB free of/)).toBeNull();
  await act(async () => fake({ full: true }));
  expect(screen.getByText(/^200 MB free of/)).toBeOnTheScreen();
  await act(async () => fake({ full: false }));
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
