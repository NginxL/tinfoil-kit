import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";

import { fake } from "@/kit/qa";
import { store } from "@/kit/store";

import { Support } from "./support";

let mockReachable: boolean | undefined = true;
jest.mock("expo-network", () => ({ useNetworkState: () => ({ isInternetReachable: mockReachable }) }));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ router: { push: (to: unknown) => mockPush(to) } }));
const mockPrices = jest.fn<(ids: string[]) => Promise<{ id: string; price: string }[]>>(async () => []);
jest.mock("../../modules/kit-files", () => ({
  tipPrices: (ids: string[]) => mockPrices(ids),
  backed: async () => undefined,
}));
jest.mock("@/kit/sentry", () => ({ sendFeedback: () => {} }));

beforeEach(() => {
  store.forgetBacker();
  mockPush.mockClear();
});

test("two tips and the founding backer's tier, each with the store's price, and thanks when a tip goes through", async () => {
  await act(async () => fake({ tips: "work", tipVersion: "a" }));
  const user = userEvent.setup();
  await render(<Support />);
  expect(screen.getByText("Tinfoil Kit is free")).toBeOnTheScreen();
  expect(await screen.findByText("$1.00")).toBeOnTheScreen();
  expect(screen.getByText("Tip the dev")).toBeOnTheScreen();
  expect(screen.getByText("Support continued development")).toBeOnTheScreen();
  expect(screen.getByText("$10.00")).toBeOnTheScreen();
  // what a spot gets, an example of one, and how many are left
  expect(screen.getByRole("button", { name: "Become a founding backer for $25.00" })).toBeOnTheScreen();
  expect(screen.getByText("Your name")).toBeOnTheScreen();
  expect(screen.getByText("No. 1 · First 10")).toBeOnTheScreen();
  expect(screen.getByTestId("spots-left")).toHaveTextContent("First 10: 10 spots open");
  expect(screen.getByText(/never sees your payment details\. None of it unlocks anything/)).toBeOnTheScreen();

  await user.press(screen.getByTestId("tip-2"));
  expect(await screen.findByText("Thank you!")).toBeOnTheScreen();
  expect(screen.getByText("Your tip keeps Tinfoil Kit free for everyone.")).toBeOnTheScreen();
  expect(store.get().tipped).toBe(true);
});

test("the other version backs at its own price", async () => {
  await act(async () => fake({ tips: "work", tipVersion: "b" }));
  await render(<Support />);
  expect(await screen.findByRole("button", { name: "Become a founding backer for $100.00" })).toBeOnTheScreen();
});

test("backing goes to the backer's spot, and then says where the spot stands", async () => {
  await act(async () => fake({ tips: "work", tipVersion: "a" }));
  const user = userEvent.setup();
  await render(<Support />);
  await user.press(await screen.findByRole("button", { name: "Become a founding backer for $25.00" }));
  expect(await screen.findByText("You're a founding backer of Tinfoil Kit.")).toBeOnTheScreen();
  expect(mockPush).toHaveBeenCalledWith("/backer");
  expect(store.get().backer?.product).toBe("backer.a");
  expect(screen.getByText("You're a founding backer")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Finish your spot" })).toBeOnTheScreen();
  expect(screen.queryByTestId("restore")).toBeNull(); // nothing to restore now

  await act(async () => store.cardSent({ name: "Maya", idea: "", message: "" }, 1));
  expect(
    screen.getByText("Your spot comes in a new version of the app, once a person has checked it."),
  ).toBeOnTheScreen();
  expect(screen.queryByRole("button", { name: "Finish your spot" })).toBeNull();
});

test("a phone with a spot in this version sees it", async () => {
  await act(async () => fake({ tips: "work", tipVersion: "a", supporters: true }));
  store.setBacker({ product: "backer.a", date: 1, key: "pretend12", receipt: "", store: "pretend" });
  await render(<Support />);
  expect(screen.getByText("You're backer No. 12")).toBeOnTheScreen();
  expect(screen.getByText("No. 12 · You")).toBeOnTheScreen();
  await act(async () => fake({ supporters: undefined }));
});

test("on iPhone, a backer's purchase can be restored", async () => {
  await act(async () => fake({ tips: "work", tipVersion: "a" }));
  await render(<Support />);
  expect(screen.getByTestId("restore")).toBeOnTheScreen();
});

test("a tip that fails says so", async () => {
  await act(async () => fake({ tips: "fail", tipVersion: "a" }));
  const user = userEvent.setup();
  await render(<Support />);
  await screen.findByText("$10.00");
  await user.press(screen.getByTestId("tip-1"));
  expect(await screen.findByText("That didn't go through. Try again in a moment.")).toBeOnTheScreen();
  expect(store.get().tipped).toBe(true); // from the first test's tip only
});

test("with products the store can't offer, it offers none", async () => {
  await act(async () => fake({ tips: undefined }));
  await render(<Support />);
  expect(await screen.findByTestId("tips-unavailable")).toBeOnTheScreen(); // the store has none of them
  expect(screen.queryByTestId("tip-1")).toBeNull();
  expect(screen.getByRole("button", { name: "Become a founding backer" })).toBeDisabled();
});

test("with no internet, it says tips and backing need it", async () => {
  mockReachable = false;
  mockPrices.mockClear();
  await render(<Support />);
  expect(screen.getByText("Tips need the internet.")).toBeOnTheScreen();
  expect(screen.getByText("Backing needs the internet.")).toBeOnTheScreen();
  expect(screen.queryByTestId("tip-1")).toBeNull();
  expect(screen.getByTestId("see-supporters")).toBeOnTheScreen(); // the page is on the phone
  expect(mockPrices).not.toHaveBeenCalled(); // nothing asked of the store
  mockReachable = true;
});
