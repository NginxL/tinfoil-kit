import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";
import type { ReactNode, Ref } from "react";

import type { Found, LonLat, Route, RouteMode } from "../../modules/kit-files";
import { place } from "@/kit/places";
import { getTrip, setTrip } from "@/kit/roads";
import { store } from "@/kit/store";

import { MapSearch } from "./directions";
import { MapPlaces, MapScreen } from "./map";

type Options = {
  title?: string;
  headerSearchBarOptions?: { onChangeText(e: { nativeEvent: { text: string } }): void };
};
let mockOptions: Options = {};
let mockParams: { for?: string } = {};
type MockFix = { coords: { longitude: number; latitude: number } };
let mockListener: ((at: MockFix) => void) | undefined;
const mockPush = jest.fn();
const mockBack = jest.fn();
const mockFly = jest.fn();
const mockFit = jest.fn();
const mockSearch = jest.fn<(file: string, words: string, near?: LonLat, limit?: number) => Promise<Found[]>>();
const mockNearest = jest.fn<(file: string, kind: string, near: LonLat, limit?: number) => Promise<Found[]>>();
const mockRoute =
  jest.fn<(file: string, from: LonLat, to: LonLat, mode: RouteMode) => Promise<Route | { error: string }>>();

jest.mock("expo-network", () => ({
  ...jest.requireActual<object>("expo-network"),
  useNetworkState: () => ({ isInternetReachable: true }),
}));
jest.mock("expo-router", () => ({
  router: { push: (to: string) => mockPush(to), back: () => mockBack() },
  Stack: { Screen: ({ options }: { options: Options }) => ((mockOptions = options), null) },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("@/kit/maps", () => ({ ...jest.requireActual<object>("@/kit/maps"), newestDay: async () => "20261127" }));
// roads.c's answers, as the test sets them
jest.mock("../../modules/kit-files", () => ({
  ...jest.requireActual<object>("../../modules/kit-files"),
  roadsSearch: (...a: Parameters<typeof mockSearch>) => mockSearch(...a),
  roadsNearest: (...a: Parameters<typeof mockNearest>) => mockNearest(...a),
  roadsRoute: (...a: Parameters<typeof mockRoute>) => mockRoute(...a),
  roadsBuilding: () => 0.42,
}));
// The map as a plain view, its sources as words, the camera as where it was sent
jest.mock("@maplibre/maplibre-react-native", () => {
  const { createElement, Fragment, useImperativeHandle } = jest.requireActual<typeof import("react")>("react");
  const { Text } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    Map: (p: { testID: string; children?: ReactNode }) =>
      createElement(Fragment, null, createElement(Text, { testID: p.testID }, "map"), p.children),
    Camera: ({ ref }: { ref: Ref<unknown> }) => (
      useImperativeHandle(ref, () => ({ flyTo: mockFly, fitBounds: mockFit })),
      null
    ),
    NativeUserLocation: () => createElement(Text, null, "(you)"),
    GeoJSONSource: ({ id }: { id: string }) => createElement(Text, null, `(${id})`),
    Layer: () => null,
    LocationManager: {
      requestPermissions: async () => true,
      addListener: (f: (at: MockFix) => void) => void (mockListener = f),
      removeListener: () => void (mockListener = undefined),
    },
  };
});
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const home = place("us/alabama")!.home;
const at = (dx: number, dy: number): LonLat => [home.lon + dx * 0.002, home.lat + dy * 0.002];
const found = (f: Partial<Found>): Found => ({
  kind: "poi",
  name: "",
  cat: "",
  place: "",
  house: "",
  street: "",
  city: "Huntsville",
  postcode: "",
  lat: home.lat,
  lon: home.lon,
  dist: null,
  ...f,
});
const hospital = found({ name: "Huntsville Hospital", cat: "amenity=hospital", lat: at(1, 2)[1], lon: at(1, 2)[0] });
const step = (s: Partial<Route["steps"][number]>): Route["steps"][number] => ({
  type: "turn",
  mod: "",
  name: "",
  ref: "",
  dest: "",
  destRef: "",
  exit: "",
  cls: "residential",
  dist: 0,
  time: 0,
  at: 0,
  ...s,
});
const route: Route = {
  mode: "car",
  dist: 1931,
  time: 250,
  from: at(0, 0),
  to: at(1, 2),
  points: [at(0, 0), at(0, 2), at(1, 2)],
  steps: [
    step({ type: "depart", bearing: 0, name: "Madison Street", dist: 450 }),
    step({ type: "turn", mod: "right", name: "Gallatin Street", dist: 200 }),
    step({ type: "arrive", mod: "left" }),
  ],
};
const fix = (lonlat: LonLat) => act(() => mockListener!({ coords: { longitude: lonlat[0], latitude: lonlat[1] } }));

beforeEach(async () => {
  await act(async () => {
    store.forgetRoads();
    store.forgetMap();
    store.mapReady("us/alabama", "us-alabama-20261127.pmtiles");
    setTrip({ mode: "car" });
  });
  mockParams = {};
});

test("the map on the phone without directions offers them, then shows their download until they're ready", async () => {
  const user = userEvent.setup();
  await render(<MapPlaces />);
  expect(screen.getByText("Directions and search")).toBeOnTheScreen();
  expect(screen.getByText(/They take about 146 MB on your phone\.$/)).toBeOnTheScreen();
  await user.press(screen.getByText("Get directions"));
  expect(store.get().roadsDownload).toEqual({ place: "us/alabama", status: "queued", received: 0, total: 0 });
  expect(screen.getByText("Directions for Alabama")).toBeOnTheScreen();
  expect(screen.getByText("Waiting to download")).toBeOnTheScreen();

  await act(() => store.updateRoads({ status: "downloading", received: 4e7, total: 1.46e8 }));
  expect(screen.getByText("40 MB of 146 MB")).toBeOnTheScreen();
  expect(screen.getByRole("progressbar")).toHaveAccessibilityValue({ now: 27 });
  await act(() => store.updateRoads({ status: "preparing" }));
  expect(await screen.findByText("Preparing · 42%", {}, { timeout: 3000 })).toBeOnTheScreen();
  await act(() => store.updateRoads({ status: "failed", error: "Not enough free space to prepare it" }));
  await user.press(screen.getByText("Stopped: Not enough free space to prepare it. Tap to try again."));
  expect(store.get().roadsDownload).toEqual({ place: "us/alabama", status: "queued", received: 0, total: 0 });
  await user.press(screen.getByText("Stop"));
  expect(store.get().roadsDownload).toBeUndefined();

  // Over the map too, once its own download is done; stopping a new place's map stops its directions
  await act(() => store.getRoads("us/alabama"));
  await act(() => store.updateRoads({ status: "downloading", received: 4e7, total: 1.46e8 }));
  await render(<MapScreen />);
  expect(screen.getByText("Directions: 40 MB of 146 MB")).toBeOnTheScreen();
  await act(() => store.getMap("us/rhode-island"));
  expect(store.get().roadsDownload?.place).toBe("us/rhode-island");
  expect(screen.queryByText(/^Directions:/)).toBeNull();
  await act(() => store.stopMap());
  expect(store.get().roadsDownload).toBeUndefined();
}, 20_000);

test("search finds the nearest of a kind, or what matches, near where you are, and a pick goes to the map", async () => {
  const user = userEvent.setup();
  await act(() => store.roadsReady("us/alabama", "us-alabama-2026-11-28.bin", "2026-11-28"));
  mockNearest.mockResolvedValue([found({ cat: "amenity=pharmacy", dist: 143 })]);
  mockSearch.mockResolvedValue([
    found({ kind: "address", house: "101", street: "Main Street", postcode: "35801", dist: 300 }),
    hospital,
  ]);
  await render(<MapSearch />);
  expect(mockOptions.title).toBe("Search");
  expect(screen.getByText("Nearest to Huntsville, AL")).toBeOnTheScreen(); // the map hasn't found the person yet

  await user.press(screen.getByText("Pharmacies"));
  expect(await screen.findByText("Pharmacy")).toBeOnTheScreen(); // one with no name
  expect(screen.getByText("450 ft · Huntsville")).toBeOnTheScreen();
  expect(mockNearest).toHaveBeenLastCalledWith(
    expect.stringMatching(/\/roads\/us-alabama-2026-11-28\.bin$/),
    "pharmacy",
    [home.lon, home.lat],
    20,
  );

  await act(() => mockOptions.headerSearchBarOptions!.onChangeText({ nativeEvent: { text: "101 main" } }));
  expect(await screen.findByText("101 Main Street")).toBeOnTheScreen();
  expect(screen.getByText("0.2 mi · Huntsville 35801")).toBeOnTheScreen();
  expect(screen.getByText("Hospital · Huntsville")).toBeOnTheScreen();
  expect(mockSearch).toHaveBeenLastCalledWith(expect.any(String), "101 main", [home.lon, home.lat], 20);
  await user.press(screen.getByText("Huntsville Hospital"));
  expect(getTrip()).toEqual({ mode: "car", to: hospital });
  expect(mockBack).toHaveBeenCalled();

  mockSearch.mockResolvedValue([]);
  await act(() => mockOptions.headerSearchBarOptions!.onChangeText({ nativeEvent: { text: "qwxzy" } }));
  expect(await screen.findByText("Nothing by that name")).toBeOnTheScreen();
});

test("search waits for directions, and offers them, until they're on the phone", async () => {
  await render(<MapSearch />);
  expect(screen.getByText("Directions and search")).toBeOnTheScreen();
  expect(screen.queryByText(/^Nearest/)).toBeNull();
});

test("directions from where you are, by car, bike or on foot, with each turn; or why there are none", async () => {
  const user = userEvent.setup();
  await act(() => store.roadsReady("us/alabama", "us-alabama-2026-11-28.bin", "2026-11-28"));
  await act(() => setTrip({ mode: "car", to: hospital }));
  mockRoute.mockResolvedValue(route);
  await render(<MapScreen />);
  expect(screen.getByText("Huntsville Hospital")).toBeOnTheScreen();
  expect(screen.getByText("Hospital · Huntsville")).toBeOnTheScreen();
  expect(screen.getByText("(trip-to)")).toBeOnTheScreen();
  expect(mockFly).toHaveBeenLastCalledWith(expect.objectContaining({ center: [hospital.lon, hospital.lat], zoom: 16 }));

  await user.press(screen.getByText("Directions"));
  expect(screen.getByText("Finding where you are")).toBeOnTheScreen();
  await fix(at(0, 0));
  expect(await screen.findByText("Head north on Madison Street")).toBeOnTheScreen();
  expect(screen.getByText("4 min · 1.2 mi")).toBeOnTheScreen();
  expect(screen.getByText("Turn right onto Gallatin Street")).toBeOnTheScreen();
  expect(screen.getByText("Arrive at your destination, on the left")).toBeOnTheScreen();
  expect(screen.getByText("(way)")).toBeOnTheScreen();
  expect(screen.getByText("(you)")).toBeOnTheScreen();
  expect(mockRoute).toHaveBeenLastCalledWith(expect.any(String), at(0, 0), [hospital.lon, hospital.lat], "car");
  expect(mockFit).toHaveBeenCalled();

  mockRoute.mockResolvedValueOnce({ error: "none" });
  await user.press(screen.getByRole("button", { name: "Walk" }));
  await fix(at(0, 0));
  expect(await screen.findByText("There's no way there on foot.")).toBeOnTheScreen();
  expect(mockRoute).toHaveBeenLastCalledWith(expect.any(String), at(0, 0), [hospital.lon, hospital.lat], "foot");

  await user.press(screen.getByRole("button", { name: "Bike" }));
  await fix([-0.12, 51.5]); // London
  expect(await screen.findByText("You're outside Alabama's map, so the way can't start where you are.")).toBeTruthy();
  await user.press(screen.getByText("Choose a start"));
  expect(mockPush).toHaveBeenLastCalledWith("/map/search?for=from");

  // A start of their own, picked in search, needs no fix
  const start = found({
    kind: "place",
    name: "Five Points",
    place: "neighbourhood",
    lat: at(0, 0)[1],
    lon: at(0, 0)[0],
  });
  await act(() => setTrip({ ...getTrip(), from: start }));
  expect(await screen.findByText("Head north on Madison Street")).toBeOnTheScreen();
  expect(mockRoute).toHaveBeenLastCalledWith(expect.any(String), at(0, 0), [hospital.lon, hospital.lat], "bike");
  expect(screen.getByText("(trip-from)")).toBeOnTheScreen();

  await user.press(screen.getByRole("button", { name: "Close" }));
  expect(getTrip()).toEqual({ mode: "bike" });
  expect(screen.queryByText("Huntsville Hospital")).toBeNull();
}, 20_000);

test("picking where directions start: where you are, or a place search finds", async () => {
  const user = userEvent.setup();
  await act(() => store.roadsReady("us/alabama", "us-alabama-2026-11-28.bin", "2026-11-28"));
  const start = found({ kind: "street", name: "Madison Street" });
  await act(() => setTrip({ mode: "foot", to: hospital, going: true, from: start }));
  mockParams = { for: "from" };
  await render(<MapSearch />);
  expect(mockOptions.title).toBe("Start from");
  await user.press(screen.getByText("Where you are"));
  expect(getTrip()).toEqual({ mode: "foot", to: hospital, going: true, from: undefined });
});
