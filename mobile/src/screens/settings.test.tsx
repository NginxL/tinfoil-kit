import { expect, jest, test } from "@jest/globals";
import { render, screen } from "@testing-library/react-native";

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

  mockReachable = false;
  await rerender(<Settings />);
  expect(order()).toEqual(["chapter-offline", "chapter-online"]);
  expect(screen.getByText("There's no internet right now. Books you pick download once it's back.")).toBeOnTheScreen();

  mockReachable = undefined; // not known yet: as with internet
  await rerender(<Settings />);
  expect(order()).toEqual(["chapter-online", "chapter-offline"]);
});
