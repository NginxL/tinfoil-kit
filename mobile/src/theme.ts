import { useEffect, useState } from "react";
import { AccessibilityInfo, Platform, useColorScheme } from "react-native";

// The kit page's paper, ink and signal orange (kit/tools/portal.html), as pages of a field manual: cards outlined in
// ink with a hard shadow, small labels in the website's monospace manner, orange the only accent.
const light = {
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
  night: "#1C1F1A", // what works with no internet: the last slide, the "No internet" band
  onNight: "#F3F0E6",
  nightMute: "#C9C5B8",
  paused: "#BDB8A8", // a download's gauge while it waits for the internet
  danger: "#C4261D", // what can't be undone: Wipe all data
};

const dark: typeof light = {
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
  danger: "#FF6B5E",
};

export type Colors = typeof light;

export function useColors(): Colors {
  return useColorScheme() === "dark" ? dark : light;
}

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24 };
export const radius = { cell: 4, pill: 2 };
export const mono = Platform.select({ ios: "Menlo", default: "monospace" });

// A card's ink outline and hard shadow
export function page(c: Colors) {
  return { borderWidth: 1.5, borderColor: c.edge, borderRadius: radius.cell, boxShadow: `3px 3px 0px ${c.shadow}` };
}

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
