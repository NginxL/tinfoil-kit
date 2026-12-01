import { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";

import { useColors, usePaper, useStill } from "@/theme";

const STRIPE = 14; // one light stripe and one gap, on the first slides

// A download's gauge, thin, as the phone's own. It fills smoothly; without a number yet (starting, checking), a short
// bar runs along it, so a download that's on its way still looks alive. It stands still for people who ask their phone
// for less motion. With no internet it's gray: paused until it's back. On the first slides it's the manual's: outlined
// in ink, with stripes that run along it while bytes come in.
export function Progress({
  value,
  moving,
  paused,
  inked,
}: {
  value?: number;
  moving: boolean;
  paused?: boolean;
  inked?: boolean;
}) {
  const c = useColors();
  const p = usePaper();
  const still = useStill();
  const [fill] = useState(() => new Animated.Value(value ?? 100)); // not useAnimatedValue, which the web preview lacks
  const [run] = useState(() => new Animated.Value(0));
  const [width, setWidth] = useState(0);
  const unknown = value === undefined;

  // A download's gauge fills by the phone's own animation, as it moves every second; the slides' one sets its width,
  // which only the app can animate
  useEffect(() => {
    const filling = Animated.timing(fill, {
      toValue: value ?? 100,
      duration: 600,
      easing: Easing.out(Easing.quad),
      useNativeDriver: !inked,
    });
    filling.start();
    return () => filling.stop();
  }, [fill, value, inked]);

  // The stripes run while it moves; the short bar runs only while there's no number
  const runs = moving && !paused && !still && (inked || unknown);
  useEffect(() => {
    if (!runs) {
      run.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(run, {
        toValue: 1,
        duration: inked ? 700 : 1100,
        easing: inked ? Easing.linear : Easing.inOut(Easing.quad),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [run, runs, inked]);

  const a11y = {
    accessible: true,
    accessibilityRole: "progressbar" as const,
    accessibilityValue: unknown ? undefined : { min: 0, max: 100, now: value },
    onLayout: (e: { nativeEvent: { layout: { width: number } } }) => setWidth(e.nativeEvent.layout.width),
  };

  if (inked) {
    const stripes = Math.ceil(width / STRIPE) + 2;
    return (
      <View {...a11y} style={[styles.inkedTrack, { borderColor: p.edge, backgroundColor: p.background }]}>
        <Animated.View
          style={[
            styles.inkedFill,
            {
              backgroundColor: paused ? p.paused : unknown ? p.line : p.accent,
              width: fill.interpolate({ inputRange: [0, 100], outputRange: ["0%", "100%"] }),
            },
          ]}
        >
          <Animated.View
            style={[
              styles.stripes,
              { transform: [{ translateX: run.interpolate({ inputRange: [0, 1], outputRange: [-STRIPE, 0] }) }] },
            ]}
          >
            {Array.from({ length: stripes }, (_, i) => (
              <View
                key={i}
                style={[styles.stripe, { backgroundColor: unknown ? p.accent : "rgba(255,255,255,0.3)" }]}
              />
            ))}
          </Animated.View>
        </Animated.View>
      </View>
    );
  }

  return (
    <View {...a11y} style={[styles.track, { backgroundColor: c.fill }]}>
      {unknown ? (
        runs ? (
          <Animated.View
            style={[
              styles.fill,
              {
                backgroundColor: c.accent,
                width: width / 3,
                transform: [{ translateX: run.interpolate({ inputRange: [0, 1], outputRange: [-width / 3, width] }) }],
              },
            ]}
          />
        ) : moving && !paused ? (
          <View style={[styles.fill, { backgroundColor: c.accent, opacity: 0.35 }]} /> // on its way, standing still
        ) : null
      ) : width ? (
        // The whole bar, slid in from the left as it fills, since the phone can animate where it is but not its width
        <Animated.View
          style={[
            styles.fill,
            {
              backgroundColor: paused ? c.paused : c.accent,
              transform: [{ translateX: fill.interpolate({ inputRange: [0, 100], outputRange: [-width, 0] }) }],
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 4, borderRadius: 2, overflow: "hidden", marginTop: 10 },
  fill: { height: "100%", borderRadius: 2 },
  inkedFill: { height: "100%", overflow: "hidden" },
  inkedTrack: { height: 10, borderWidth: 1.5, borderRadius: 2, overflow: "hidden", marginTop: 10 },
  stripes: { position: "absolute", top: -4, bottom: -4, left: 0, flexDirection: "row" },
  stripe: { width: STRIPE / 2, marginRight: STRIPE / 2, transform: [{ skewX: "-40deg" }] },
});
