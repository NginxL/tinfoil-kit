import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, useColorScheme, type ViewStyle } from "react-native";

// The phone's own colors, light and dark: iOS's grouped lists (UIKit's system colors) and, on Android, Material 3's
// surfaces, toned warm to sit with the kit's signal orange, which is the one accent.
const ios = {
  background: "#F2F2F7", // a grouped list's, behind its sections
  cell: "#FFFFFF", // a section's
  plain: "#FFFFFF", // behind what isn't a list: a book's pages
  ink: "#000000",
  mute: "#3C3C4399",
  faint: "#3C3C434D", // a row's chevron
  line: "#C6C6C8",
  fill: "#7676801F", // a search field's, a gauge's track
  pressed: "#D1D1D6", // a row while it's touched
  accent: "#D9531E",
  onAccent: "#FFFFFF",
  tint: "#D9531E26", // a quieter choice's background: the accent, faint
  thumb: "#FFFFFF", // a segmented control's chosen part, on iOS
  onTint: "#C74A16",
  danger: "#FF3B30", // what can't be undone: Wipe all data
  paused: "#C7C7CC", // a download's gauge while it waits for the internet
  indicator: "#FDDBD0", // behind the chosen item in the menu, on Android
};

export type Colors = typeof ios;

const iosDark: Colors = {
  background: "#000000",
  cell: "#1C1C1E",
  plain: "#000000",
  ink: "#FFFFFF",
  mute: "#EBEBF599",
  faint: "#EBEBF54D",
  line: "#38383A",
  fill: "#7676803D",
  pressed: "#3A3A3C",
  accent: "#E4672F",
  onAccent: "#FFFFFF",
  tint: "#E4672F38",
  thumb: "#636366",
  onTint: "#F08A5D",
  danger: "#FF453A",
  paused: "#48484A",
  indicator: "#5B4138",
};

const android: Colors = {
  background: "#F3EDEA",
  cell: "#FFFFFF",
  plain: "#FEF8F6",
  ink: "#201A19",
  mute: "#504440",
  faint: "#817470",
  line: "#D2C3BF",
  fill: "#E8E1DE",
  pressed: "#201A191F",
  accent: "#D9531E",
  onAccent: "#FFFFFF",
  tint: "#FDDBD0",
  thumb: "#FFFFFF",
  onTint: "#77300F",
  danger: "#BA1A1A",
  paused: "#B4A7A3",
  indicator: "#FDDBD0",
};

const androidDark: Colors = {
  background: "#171210",
  cell: "#2E2927",
  plain: "#171210",
  ink: "#E8E1DE",
  mute: "#D2C3BF",
  faint: "#9B8E89",
  line: "#504440",
  fill: "#393432",
  pressed: "#E8E1DE1F",
  accent: "#E4672F",
  onAccent: "#FFFFFF",
  tint: "#5B4138",
  thumb: "#2E2927",
  onTint: "#FFDBCF",
  danger: "#FFB4AB",
  paused: "#5E5350",
  indicator: "#5B4138",
};

export function useColors(): Colors {
  const dark = useColorScheme() === "dark";
  if (Platform.OS === "android") return dark ? androidDark : android;
  return dark ? iosDark : ios;
}

// The first slides keep the kit page's paper, ink and signal orange (kit/tools/portal.html), as pages of a field
// manual: cards outlined in ink with a hard shadow, small labels in the website's monospace manner.
const paper = {
  background: "#F3F0E6",
  cell: "#FFFDF7",
  ink: "#1C1F1A",
  mute: "#6B6F63",
  line: "#E2DDCF",
  accent: "#D9531E",
  accentText: "#9A3A10", // orange that small text can be read in, on paper
  onAccent: "#FFFFFF",
  icon: "#1C1F1A",
  edge: "#1C1F1A", // a card's outline
  shadow: "#1C1F1A",
  panel: "#E9E4D6", // the first slide's picture, behind the questions
  night: "#1C1F1A", // what works with no internet: the last slide
  onNight: "#F3F0E6",
  nightMute: "#C9C5B8",
  paused: "#BDB8A8",
};

export type Paper = typeof paper;

const paperDark: Paper = {
  background: "#1C1F1A",
  cell: "#262A23",
  ink: "#F3F0E6",
  mute: "#8A8E80",
  line: "#343A30",
  accent: "#E4672F",
  accentText: "#F08A5D",
  onAccent: "#1C1F1A",
  icon: "#F3F0E6",
  edge: "#A9A596",
  shadow: "#000000",
  panel: "#262A23",
  night: "#000000",
  onNight: "#F3F0E6",
  nightMute: "#A9A596",
  paused: "#4A4F44",
};

export function usePaper(): Paper {
  return useColorScheme() === "dark" ? paperDark : paper;
}

// A card's ink outline and hard shadow, on the first slides
export function page(c: Paper) {
  return { borderWidth: 1.5, borderColor: c.edge, borderRadius: 4, boxShadow: `3px 3px 0px ${c.shadow}` };
}

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24 };

export const ios26 = Platform.OS === "ios" && parseInt(String(Platform.Version), 10) >= 26;

// Each platform's own corners: iOS's sections and buttons (rounder from iOS 26), Material 3's on Android
export const radius = {
  group: Platform.OS === "android" ? 20 : ios26 ? 24 : 10,
  between: 4, // between an Android group's rows
  button: Platform.OS === "android" || ios26 ? 999 : 12,
  field: Platform.OS === "android" ? 28 : 10,
};

export const mono = Platform.select({ ios: "Menlo", default: "monospace" });

// What a screen holds: the phone's width, and on an iPad a column down the middle. The map and a book's pages fill it.
export const COLUMN = 700;
export const column: ViewStyle = { width: "100%", maxWidth: COLUMN, alignSelf: "center" };

// People who ask their phone for less motion get fades in place of moves
export function useStill(): boolean {
  const [still, setStill] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setStill)
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setStill);
    return () => sub.remove();
  }, []);
  return still;
}

// A drawing's clock: 0 to 1 every MS, again and again, on the native driver, held at REST for people who ask for less
// motion. A part keeps its own phase with Animated.modulo(Animated.add(t, by), 1)
export function useLoop(ms: number, still: boolean, rest = 0): Animated.Value {
  const [t] = useState(() => new Animated.Value(rest));
  useEffect(() => {
    if (still) {
      t.setValue(rest);
      return;
    }
    t.setValue(0);
    const loop = Animated.loop(
      Animated.timing(t, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [t, ms, still, rest]);
  return t;
}
