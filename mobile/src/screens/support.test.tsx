import { expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";

import { fake } from "@/kit/qa";
import { store } from "@/kit/store";

import { Support } from "./support";

let mockReachable: boolean | undefined = true;
jest.mock("expo-network", () => ({ useNetworkState: () => ({ isInternetReachable: mockReachable }) }));
const mockPrices = jest.fn<(ids: string[]) => Promise<{ id: string; price: string }[]>>(async () => []);
jest.mock("../../modules/kit-files", () => ({ tipPrices: (ids: string[]) => mockPrices(ids) }));

test("three tips in this phone's words, each with the store's price, and thanks when one goes through", async () => {
  await act(async () => fake({ tips: "work", tipVersion: "a" }));
  const user = userEvent.setup();
  await render(<Support />);
  expect(screen.getByText("Tinfoil Kit is free")).toBeOnTheScreen();
  expect(await screen.findByText("$1.00")).toBeOnTheScreen();
  expect(screen.getByText("Keep the lights on")).toBeOnTheScreen();
  expect(screen.getByText("Buy me a coffee")).toBeOnTheScreen();
  expect(screen.getByText("$10.00")).toBeOnTheScreen();
  expect(screen.getByText(/never sees your name or card\. They unlock nothing/)).toBeOnTheScreen();

  await user.press(screen.getByTestId("tip-2"));
  expect(await screen.findByText("Thank you!")).toBeOnTheScreen();
  expect(screen.getByText("Your tip keeps Tinfoil Kit free for everyone.")).toBeOnTheScreen();
  expect(store.get().tipped).toBe(true);
});

test("the other version has its own words", async () => {
  await act(async () => fake({ tips: "work", tipVersion: "b" }));
  await render(<Support />);
  expect(await screen.findByText("A can of beans")).toBeOnTheScreen();
  expect(screen.getByText("A pack of batteries")).toBeOnTheScreen();
});

test("a tip that fails says so", async () => {
  await act(async () => fake({ tips: "fail", tipVersion: "a" }));
  const user = userEvent.setup();
  await render(<Support />);
  await screen.findByText("$5.00");
  await user.press(screen.getByTestId("tip-1"));
  expect(await screen.findByText("That tip didn't go through. Try again in a moment.")).toBeOnTheScreen();
  expect(store.get().tipped).toBe(true); // from the first test's tip only
});

test("with tips the store can't offer, it offers none", async () => {
  await act(async () => fake({ tips: undefined }));
  await render(<Support />);
  expect(await screen.findByTestId("tips-unavailable")).toBeOnTheScreen(); // the store has none of them
  expect(screen.queryByTestId("tip-1")).toBeNull();
});

test("with no internet, it says tips need it", async () => {
  mockReachable = false;
  mockPrices.mockClear();
  await render(<Support />);
  expect(screen.getByText("Tips need the internet.")).toBeOnTheScreen();
  expect(screen.queryByTestId("tip-1")).toBeNull();
  expect(mockPrices).not.toHaveBeenCalled(); // nothing asked of the store
  mockReachable = true;
});
