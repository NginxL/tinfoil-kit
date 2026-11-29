// Xcode Cloud resolves Swift packages only from the workspace's Package.resolved, and MapLibre React Native's podspec
// adds MapLibre Native as one, at an exact version. When an upgrade moves that version, pin the new one's commit:
// git ls-remote https://github.com/maplibre/maplibre-gl-native-distribution 'refs/tags/VERSION^{}'
import { expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");

test("Package.resolved pins the MapLibre Native that MapLibre React Native asks for", () => {
  const podspec = read("node_modules/@maplibre/maplibre-react-native/MapLibreReactNative.podspec");
  const wanted = /^\$MLRN_NATIVE_VERSION \|\|= "(.+)"$/m.exec(podspec)?.[1];
  expect(wanted).toMatch(/^\d+\.\d+\.\d+$/);
  const { pins } = JSON.parse(read("TinfoilKit.xcworkspace/xcshareddata/swiftpm/Package.resolved"));
  expect(pins).toEqual([
    {
      identity: "maplibre-gl-native-distribution",
      kind: "remoteSourceControl",
      location: "https://github.com/maplibre/maplibre-gl-native-distribution",
      state: { revision: expect.stringMatching(/^[0-9a-f]{40}$/), version: wanted },
    },
  ]);
});
