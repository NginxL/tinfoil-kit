import { expect, jest, test } from "@jest/globals";
import { fireEvent, render, screen, userEvent } from "@testing-library/react-native";
import { Dimensions } from "react-native";

import { store } from "@/kit/store";

import { Welcome } from "./welcome";

jest.useFakeTimers(); // the slides' animations and typing run on timers, so they move only when a test says
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

test("three slides: what to know, get it now, it all still works; then the Library, with nothing downloading yet", async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await render(<Welcome />);
  expect(screen.getByText("Know what to do")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Next" })).toBeOnTheScreen();

  // A swipe to the last slide
  const { width } = Dimensions.get("window");
  fireEvent.scroll(screen.getByTestId("intro-1").parent!, { nativeEvent: { contentOffset: { x: 2 * width, y: 0 } } });
  expect(await screen.findByRole("button", { name: "Get started" })).toBeOnTheScreen();
  expect(screen.getByText("It all still works")).toBeOnTheScreen();

  await user.press(screen.getByRole("button", { name: "Get started" }));
  expect(store.get().welcomed).toBe(true);
  expect(store.get().items).toEqual({}); // the try-it kit is offered on the Library
});
