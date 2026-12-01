// Xcode Cloud resolves Swift packages only from the workspace's Package.resolved, and MapLibre React Native's podspec
// adds MapLibre Native as one, at an exact version. When an upgrade moves that version, pin the new one's commit:
// git ls-remote https://github.com/maplibre/maplibre-gl-native-distribution 'refs/tags/VERSION^{}'
import { expect, test } from "@jest/globals";
import { getSentryProperties } from "@sentry/react-native/plugin/build/withSentry";
import { getDebugFilesUploadScript } from "@sentry/react-native/plugin/build/withSentryIOS";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

// The script adds the token to the sentry.properties Expo's Sentry plugin writes, whose last line is a comment with no
// newline: run on that file, the script's own line must leave the token on a line of its own, or uploads go without it
test("the Sentry token goes on a line of its own in sentry.properties", () => {
  const plugins: unknown[] = JSON.parse(read("app.json")).expo.plugins;
  const sentry = plugins.find((p) => Array.isArray(p) && p[0] === "@sentry/react-native/expo") as [string, object];
  const dir = mkdtempSync(join(tmpdir(), "xcode-cloud-"));
  mkdirSync(join(dir, "ios"));
  writeFileSync(join(dir, "ios", "sentry.properties"), getSentryProperties(sentry[1]) ?? "");
  const append = /^\s*printf .*auth\.token=.*$/m.exec(read("ci_scripts/ci_post_clone.sh"))?.[0] ?? "";
  expect(append).not.toBe("");
  execFileSync("bash", ["-c", append], { cwd: dir, env: { ...process.env, SENTRY_AUTH_TOKEN: "sntrys_test" } });
  const lines = readFileSync(join(dir, "ios", "sentry.properties"), "utf8").split("\n");
  rmSync(dir, { recursive: true });
  expect(lines).toContain("auth.token=sntrys_test");
  expect(lines).toContain("defaults.project=tinfoil-kit");
});

// Sentry's plugin adds a step that finds its symbols script with ${NODE_BINARY:-node}, before anything reads
// .xcode.env.local, and Xcode Cloud has no node on Xcode's PATH: the script's own lines must name the Node it installed
test("Sentry's symbols step finds the Node that Xcode Cloud installs", () => {
  const dir = mkdtempSync(join(tmpdir(), "xcode-cloud-"));
  mkdirSync(join(dir, "ios", "TinfoilKit.xcodeproj"), { recursive: true });
  const pbxproj = join(dir, "ios", "TinfoilKit.xcodeproj", "project.pbxproj");
  writeFileSync(pbxproj, `shellScript = ${JSON.stringify(getDebugFilesUploadScript())};\n`);
  const lines = /^pbxproj=.*\n.*\n.*$/m.exec(read("ci_scripts/ci_post_clone.sh"))?.[0] ?? "";
  expect(lines).toContain("sed ");
  execFileSync("bash", ["-euc", `node=/nvm/bin/node\n${lines}`], { cwd: dir });
  const script: string = JSON.parse(readFileSync(pbxproj, "utf8").replace(/^shellScript = (.*);\n$/, "$1"));
  rmSync(dir, { recursive: true });
  expect(script).toMatch(/^\/bin\/sh "`\/nvm\/bin\/node --print .*sentry-xcode-debug-files\.sh/);
});

// Xcode Cloud's own step tries the Swift packages' download once, so the script fetches them first: again after a
// failure, a little later each time, and when every try fails it goes on, leaving that step its own try
test("the script fetches the Swift packages with retries", () => {
  const loop = /^for wait in .*\n(?: {2}.*\n)*done$/m.exec(read("ci_scripts/ci_post_clone.sh"))?.[0] ?? "";
  expect(loop).toContain("xcodebuild -resolvePackageDependencies");
  const run = (fails: number) => {
    const dir = mkdtempSync(join(tmpdir(), "xcode-cloud-"));
    const calls = join(dir, "calls");
    const fakes =
      `n=0\nxcodebuild() { n=$((n + 1)); echo "try $*" >> ${calls}; [ "$n" -gt ${fails} ]; }\n` +
      `sleep() { echo "wait $1" >> ${calls}; }\n`;
    execFileSync("bash", ["-euo", "pipefail", "-c", `${fakes}${loop}\necho "went on" >> ${calls}`]);
    const said = readFileSync(calls, "utf8").trim().split("\n");
    rmSync(dir, { recursive: true });
    return said;
  };
  const twice = run(2);
  expect(twice.filter((l) => l.startsWith("wait"))).toEqual(["wait 30", "wait 60"]);
  expect(twice.filter((l) => l.startsWith("try"))).toHaveLength(3);
  expect(twice[0]).toContain(
    "-workspace TinfoilKit.xcworkspace -scheme TinfoilKit -derivedDataPath /Volumes/workspace/DerivedData -disableAutomaticPackageResolution",
  );
  const never = run(99);
  expect(never.filter((l) => l.startsWith("try"))).toHaveLength(4);
  expect(never.at(-1)).toBe("went on");
});
