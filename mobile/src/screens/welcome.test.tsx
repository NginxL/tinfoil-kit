import { expect, jest, test } from "@jest/globals";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Dimensions } from "react-native";

import { store } from "@/kit/store";

import { Welcome } from "./welcome";

jest.useFakeTimers(); // the slides' animations and typing run on timers, so they move only when a test says
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

test("three slides: what to know, get it now, it all still works; then the Library, with nothing downloading yet", async () => {
  await render(<Welcome />);
  expect(screen.getByText("Know what to do")).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: "Next" })).toBeOnTheScreen();

  // A swipe to the last slide
  const { width } = Dimensions.get("window");
  await act(async () => {
    fireEvent.scroll(screen.getByTestId("intro"), { nativeEvent: { contentOffset: { x: 2 * width, y: 0 } } });
  });
  expect(screen.getByRole("button", { name: "Get started" })).toBeOnTheScreen();
  expect(screen.getByText("It all still works")).toBeOnTheScreen();

  await act(async () => fireEvent.press(screen.getByRole("button", { name: "Get started" })));
  expect(store.get().welcomed).toBe(true);
  expect(store.get().items).toEqual({}); // the try-it kit is offered on the Library
});
