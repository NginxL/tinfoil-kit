import { afterEach, expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";

import { PermissionPopUp } from "@/components/permission";
import { fake } from "@/kit/qa";
import { SAID } from "@/kit/speech";

import { Feedback } from "./feedback";

jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
const mockSent: string[] = [];
let mockReachable = true;
jest.mock("@/kit/sentry", () => ({ sendFeedback: (message: string) => void mockSent.push(message) }));
jest.mock("expo-network", () => ({ useNetworkState: () => ({ isInternetReachable: mockReachable }) }));
jest.mock("expo-router", () => ({ router: { back: jest.fn() }, Stack: { Screen: () => null } }));
jest.mock("../../modules/kit-files", () => ({ dictationState: async () => "none" }));

afterEach(() => {
  fake({ dictation: undefined });
  mockSent.length = 0;
  mockReachable = true;
  jest.useRealTimers();
});

test("say it, read it over, then send it", async () => {
  jest.useFakeTimers();
  fake({ dictation: "ready" });
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await render(<Feedback />);
  await act(async () => {});
  expect(screen.getByText("Tap and say what works, what doesn't and what you'd like.")).toBeOnTheScreen();
  expect(screen.queryByTestId("feedback-send")).toBeNull(); // nothing to send yet

  await user.press(screen.getByTestId("feedback-mic"));
  await act(async () => jest.advanceTimersByTimeAsync(1000));
  expect(screen.getByText("Listening. Tap when you're done.")).toBeOnTheScreen();
  expect(SAID.startsWith(screen.getByTestId("feedback-text").props.value)).toBe(true); // the words as they come

  await user.press(screen.getByLabelText("Stop listening"));
  expect(screen.getByTestId("feedback-text").props.value).toBe(SAID);
  expect(screen.getByText("Tap to say more.")).toBeOnTheScreen();

  await user.type(screen.getByTestId("feedback-text"), " Thanks!");
  await user.press(screen.getByTestId("feedback-send"));
  expect(mockSent).toEqual([`${SAID} Thanks!`]);
  expect(screen.getByText("Thank you")).toBeOnTheScreen();
  expect(screen.getByText("It's on its way.")).toBeOnTheScreen();
});

test("type instead, and on a phone that can't take dictation, typing is all there is", async () => {
  fake({ dictation: "ready" });
  const user = userEvent.setup();
  const { unmount } = await render(<Feedback />);
  await act(async () => {});
  await user.press(screen.getByText("Type instead"));
  await user.type(screen.getByTestId("feedback-text"), "The map is great.");
  expect(screen.queryByText("Type instead")).toBeNull();
  await unmount();

  fake({ dictation: undefined }); // this phone says none
  mockReachable = false;
  await render(<Feedback />);
  await act(async () => {});
  expect(screen.queryByTestId("feedback-mic")).toBeNull();
  await user.press(screen.getByTestId("feedback-send")); // nothing in it yet: no
  expect(mockSent).toEqual([]);
  await user.type(screen.getByTestId("feedback-text"), "Search is slow.");
  await user.press(screen.getByTestId("feedback-send"));
  expect(mockSent).toEqual(["Search is slow."]);
  expect(screen.getByText("It goes once the phone is online.")).toBeOnTheScreen();
});

test("a microphone that isn't allowed says where to allow it", async () => {
  fake({ dictation: "denied" });
  const user = userEvent.setup();
  await render(
    <>
      <Feedback />
      <PermissionPopUp />
    </>,
  );
  await act(async () => {});
  await user.press(screen.getByTestId("feedback-mic"));
  expect(await screen.findByText("The microphone is off")).toBeOnTheScreen(); // the phone won't ask again
  await user.press(screen.getByText("Not now"));
  expect(screen.getByText("Tinfoil Kit can't use the microphone. You can allow it in Settings.")).toBeOnTheScreen();
  expect(screen.getByTestId("feedback-settings")).toBeOnTheScreen();
});
