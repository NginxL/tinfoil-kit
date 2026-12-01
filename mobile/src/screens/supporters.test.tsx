import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";

import { fake } from "@/kit/qa";
import { store } from "@/kit/store";

import { Supporters, YourSpot } from "./supporters";

let mockReachable: boolean | undefined = true;
jest.mock("expo-network", () => ({ useNetworkState: () => ({ isInternetReachable: mockReachable }) }));
const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock("expo-router", () => ({ router: { push: (to: unknown) => mockPush(to), back: () => mockBack() } }));
const mockSend = jest.fn();
jest.mock("@/kit/sentry", () => ({ sendFeedback: (...args: unknown[]) => mockSend(...args) }));

const BACKER = { product: "backer.a", date: Date.UTC(2026, 11, 3), key: "0123456789abcdef", receipt: "eyJ.x.y" };

beforeEach(async () => {
  await act(async () => fake({ supporters: undefined }));
  store.forgetBacker();
  mockPush.mockClear();
  mockSend.mockClear();
});

test("before anyone backs, each cohort shows its spots, all open, and how to take one", async () => {
  await render(<Supporters />);
  expect(screen.getByText("First 10")).toBeOnTheScreen();
  expect(screen.getByText("Backers 1 to 10. 10 spots open.")).toBeOnTheScreen();
  expect(screen.getByLabelText("10 of 10 spots open")).toBeOnTheScreen();
  expect(screen.getByText("Backers 11 to 100. 90 spots open.")).toBeOnTheScreen();
  expect(screen.getByText("Backers 101 to 1,000. 900 spots open.")).toBeOnTheScreen();
  expect(screen.queryByText("Backers")).toBeNull(); // after the first 1,000, once there are any
  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: "See how" }));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/support", params: { from: "supporters" } });

  mockReachable = false;
  await render(<Supporters />);
  expect(screen.queryByRole("button", { name: "See how" })).toBeNull(); // backing needs the internet
  mockReachable = true;
});

test("backers' spots, bigger the earlier they backed, and the spots still open", async () => {
  await act(async () => fake({ supporters: true }));
  await render(<Supporters />);
  expect(screen.getByText("Backers 1 to 10. 3 spots open.")).toBeOnTheScreen();
  expect(screen.getByText("No. 1 · First 10")).toBeOnTheScreen(); // the First 10 name their cohort
  expect(screen.getByText("No. 12")).toBeOnTheScreen();
  expect(screen.getByLabelText("3 of 10 spots open")).toBeOnTheScreen();
  expect(screen.getByLabelText("49 of 90 spots open")).toBeOnTheScreen();
  expect(screen.getByLabelText("750 of 900 spots open")).toBeOnTheScreen();
  expect(screen.getAllByText("“Stay ready, stay kind.”").length).toBeGreaterThan(0);
});

test("a backer sees where their spot stands: to finish, on its way, then theirs", async () => {
  store.setBacker({ ...BACKER, store: "apple" });
  await render(<Supporters />);
  expect(screen.getByText("You're a founding backer")).toBeOnTheScreen();
  const user = userEvent.setup();
  await user.press(screen.getByRole("button", { name: "Finish your spot" }));
  expect(mockPush).toHaveBeenCalledWith("/backer");

  await act(async () => store.cardSent({ name: "Maya", idea: "", message: "" }, 1));
  expect(screen.getByText("Your spot shows here once a version of the app has it.")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Change what you sent" })).toBeOnTheScreen();

  await act(async () => {
    store.forgetBacker();
    store.setBacker({ ...BACKER, key: "pretend3", store: "apple" });
    fake({ supporters: true });
  });
  expect(screen.getByText("You're backer No. 3")).toBeOnTheScreen();
  expect(screen.getByText("No. 3 · First 10 · You")).toBeOnTheScreen();
});

test("the backer's form sends what they wrote with the receipt, then goes back", async () => {
  store.setBacker({ ...BACKER, store: "apple" });
  const user = userEvent.setup();
  await render(<YourSpot />);
  expect(screen.getByText("Thank you!")).toBeOnTheScreen();
  expect(screen.getByText(/goes into the app and its public code for good/)).toBeOnTheScreen();
  await user.type(screen.getByTestId("card-name"), "Maya R.");
  await user.type(screen.getByTestId("card-idea"), "A lighthouse in a storm");
  await user.type(screen.getByTestId("card-message"), "Stay ready.");
  expect(screen.getByText("11 of 160 characters. No links.")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Send" }));
  expect(mockSend).toHaveBeenCalledTimes(1);
  expect(store.get().backer?.card).toEqual({
    name: "Maya R.",
    idea: "A lighthouse in a storm",
    message: "Stay ready.",
  });
  expect(mockBack).toHaveBeenCalled();

  // once sent, the form shows what went, to change
  await render(<YourSpot />);
  expect(screen.getByText("Change what goes on your spot. Each part is optional.")).toBeOnTheScreen();
  expect(screen.getByTestId("card-name")).toHaveDisplayValue("Maya R.");
  expect(screen.getByRole("button", { name: "Send changes" })).toBeOnTheScreen();
});
