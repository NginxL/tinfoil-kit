import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, Animated, Easing, Image, StyleSheet } from "react-native";

import { usePaper } from "@/theme";

// The phone shows assets/splash-icon.png at this width, centered (app.json), until the app draws. The opening starts
// from the same picture, in two layers: the globe with its dot, and the hat.
const SIZE = 160;
const BRIM = "50.5% 48.1%"; // the middle of the hat's brim, in icon.svg's 64-unit box
const DOT = { x: (40.5 / 64) * SIZE, y: (50 / 64) * SIZE, r: (3.8 / 64) * SIZE }; // the orange dot

// Whether the opening is over, for the first slides under it, which wait to start their own animation
let over = false;
const watching = new Set<() => void>();
function end() {
  over = true;
  watching.forEach((w) => w());
}
export function useOpened(): boolean {
  return useSyncExternalStore(
    (w) => {
      watching.add(w);
      return () => watching.delete(w);
    },
    () => over,
  );
}

const ease = (value: Animated.Value, toValue: number, duration: number, easing = Easing.out(Easing.cubic)) =>
  Animated.timing(value, { toValue, duration, easing, useNativeDriver: true });

// The opening: once the app is ready, the globe tips its tinfoil hat, its dot sends out two rings, and the app shows
// through. For people who ask their phone for less motion, it only fades. Touches go through it to the app.
export function Splash({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const c = usePaper(); // the first slides' paper, which the phone's own opening screen shows too (app.json)
  const [tip] = useState(() => new Animated.Value(0)); // not useAnimatedValue, which the web preview lacks
  const [ring1] = useState(() => new Animated.Value(0));
  const [ring2] = useState(() => new Animated.Value(0));
  const [shown] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (!ready) return;
    const runs: Animated.CompositeAnimation[] = [];
    let stopped = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((still) => {
        if (stopped) return;
        if (!still)
          runs.push(
            Animated.sequence([
              ease(tip, 1, 260),
              Animated.delay(80),
              Animated.spring(tip, { toValue: 0, stiffness: 360, damping: 16, useNativeDriver: true }),
            ]),
            Animated.sequence([Animated.delay(280), ease(ring1, 1, 600)]),
            Animated.sequence([Animated.delay(430), ease(ring2, 1, 600)]),
          );
        const out = Animated.sequence([Animated.delay(still ? 0 : 900), ease(shown, 0, 240, Easing.in(Easing.quad))]);
        runs.push(out);
        for (const run of runs) if (run !== out) run.start();
        out.start(({ finished }) => {
          if (!finished) return;
          end();
          onDone();
        });
      });
    return () => {
      stopped = true;
      for (const run of runs) run.stop();
    };
  }, [ready, onDone, tip, ring1, ring2, shown]);
  useEffect(() => end, []); // gone however it went

  return (
    <Animated.View
      testID="opening"
      onLayout={() => SplashScreen.hideAsync().catch(() => {})}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, styles.page, { backgroundColor: c.background, opacity: shown }]}
    >
      <Animated.View
        style={[
          styles.mark,
          { transform: [{ scale: shown.interpolate({ inputRange: [0, 1], outputRange: [1.08, 1] }) }] },
        ]}
      >
        <Image source={require("../../assets/splash-globe.png")} style={styles.layer} />
        {[ring1, ring2].map((ring, i) => (
          <Animated.View
            key={i}
            style={[
              styles.ring,
              {
                borderColor: c.accent,
                opacity: ring.interpolate({ inputRange: [0, 0.08, 1], outputRange: [0, 0.9, 0] }),
                transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 4.5] }) }],
              },
            ]}
          />
        ))}
        <Animated.Image
          source={require("../../assets/splash-hat.png")}
          style={[
            styles.layer,
            {
              transformOrigin: BRIM,
              transform: [
                { translateY: tip.interpolate({ inputRange: [0, 1], outputRange: [0, -20] }) },
                { rotate: tip.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-16deg"] }) },
              ],
            },
          ]}
        />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: { alignItems: "center", justifyContent: "center", pointerEvents: "none" },
  mark: { width: SIZE, height: SIZE },
  layer: { position: "absolute", width: SIZE, height: SIZE },
  ring: {
    position: "absolute",
    left: DOT.x - DOT.r,
    top: DOT.y - DOT.r,
    width: DOT.r * 2,
    height: DOT.r * 2,
    borderRadius: DOT.r,
    borderWidth: 1.2,
  },
});
