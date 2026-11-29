import { expect, jest, test } from "@jest/globals";
import { act, render, screen } from "@testing-library/react-native";

import { fake } from "@/kit/qa";

import { Settings } from "./settings";

let mockReachable: boolean | undefined = true;
jest.mock("expo-network", () => ({ useNetworkState: () => ({ isInternetReachable: mockReachable }) }));
jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));
jest.mock("../../modules/kit-files", () => ({}));

test("with internet, getting ready comes first; with none, what works when it's down does", async () => {
  const order = () => screen.getAllByTestId(/^chapter-/).map((e) => e.props.testID as string);
  const { rerender } = await render(<Settings />);
  expect(order()).toEqual(["chapter-online", "chapter-offline"]);
  expect(screen.getByText("Needs the internet")).toBeOnTheScreen();
  expect(screen.getByText("Works without the internet")).toBeOnTheScreen();
  expect(screen.getByTestId("kit-at-home")).toBeOnTheScreen();
  expect(screen.getByText("Support Tinfoil Kit")).toBeOnTheScreen(); // tips, last

  mockReachable = false;
  await rerender(<Settings />);
  expect(order()).toEqual(["chapter-offline", "chapter-online"]);
  expect(screen.getByText("There's no internet right now. Books you pick download once it's back.")).toBeOnTheScreen();
  expect(screen.queryByText("Support Tinfoil Kit")).toBeNull(); // a tip needs the internet

  mockReachable = undefined; // not known yet: as with internet
  await rerender(<Settings />);
  expect(order()).toEqual(["chapter-online", "chapter-offline"]);
});

test("This phone shows the room left again when the testing menu pretends the phone is full", async () => {
  await render(<Settings />);
  expect(screen.queryByText(/^200 MB free of/)).toBeNull();
  await act(async () => fake({ full: true }));
  expect(screen.getByText(/^200 MB free of/)).toBeOnTheScreen();
  await act(async () => fake({ full: false }));
});
