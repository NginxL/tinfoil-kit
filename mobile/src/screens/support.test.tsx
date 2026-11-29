import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";
import { Alert, Linking } from "react-native";

import type { Proof } from "../../modules/kit-files";
import { fake } from "@/kit/qa";
import { store } from "@/kit/store";
import type { Yearly } from "@/kit/tips";

import { Support } from "./support";

let mockReachable: boolean | undefined = true;
jest.mock("expo-network", () => ({ useNetworkState: () => ({ isInternetReachable: mockReachable }) }));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ router: { push: (to: unknown) => mockPush(to) } }));
const mockPrices = jest.fn<(ids: string[]) => Promise<{ id: string; price: string }[]>>(async () => []);
const mockBacked = jest.fn<(ids: string[], restore: boolean) => Promise<Proof | undefined>>(async () => undefined);
const mockYearly = jest.fn<() => Promise<Yearly | undefined>>(async () => undefined);
jest.mock("../../modules/kit-files", () => ({
  tipPrices: (ids: string[]) => mockPrices(ids),
  backed: (ids: string[], restore: boolean) => mockBacked(ids, restore),
  yearly: () => mockYearly(),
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

test("Another amount: five more, each given as often as someone likes", async () => {
  await act(async () => fake({ tips: "work", tipVersion: "a" }));
  const user = userEvent.setup();
  await render(<Support />);
  expect(await screen.findByText("Another amount")).toBeOnTheScreen();
  for (const price of ["$5.00", "$25.00", "$50.00", "$100.00", "$250.00"])
    expect(screen.getByRole("button", { name: price })).toBeOnTheScreen();
  expect(screen.getByText("Give any amount as often as you like.")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "$250.00" }));
  expect(await screen.findByText("Your tip keeps Tinfoil Kit free for everyone.")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "$250.00" })).toBeEnabled(); // and again
});

test("with no yearly tips in the store, there's no switch", async () => {
  await act(async () => fake({ tips: undefined, tipVersion: "a" }));
  mockPrices.mockImplementation(async (ids) =>
    ids.filter((id) => !id.startsWith("yearly.")).map((id) => ({ id, price: id === "backer.a" ? "$25.00" : "$3.00" })),
  );
  await render(<Support />);
  expect(await screen.findByRole("button", { name: /^Tip the dev, \$3\.00/ })).toBeOnTheScreen();
  expect(screen.queryByTestId("give-yearly")).toBeNull();
  mockPrices.mockImplementation(async () => []);
});

test("a backer can give their amount again, as a tip", async () => {
  await act(async () => fake({ tips: "work", tipVersion: "a" }));
  store.setBacker({ product: "backer.a", date: 1, key: "k", receipt: "", store: "pretend" });
  const user = userEvent.setup();
  await render(<Support />);
  await user.press(await screen.findByRole("button", { name: "Give $25.00 again" }));
  expect(await screen.findByText("Your tip keeps Tinfoil Kit free for everyone.")).toBeOnTheScreen();
  expect(store.get().backer?.product).toBe("backer.a"); // still the one spot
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

test("on iPhone, Restore purchases asks the App Store again for the yearly tip and the backer's purchase", async () => {
  await act(async () => fake({ tips: undefined, tipVersion: "a" }));
  mockPrices.mockImplementation(async (ids) => ids.map((id) => ({ id, price: "$3.00" })));
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const user = userEvent.setup();
  await render(<Support />);
  const restore = () => screen.getByRole("button", { name: "Restore purchases" });
  await user.press(await screen.findByRole("button", { name: "Restore purchases" }));
  expect(mockBacked).toHaveBeenLastCalledWith(expect.any(Array), true);
  expect(alert).toHaveBeenLastCalledWith(
    "Nothing to restore",
    "This Apple Account has no yearly tip or founding backer purchase for Tinfoil Kit.",
  );

  mockYearly.mockResolvedValue({ id: "yearly.a.2", renews: true });
  await user.press(restore());
  expect(await screen.findByText("You give $3.00 a year")).toBeOnTheScreen();
  await user.press(restore());
  expect(alert).toHaveBeenLastCalledWith(
    "Nothing to restore",
    "This Apple Account has no founding backer purchase for Tinfoil Kit.",
  );

  mockBacked.mockResolvedValue({ product: "backer.a", date: 1, key: "k", receipt: "", store: "apple" });
  await user.press(restore());
  expect(await screen.findByText("You're a founding backer")).toBeOnTheScreen();
  expect(screen.queryByTestId("restore")).toBeNull(); // both are here, so there's nothing left to restore
  expect(alert).toHaveBeenCalledTimes(2);

  mockBacked.mockResolvedValue(undefined);
  mockYearly.mockResolvedValue(undefined);
  mockPrices.mockImplementation(async () => []);
  alert.mockRestore();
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

// Last: the pretend store remembers its yearly tip until the app restarts
test("every year: each amount yearly, what renewing means, and a yearly tip given, then changed", async () => {
  await act(async () => fake({ tips: "work", tipVersion: "a" }));
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
  const user = userEvent.setup();
  await render(<Support />);
  await user.press(await screen.findByTestId("give-yearly"));
  expect(screen.getByRole("button", { name: /^Tip the dev, \$1\.00 a year\./ })).toBeOnTheScreen();
  expect(screen.getByText("$10.00 a year")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "$250.00 a year" })).toBeOnTheScreen();
  expect(
    screen.getByText(/renews every year at the same price until you cancel it, any time, in Settings/),
  ).toBeOnTheScreen();
  await user.press(screen.getByRole("link", { name: "Terms of use" }));
  expect(open).toHaveBeenLastCalledWith("https://www.apple.com/legal/internet-services/itunes/dev/stdeula/");
  await user.press(screen.getByRole("link", { name: "Privacy policy" }));
  expect(open).toHaveBeenLastCalledWith("https://tinfoilkit.com/privacy");

  await user.press(screen.getByTestId("tip-2"));
  expect(await screen.findByText("Every year, your tip keeps Tinfoil Kit free for everyone.")).toBeOnTheScreen();
  expect(screen.getByText("You give $10.00 a year")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: /\$10\.00 a year, what you give now/ })).toBeDisabled();
  await user.press(screen.getByRole("button", { name: "Manage it in the App Store" }));
  expect(open).toHaveBeenLastCalledWith("https://apps.apple.com/account/subscriptions");

  await user.press(screen.getByRole("button", { name: "$25.00 a year" }));
  expect(await screen.findByText("You give $25.00 a year")).toBeOnTheScreen();
  // once means once again, and the yearly tip stays as it is
  await user.press(screen.getByTestId("give-once"));
  expect(screen.getByRole("button", { name: /^Tip the dev, \$1\.00\./ })).toBeEnabled();
  expect(screen.queryByTestId("yearly-tip")).toBeNull();
  open.mockRestore();
});
