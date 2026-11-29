import { afterEach, expect, jest, test } from "@jest/globals";
import { act, fireEvent, render, screen, userEvent } from "@testing-library/react-native";
import { Alert, Share } from "react-native";

import { catalog } from "@/kit/catalog";
import { fake, faked, tapper } from "@/kit/qa";
import { store } from "@/kit/store";

import { Testing } from "./testing";

const mockRemoved: string[] = [];
const mockEmptied: string[] = [];

jest.mock("expo-router", () => ({ Stack: { Screen: () => null } }));
jest.mock("@/kit/downloads", () => ({
  libraryPath: () => "/docs/library",
  removeBook: (id: string) => {
    mockRemoved.push(id);
    jest.requireActual<typeof import("@/kit/store")>("@/kit/store").store.remove(id);
  },
}));
jest.mock("@/kit/maps", () => ({ mapsPath: () => "/docs/maps" }));
jest.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///caches/" } },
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

const [one] = catalog;

afterEach(async () => {
  mockRemoved.length = mockEmptied.length = 0;
  fake({ ai: undefined, full: false, failing: false, locked: false });
  await act(async () => store.startOver(false));
  jest.restoreAllMocks();
});

test("seven taps in a row open the menu; a pause starts the count again", () => {
  let now = 0;
  jest.spyOn(Date, "now").mockImplementation(() => now);
  const open = jest.fn();
  const tap = tapper(open);
  const taps = (n: number, apart: number) => {
    for (let i = 0; i < n; i++) {
      now += apart;
      tap();
    }
  };
  taps(6, 300);
  taps(1, 4000); // too slow: this one counts as the first
  expect(open).not.toHaveBeenCalled();
  taps(6, 300);
  expect(open).toHaveBeenCalledTimes(1);
});

test("it says what the build is, and pretends what the menu says", async () => {
  await render(<Testing />);
  expect(screen.getByText(/^Tinfoil Kit/)).toBeOnTheScreen();
  expect(screen.getByText("The internet: Kiwix, Protomaps and kits")).toBeOnTheScreen();
  const user = userEvent.setup();
  await user.press(screen.getByText("Ready, but every answer fails"));
  expect(faked().ai).toBe("failing");
  await user.press(screen.getByText("No Apple Intelligence: can download")); // Gemma, on an iPhone without it
  expect(faked().ai).toBe("downloadable");
  await act(async () => fireEvent(screen.getByTestId("fake-full"), "valueChange", true));
  expect(faked().full).toBe(true);
  await act(async () => fireEvent(screen.getByTestId("fake-locked"), "valueChange", true));
  expect(faked().locked).toBe(true);
  await act(async () => fireEvent(screen.getByTestId("fake-differs"), "valueChange", true));
  expect(faked().differs).toBe(true);
  await user.press(screen.getByText("As it is"));
  expect(faked().ai).toBeUndefined();
  await user.press(screen.getByText("Ready, but it stops part way"));
  expect(faked().dictation).toBe("failing");
  await user.press(screen.getByText("As the phone has it"));
  expect(faked().dictation).toBeUndefined();
});

test("what the app keeps leaves out the codes and keys that let a phone in, as bug reports are public", async () => {
  await act(async () => {
    store.setHome({ name: "Kitchen Mac", address: "192.168.1.20:8000", code: "48217736", key: "tk_secretkey" });
    store.setShareCode("90517342");
  });
  const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
  await render(<Testing />);
  await userEvent.setup().press(screen.getByText("Send it"));
  const sent = (share.mock.calls[0][0] as { message: string }).message;
  expect(sent).toContain("Kitchen Mac");
  expect(sent).not.toMatch(/48217736|90517342|tk_secretkey/);
  expect(screen.queryByText(/48217736|90517342|tk_secretkey/)).toBeNull();
});

test("the first screen again keeps the books", async () => {
  await act(async () => store.welcome([one.id]));
  const alert = jest.spyOn(Alert, "alert");
  await render(<Testing />);
  await userEvent.setup().press(screen.getByTestId("first-screen"));
  await act(async () => alert.mock.calls[0][2]![1].onPress!());
  expect(store.get().welcomed).toBe(false);
  expect(store.get().items[one.id]).toBeDefined();
});
