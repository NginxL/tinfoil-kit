import { expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";

import { starter } from "@/kit/catalog";
import { fake } from "@/kit/qa";
import { store } from "@/kit/store";

import { Library } from "./library";

const mockRemove = jest.fn<(id: string) => void>();
const mockShare = jest.fn<(url: string, o: object) => Promise<void>>(async () => {});
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
jest.mock("expo-sharing", () => ({ shareAsync: (url: string, o: object) => mockShare(url, o) }));
jest.mock("@/kit/downloads", () => ({ libraryPath: () => "/library", removeBook: (id: string) => mockRemove(id) }));
jest.mock("expo-network", () => ({
  NetworkStateType: { WIFI: "WIFI", ETHERNET: "ETHERNET" },
  useNetworkState: () => ({ type: "WIFI" }),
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
    "It comes off this phone, freeing 500 MB. You can get it again in Get more.",
  ]);
  press("Cancel");
  expect(mockRemove).not.toHaveBeenCalled();
  press("Remove");
  expect(mockRemove).toHaveBeenLastCalledWith(a.id);

  await user.longPress(screen.getByTestId(`getting-${b.id}`));
  expect(alert.mock.calls.at(-1)![0]).toBe(`Stop downloading ${b.title}?`);
  press("Stop");
  expect(mockRemove).toHaveBeenLastCalledWith(b.id);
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

test("the testing menu's other looks show the same books, and keep tap and touch and hold", async () => {
  const [a, b] = starter;
  await act(async () => {
    store.queue(a.id);
    store.update(a.id, { status: "ready", file: "a.zim", received: 5e8, total: 5e8 });
    store.queue(b.id);
    store.update(b.id, { status: "downloading", received: 1e8, total: 4e8 });
  });
  mockMetered = false;
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const user = userEvent.setup();

  await act(async () => fake({ look: "manual" }));
  const { rerender } = await render(<Library />);
  expect(screen.getByText("Search everything offline")).toBeOnTheScreen();
  expect(screen.getByText("Downloading")).toBeOnTheScreen();
  expect(screen.getByText("100 MB of 400 MB")).toBeOnTheScreen();
  expect(screen.getByText("Ready · 500 MB")).toBeOnTheScreen();
  await user.longPress(screen.getByTestId(`ready-${a.id}`));
  expect(alert.mock.calls.at(-1)![0]).toBe(a.title);

  await act(async () => fake({ look: "night" }));
  await rerender(<Library />);
  expect(screen.getByTestId("night-now")).toHaveTextContent(`Downloading${b.title}100 MB of 400 MB`);
  expect(screen.getByTestId(`getting-${b.id}`)).toHaveTextContent(`${b.title}25%`);
  expect(screen.getByTestId(`ready-${a.id}`)).toHaveTextContent(`${a.title}Ready`);
  await user.longPress(screen.getByTestId(`getting-${b.id}`));
  expect(alert.mock.calls.at(-1)![0]).toBe(`Stop downloading ${b.title}?`);

  await act(async () => fake({ look: undefined }));
  await rerender(<Library />);
  expect(screen.queryByText("Search everything offline")).toBeNull();
  expect(screen.getByText("On this phone")).toBeOnTheScreen();
});
