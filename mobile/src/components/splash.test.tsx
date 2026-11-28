import { expect, jest, test } from "@jest/globals";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as SplashScreen from "expo-splash-screen";

import { Splash } from "./splash";

jest.mock("expo-splash-screen", () => ({ hideAsync: jest.fn(() => Promise.resolve()) }));

test("the opening takes over from the phone's still picture at once, and gets out of the way once the app is ready", async () => {
  const done = jest.fn();
  const { rerender } = await render(<Splash ready={false} onDone={done} />);
  fireEvent(screen.getByTestId("opening", { includeHiddenElements: true }), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } },
  });
  expect(SplashScreen.hideAsync).toHaveBeenCalled();
  await new Promise((r) => setTimeout(r, 1500));
  expect(done).not.toHaveBeenCalled(); // it waits for the app behind it

  await rerender(<Splash ready onDone={done} />);
  await waitFor(() => expect(done).toHaveBeenCalled(), { timeout: 4000 });
});
