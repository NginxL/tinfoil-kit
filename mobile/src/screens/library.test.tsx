import { expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";
import { router } from "expo-router";
import type { ReactNode } from "react";
import { Alert, type AlertButton } from "react-native";

import { starter } from "@/kit/catalog";
import { fake } from "@/kit/qa";
import { keepPace } from "@/kit/status";
import { store } from "@/kit/store";

import { Library } from "./library";

const mockRemove = jest.fn<(id: string) => void>();
const mockShare = jest.fn<(url: string, o: object) => Promise<void>>(async () => {});
jest.mock("expo-router", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  const { Pressable } = jest.requireActual<typeof import("react-native")>("react-native");
  // The header's button, drawn where the test can press it: iOS's bar button, or Android's
  const Toolbar = ({ children }: { children: ReactNode }) => children;
  Toolbar.Button = (props: { accessibilityLabel: string; onPress(): void }) =>
    createElement(Pressable, { accessibilityRole: "button", ...props });
  return {
    router: { push: jest.fn(), navigate: jest.fn() },
    Stack: {
      Screen: ({ options }: { options: { headerRight?: () => ReactNode } }) => options.headerRight?.() ?? null,
      Toolbar,
    },
  };
});
jest.mock("expo-sharing", () => ({ shareAsync: (url: string, o: object) => mockShare(url, o) }));
jest.mock("@/kit/downloads", () => ({ libraryPath: () => "/library", removeBook: (id: string) => mockRemove(id) }));
let mockReachable: boolean | undefined;
jest.mock("expo-network", () => ({
  NetworkStateType: { WIFI: "WIFI", ETHERNET: "ETHERNET" },
  useNetworkState: () => ({ type: "WIFI", isInternetReachable: mockReachable }),
}));
let mockMetered = false;
jest.mock("../../modules/kit-files", () => ({ useMetered: () => mockMetered }));

test("touch and hold a book to send it to another phone or take it off this one, or to stop its download", async () => {
  const [a, b] = starter;
  await act(async () => {
    store.queue(a.id);
    store.update(a.id, { status: "ready", file: "a.zim", received: 5e8, total: 5e8 });
    store.queue(b.id);
    store.update(b.id, { status: "downloading", received: 1e8, total: 4e8 });
  });
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const press = (text: string) => {
    const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
    buttons.find((x) => x.text === text)!.onPress?.(); // Cancel has none
  };
  const user = userEvent.setup();
  await render(<Library />);
  expect(screen.getByText("Touch and hold a book to send it to another phone or remove it.")).toBeOnTheScreen();

  await user.longPress(screen.getByTestId(`ready-${a.id}`));
  expect(alert.mock.calls.at(-1)!.slice(0, 2)).toEqual([a.title, "500 MB on this phone."]);
  press("Send with AirDrop"); // the share sheet, where AirDrop is
  expect(mockShare).toHaveBeenLastCalledWith("file:///library/a.zim", { dialogTitle: `Send ${a.title}` });
  press("Remove from this phone");
  expect(alert.mock.calls.at(-1)!.slice(0, 2)).toEqual([
    `Remove ${a.title}?`,
    "It comes off this phone, freeing 500 MB. You can get it again in Settings.",
  ]);
  press("Cancel");
  expect(mockRemove).not.toHaveBeenCalled();
  press("Remove");
  expect(mockRemove).toHaveBeenLastCalledWith(a.id);

  await user.longPress(screen.getByTestId(`getting-${b.id}`));
  expect(alert.mock.calls.at(-1)![0]).toBe(`Stop downloading ${b.title}?`);
  press("Stop");
  expect(mockRemove).toHaveBeenLastCalledWith(b.id);

  // a copy that isn't the same as the original goes to no other phone, and downloads again in its place
  await act(async () => store.update(a.id, { copy: "differs" }));
  expect(screen.getByText("Not the same as the original. Touch and hold to download it again.")).toBeOnTheScreen();
  await user.longPress(screen.getByTestId(`ready-${a.id}`));
  expect(alert.mock.calls.at(-1)![1]).toMatch(/^This copy isn't the same as the original/);
  expect((alert.mock.calls.at(-1)![2] as AlertButton[]).map((x) => x.text)).toEqual([
    "Download it again",
    "Remove from this phone",
    "Cancel",
  ]);
  press("Download it again");
  expect(mockRemove).toHaveBeenLastCalledWith(a.id);
});

test("on a phone's hotspot, which expo-network calls Wi-Fi, a book says it waits for Wi-Fi, as its download does", async () => {
  const [, b] = starter;
  await act(async () => {
    store.queue(b.id);
    store.update(b.id, { status: "downloading", received: 1e8, total: 4e8 });
  });
  mockMetered = false;
  const { rerender } = await render(<Library />);
  expect(screen.getByText("100 MB of 400 MB")).toBeOnTheScreen();
  mockMetered = true;
  await rerender(<Library />);
  expect(screen.getByText("Waiting for Wi-Fi · 100 MB of 400 MB")).toBeOnTheScreen();
});

test("each book is a page; one downloading says how long is left once it can tell; Search opens Ask to type in", async () => {
  const [, b] = starter;
  let now = 1e6;
  jest.spyOn(Date, "now").mockImplementation(() => now);
  const stop = store.subscribe(() => keepPace(store.get()));
  await act(async () => {
    store.queue(b.id);
    store.update(b.id, { status: "downloading", received: 1e8, total: 4e8 });
  });
  mockMetered = false;
  await render(<Library />);
  expect(screen.getByText("Downloading")).toBeOnTheScreen();
  expect(screen.getByText("100 MB of 400 MB")).toBeOnTheScreen();
  expect(screen.getByRole("progressbar")).toBeOnTheScreen();
  for (let s = 1; s <= 5; s++) {
    now += 1000;
    await act(async () => store.update(b.id, { received: 1e8 + s * 1e7 })); // 10 MB a second
  }
  expect(screen.getByText("150 MB of 400 MB · about 1 min left")).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole("button", { name: "Search your books" }));
  expect(router.navigate).toHaveBeenCalledWith({ pathname: "/", params: { type: "1" } });
  stop();
});

test("with no books, the try-it card offers a small kit to start with; Not now puts it away for a card to Settings", async () => {
  await act(async () => store.startOver(false));
  const user = userEvent.setup();
  await render(<Library />);
  expect(screen.getByText("Start with the try-it kit")).toBeOnTheScreen();
  expect(screen.queryByText("Nothing yet")).toBeNull();
  await user.press(screen.getByRole("button", { name: "Get the try-it kit" }));
  expect(Object.keys(store.get().items).sort()).toEqual(starter.map((b) => b.id).sort());
  expect(screen.queryByTestId("try-it")).toBeNull();

  await act(async () => store.startOver(false));
  expect(screen.getByTestId("try-it")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Not now" }));
  expect(store.get().items).toEqual({});
  expect(screen.queryByTestId("try-it")).toBeNull();
  expect(screen.getByText("Nothing yet")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Choose books" }));
  expect(router.navigate).toHaveBeenCalledWith("/settings");
  await act(async () => store.startOver(false));
});

test("with no internet, an ink band says everything here still works, and downloads are paused till it's back", async () => {
  const [, b] = starter;
  await act(async () => {
    store.queue(b.id);
    store.update(b.id, { status: "downloading", received: 1.5e8, total: 4e8 });
  });
  const { unmount } = await render(<Library />);
  expect(screen.queryByTestId("no-internet")).toBeNull();
  expect(screen.getByText("Downloading")).toBeOnTheScreen();
  await act(async () => fake({ offline: true })); // as the testing menu pretends
  expect(screen.getByText("No internet")).toBeOnTheScreen();
  expect(screen.getByText("Everything on this phone still works.")).toBeOnTheScreen();
  expect(screen.getByText("Paused")).toBeOnTheScreen();
  expect(screen.getByText("150 MB of 400 MB · goes on when the internet's back")).toBeOnTheScreen();
  await act(async () => fake({ offline: false }));
  expect(screen.queryByTestId("no-internet")).toBeNull();
  await unmount();

  mockReachable = false; // as the phone says
  await render(<Library />);
  expect(screen.getByTestId("no-internet")).toBeOnTheScreen();
  expect(screen.getByText("Paused")).toBeOnTheScreen();
  mockReachable = undefined;
  await act(async () => store.startOver(false));
});

test("when the website's switch says so, a tip card ends the Library once a book is ready, until a tip or Not now", async () => {
  const [a] = starter;
  const user = userEvent.setup();
  await act(async () => fake({ tipCard: true })); // as phone.json's library: true
  const { unmount } = await render(<Library />);
  expect(screen.queryByTestId("tip-card")).toBeNull(); // nothing has helped yet
  await act(async () => {
    store.queue(a.id);
    store.update(a.id, { status: "ready", file: "a.zim", received: 5e8, total: 5e8 });
  });
  expect(screen.getByText("Tinfoil Kit is free")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Leave a tip" }));
  expect(router.push).toHaveBeenCalledWith({ pathname: "/support", params: { from: "library" } });

  await act(async () => fake({ offline: true }));
  expect(screen.queryByTestId("tip-card")).toBeNull(); // a tip needs the internet
  await act(async () => fake({ offline: false }));
  await user.press(screen.getByRole("button", { name: "Not now" }));
  expect(screen.queryByTestId("tip-card")).toBeNull();
  expect(store.get().noTipCard).toBe(true);
  await unmount();

  await act(async () => fake({ tipCard: undefined }));
  await act(async () => store.startOver(false));
  await render(<Library />);
  await act(async () => {
    store.queue(a.id);
    store.update(a.id, { status: "ready", file: "a.zim", received: 5e8, total: 5e8 });
  });
  expect(screen.queryByTestId("tip-card")).toBeNull(); // the switch as built: Settings only
  await act(async () => store.startOver(false));
});
