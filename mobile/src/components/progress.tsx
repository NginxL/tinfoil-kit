import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from "react-native";

import { radius, useColors } from "@/theme";

const STRIPE = 14; // one light stripe and one gap

function useStill(): boolean {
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

// A download's gauge. It fills smoothly, and stripes run along it while bytes come in, so a slow download still looks
// alive; without a number yet (starting, checking), the stripes run the whole way. They stand still while it waits,
// and for people who ask their phone for less motion.
export function Progress({ value, moving }: { value?: number; moving: boolean }) {
  const c = useColors();
  const still = useStill();
  const [fill] = useState(() => new Animated.Value(value ?? 100)); // not useAnimatedValue, which the web preview lacks
  const [run] = useState(() => new Animated.Value(0));
  const [width, setWidth] = useState(0);

  useEffect(() => {
    Animated.timing(fill, {
      toValue: value ?? 100,
      duration: 600,
      easing: Easing.out(Easing.quad),
      useNativeDriver: false,
    }).start();
  }, [fill, value]);

  useEffect(() => {
    if (!moving || still) {
      run.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(run, { toValue: 1, duration: 700, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [run, moving, still]);

  const stripes = Math.ceil(width / STRIPE) + 2;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityValue={value === undefined ? undefined : { min: 0, max: 100, now: value }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={[styles.track, { borderColor: c.edge, backgroundColor: c.background }]}
    >
      <Animated.View
        style={[
          styles.fill,
          {
            backgroundColor: value === undefined ? c.line : c.accent,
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
              style={[styles.stripe, { backgroundColor: value === undefined ? c.accent : "rgba(255,255,255,0.3)" }]}
            />
          ))}
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 10, borderWidth: 1.5, borderRadius: radius.pill, overflow: "hidden", marginTop: 10 },
  fill: { height: "100%", overflow: "hidden" },
  stripes: { position: "absolute", top: -4, bottom: -4, left: 0, flexDirection: "row" },
  stripe: { width: STRIPE / 2, marginRight: STRIPE / 2, transform: [{ skewX: "-40deg" }] },
});
