import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, fireEvent, render, screen, userEvent } from "@testing-library/react-native";
import { Linking, PermissionsAndroid, Platform, type PermissionStatus } from "react-native";

import { PermissionPopUp } from "@/components/permission";
import { allow, answer } from "@/kit/permissions";
import { store } from "@/kit/store";

jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
// What iOS says of each, without asking
const mockIOS: Record<string, "granted" | "ask" | "off"> = {};
jest.mock("../../modules/kit-files", () => ({ permission: (need: string) => mockIOS[need] ?? "granted" }));

const settings = jest.spyOn(Linking, "openSettings").mockResolvedValue();

beforeEach(() => {
  for (const need of Object.keys(mockIOS)) delete mockIOS[need];
  store.setPermission({ network: false, off: {} });
  settings.mockClear();
});
afterEach(() => act(() => answer(false)));

test("an iPhone says why before it asks, asks nothing more once allowed, and after a no says where to turn it on", async () => {
  const user = userEvent.setup();
  await render(<PermissionPopUp />);
  const ask = jest.fn(async () => true);

  mockIOS.camera = "ask";
  const asking = allow("camera", ask);
  expect(await screen.findByText("Scan a QR code")).toBeOnTheScreen();
  expect(ask).not.toHaveBeenCalled(); // the phone's own question waits for Continue
  expect(screen.queryByText("Not now")).toBeNull(); // one button, as Apple asks
  await user.press(screen.getByText("Continue"));
  expect(await asking).toBe(true);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId("permission")).toBeNull();

  mockIOS.camera = "granted";
  expect(await allow("camera", ask)).toBe(true);
  expect(screen.queryByTestId("permission")).toBeNull();

  mockIOS.camera = "off";
  ask.mockClear();
  const off = allow("camera", ask);
  expect(await screen.findByText("The camera is off")).toBeOnTheScreen();
  await user.press(screen.getByText("Open Settings"));
  expect(await off).toBe(false);
  expect(settings).toHaveBeenCalledTimes(1);
  expect(ask).not.toHaveBeenCalled();

  const later = allow("camera", ask);
  await user.press(await screen.findByText("Not now"));
  expect(await later).toBe(false);
  expect(settings).toHaveBeenCalledTimes(1);
});

test("an iPhone's local network: why, once, before iOS asks the first time the app looks there", async () => {
  const user = userEvent.setup();
  await render(<PermissionPopUp />);
  const first = allow("network");
  expect(await screen.findByText("Find kits on your Wi-Fi")).toBeOnTheScreen();
  await user.press(screen.getByText("Continue"));
  expect(await first).toBe(true);
  expect(store.get().permissions?.network).toBe(true);
  expect(await allow("network")).toBe(true);
  expect(screen.queryByTestId("permission")).toBeNull();
});

test("Android asks itself after the pop-up, and once it won't ask again, says where to turn it on", async () => {
  const os = jest.replaceProperty(Platform, "OS", "android");
  const check = jest.spyOn(PermissionsAndroid, "check").mockResolvedValue(false);
  const request = jest.spyOn(PermissionsAndroid, "requestMultiple");
  const answers = (got: Record<string, PermissionStatus>) =>
    request.mockResolvedValueOnce(got as Awaited<ReturnType<typeof PermissionsAndroid.requestMultiple>>);
  const { RECORD_AUDIO, ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION, POST_NOTIFICATIONS } =
    PermissionsAndroid.PERMISSIONS;
  const { GRANTED, DENIED, NEVER_ASK_AGAIN } = PermissionsAndroid.RESULTS;
  // Android's buttons ripple, which needs the phone: pressed here as a tap would
  const tap = (text: string) => act(async () => fireEvent.press(screen.getByText(text)));
  try {
    await render(<PermissionPopUp />);

    // A no it may ask again after: the pop-up again next time, then a no it won't
    answers({ [RECORD_AUDIO]: DENIED });
    let asking = allow("microphone");
    expect(await screen.findByText("Continue")).toBeOnTheScreen();
    await tap("Continue");
    expect(await asking).toBe(false);
    expect(request).toHaveBeenLastCalledWith([RECORD_AUDIO]);
    answers({ [RECORD_AUDIO]: NEVER_ASK_AGAIN });
    asking = allow("microphone");
    expect(await screen.findByText("Talk instead of type")).toBeOnTheScreen();
    await tap("Continue");
    expect(await asking).toBe(false);
    expect(store.get().permissions?.off?.microphone).toBe(true);

    asking = allow("microphone");
    expect(await screen.findByText("The microphone is off")).toBeOnTheScreen();
    await tap("Not now");
    expect(await asking).toBe(false);
    expect(request).toHaveBeenCalledTimes(2);

    // Turned on in Settings: no pop-up, and if it's turned off there again, Android asks again
    check.mockResolvedValue(true);
    expect(await allow("microphone")).toBe(true);
    expect(store.get().permissions?.off?.microphone).toBe(false);
    check.mockResolvedValue(false);

    // An approximate location is enough
    answers({ [ACCESS_FINE_LOCATION]: DENIED, [ACCESS_COARSE_LOCATION]: GRANTED });
    asking = allow("location");
    expect(await screen.findByText("See where you are")).toBeOnTheScreen();
    await tap("Continue");
    expect(await asking).toBe(true);

    // Notifications, for directions with the screen off
    answers({ [POST_NOTIFICATIONS]: GRANTED });
    asking = allow("notifications");
    expect(await screen.findByText("See turns with the screen off")).toBeOnTheScreen();
    await tap("Continue");
    expect(await asking).toBe(true);

    // Put away with Android's back: the phone asks nothing
    request.mockClear();
    asking = allow("camera");
    expect(await screen.findByText("Scan a QR code")).toBeOnTheScreen();
    await act(async () => answer(false));
    expect(await asking).toBe(false);
    expect(request).not.toHaveBeenCalled();

    // No local network question on Android
    expect(await allow("network")).toBe(true);
    expect(screen.queryByTestId("permission")).toBeNull();
  } finally {
    os.restore();
    check.mockRestore();
    request.mockRestore();
  }
});
