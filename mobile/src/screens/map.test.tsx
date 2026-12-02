import { expect, jest, test } from "@jest/globals";
import { act, fireEvent, render, screen, userEvent, within } from "@testing-library/react-native";
import type { ReactElement, ReactNode, Ref } from "react";
import { Linking } from "react-native";

import { size } from "@/kit/format";
import { roadsBytes } from "@/kit/guide";
import { place } from "@/kit/places";
import { store } from "@/kit/store";

import { MapPlaces, MapScreen } from "./map";

type Options = {
  title?: string;
  headerShown?: boolean;
  headerRight?: () => ReactElement<{ onPress(): void }>;
};
let mockOptions: Options = {};
type MockFix = { coords: { longitude: number; latitude: number } };
type MockMapProps = {
  testID: string;
  mapStyle: { sources: { protomaps: { url: string } } };
  onDidFailLoadingMap(): void;
  children?: ReactNode;
};
let mockGranted = true; // what the person answers when asked for their location
let mockListener: ((at: MockFix) => void) | undefined; // waiting for the phone's next fix
const mockFly = jest.fn();
const mockPush = jest.fn();
const mockBack = jest.fn();
let mockNewest = "20261127"; // the day of Protomaps' newest world map

// The stack's header, as the screen sets it; the map as a plain view that says which file it shows, the camera as
// where it was sent, and the person's dot as a word
// Online, as a phone says once it knows: in tests the phone never says
jest.mock("expo-network", () => ({
  ...jest.requireActual<object>("expo-network"),
  useNetworkState: () => ({ isInternetReachable: true }),
}));
jest.mock("expo-router", () => ({
  router: { push: (to: string) => mockPush(to), back: () => mockBack() },
  Stack: {
    Screen: ({ options }: { options: Options }) => ((mockOptions = options), null),
    Toolbar: Object.assign(() => null, { Button: () => null, View: () => null }), // the menu's button, in iOS's bar
  },
}));
jest.mock("@/kit/maps", () => ({
  ...jest.requireActual<object>("@/kit/maps"),
  newestDay: async () => mockNewest,
}));
jest.mock("@maplibre/maplibre-react-native", () => {
  const { createElement, Fragment, useImperativeHandle } = jest.requireActual<typeof import("react")>("react");
  const { Text } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    Map: (p: MockMapProps) =>
      createElement(
        Fragment,
        null,
        createElement(Text, { testID: p.testID, onPress: p.onDidFailLoadingMap }, p.mapStyle.sources.protomaps.url),
        p.children,
      ),
    Camera: ({ ref }: { ref: Ref<unknown> }) => (useImperativeHandle(ref, () => ({ flyTo: mockFly })), null),
    NativeUserLocation: () => createElement(Text, null, "(you)"),
    LocationManager: {
      requestPermissions: async () => mockGranted,
      addListener: (f: (at: MockFix) => void) => void (mockListener = f),
      removeListener: () => void (mockListener = undefined),
    },
  };
});
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

test("pick where you live, watch its map come, then see it, and pick another", async () => {
  const user = userEvent.setup();
  const shown = await render(<MapScreen />);
  expect(screen.getByText(/^Where do you live\?/)).toBeOnTheScreen();
  expect(screen.getByText("Alabama")).toBeOnTheScreen();

  await user.type(screen.getByTestId("map-search"), "rhode");
  expect(screen.queryByText("Alabama")).toBeNull();
  expect(screen.queryByTestId("map-ready-card")).toBeNull(); // out of the way of what's found
  // The states beside it, to add to its map: not now
  await user.press(screen.getByText("Rhode Island"));
  expect(screen.getByText("Add states nearby?")).toBeOnTheScreen();
  expect(store.get().mapDownload).toBeUndefined();
  await user.press(screen.getByTestId("nearby-not-now"));
  expect(store.get().mapDownload).toMatchObject({ place: "us/rhode-island", status: "queued" });
  expect(screen.getByText("Starting")).toBeOnTheScreen();

  // With its directions, which come after it: one download, one bar, one Stop
  await act(() => store.updateMap({ status: "downloading", received: 1e8, total: 2.72e8 }));
  const both = 2.72e8 + roadsBytes(place("us/rhode-island")!);
  expect(screen.getByText(`100 MB of ${size(both)}`)).toBeOnTheScreen();
  expect(screen.getByRole("progressbar")).toHaveAccessibilityValue({ now: Math.floor((100 * 1e8) / both) });
  expect(screen.getAllByText("Stop")).toHaveLength(1);
  await act(() => store.updateMap({ waiting: "wifi" }));
  expect(screen.getByText(`Waiting for Wi-Fi · 100 MB of ${size(both)}`)).toBeOnTheScreen();
  await act(() => store.updateMap({ status: "failed", waiting: undefined, error: "The map came through damaged." }));
  expect(screen.getByText("Stopped")).toBeOnTheScreen();
  await user.press(screen.getByText("Stopped: The map came through damaged. Tap to try again."));
  expect(store.get().mapDownload).toEqual({ place: "us/rhode-island", status: "queued", received: 0, total: 0 });

  await act(() => store.mapReady("us/rhode-island", "us-rhode-island-20261127.pmtiles"));
  expect(mockOptions.headerShown).toBe(false);
  expect(screen.getByTestId("map")).toHaveTextContent(/^pmtiles:\/\/file:\/\/.*\/us-rhode-island-20261127\.pmtiles$/);

  await user.press(screen.getByTestId("map")); // the stand-in map fails to draw
  await user.press(screen.getByText("This map can't be shown. Tap to get it again."));
  expect(store.get().mapDownload).toMatchObject({ place: "us/rhode-island", status: "queued" });
  await act(() => store.stopMap());

  // The place's name opens the places on a screen of their own, which the back button or a pick goes back from
  await user.press(screen.getByRole("button", { name: "Rhode Island" }));
  expect(mockPush).toHaveBeenCalledWith("/map/places");
  let places = await render(<MapPlaces />);
  expect(mockOptions.title).toBe("Your map");
  expect(places.getByText("On your phone")).toBeOnTheScreen();
  // The newest there is: nothing newer to get
  expect(await places.findByText("Yours is from November 27, 2026, the newest there is.")).toBeOnTheScreen();
  expect(places.queryByText("Get the newest map of Rhode Island")).toBeNull();
  // Its own place: the states beside it in its map, none yet. Done changes nothing: back to its map.
  expect(places.getByText("Waiting to download")).toBeOnTheScreen(); // its directions, which come after it
  await user.press(places.getByTestId("place-us/rhode-island"));
  expect(places.getByText("States nearby")).toBeOnTheScreen();
  expect(places.getByTestId("nearby-us/connecticut").props.value).toBe(false);
  await user.press(places.getByTestId("nearby-done"));
  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(store.get().mapDownload).toBeUndefined();

  mockNewest = "20261128"; // a day newer than the phone's
  places = await render(<MapPlaces />);
  const update = await places.findByText("Get the newest map of Rhode Island"); // once Protomaps has said
  expect(places.getByText("Yours is from November 27, 2026.")).toBeOnTheScreen();
  await user.press(update);
  expect(store.get().mapDownload).toMatchObject({ place: "us/rhode-island", status: "queued" });
  expect(mockBack).toHaveBeenCalledTimes(2);
  await act(() => store.stopMap());

  // Another place, with a state beside it: their map together, over Rhode Island's until it's here
  await user.press(places.getByText("Alabama"));
  await act(async () => fireEvent(places.getByTestId("nearby-us/georgia"), "valueChange", true));
  await user.press(places.getByTestId("nearby-add"));
  expect(store.get().mapDownload).toMatchObject({ place: "us/alabama+us/georgia" });
  expect(shown.getByRole("button", { name: "Downloading the map" })).toBeTruthy();
  for (const id of ["us/alabama", "us/georgia"])
    expect(within(places.getByTestId(`place-${id}`)).getByText("Downloading")).toBeOnTheScreen();
  // Alabama again: Georgia's switch on, as its map is coming with it. Off, and Done: Alabama's alone instead.
  await user.press(places.getByText("Alabama"));
  expect(places.getByTestId("nearby-us/georgia").props.value).toBe(true);
  await act(async () => fireEvent(places.getByTestId("nearby-us/georgia"), "valueChange", false));
  await user.press(places.getByTestId("nearby-done"));
  expect(store.get().mapDownload).toMatchObject({ place: "us/alabama" });
  await act(() => store.stopMap());
  mockNewest = "20261127";
}, 20_000); // the whole of it, step by step: longer than a test's usual 5 seconds on a busy runner

test("where you are: asked for once, then the map goes there, or says you're outside its place", async () => {
  const user = userEvent.setup();
  await act(() => store.stopMap());
  await render(<MapScreen />);
  const locate = () => user.press(screen.getByRole("button", { name: "Show where I am" }));

  mockGranted = false;
  const settings = jest.spyOn(Linking, "openSettings").mockResolvedValue();
  await locate();
  expect(screen.queryByText("(you)")).toBeNull();
  await user.press(screen.getByText("Location is off for Tinfoil Kit. Tap to turn it on in the phone's settings."));
  expect(settings).toHaveBeenCalled();

  mockGranted = true;
  await locate();
  expect(screen.getByText("Finding where you are")).toBeOnTheScreen();
  expect(screen.getByText("(you)")).toBeOnTheScreen();
  const { home } = place("us/rhode-island")!;
  await act(() => mockListener!({ coords: { longitude: home.lon, latitude: home.lat } }));
  expect(mockFly).toHaveBeenLastCalledWith({ center: [home.lon, home.lat], zoom: 15 });
  expect(screen.queryByText("Finding where you are")).toBeNull();
  expect(mockListener).toBeUndefined(); // one fix is enough: the dot follows on its own

  await locate();
  expect(screen.queryByText("Finding where you are")).toBeNull();
  await act(() => mockListener!({ coords: { longitude: -0.12, latitude: 51.5 } })); // London
  expect(mockFly).toHaveBeenLastCalledWith({ center: [-0.12, 51.5], zoom: 7 });
  await user.press(screen.getByText("You're outside Rhode Island's map. Tap to pick another place."));
  expect(mockPush).toHaveBeenCalledWith("/map/places");
});
