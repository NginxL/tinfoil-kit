import { useEffect, useState } from "react";
import { Animated, Easing, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Label, NoInternet, useOffline } from "@/components/group";
import { give, prices, useJar, type Given } from "@/kit/tips";
import { page, radius, space, useColors, useStill, type Colors } from "@/theme";

const STORE = Platform.OS === "ios" ? "Apple" : "Google Play";
const SIZE = 88;
const BRIM = "50.5% 48.1%"; // the middle of the hat's brim, as in the opening (splash.tsx)

// The globe from the opening, which tips its tinfoil hat when a tip goes through
function Mark({ tipped }: { tipped: boolean }) {
  const still = useStill();
  const [tip] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!tipped || still) return;
    const run = Animated.sequence([
      Animated.timing(tip, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.delay(160),
      Animated.spring(tip, { toValue: 0, stiffness: 360, damping: 16, useNativeDriver: true }),
    ]);
    run.start();
    return () => run.stop();
  }, [tipped, still, tip]);
  return (
    <View style={styles.mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Image source={require("../../assets/splash-globe.png")} style={styles.layer} />
      <Animated.Image
        source={require("../../assets/splash-hat.png")}
        style={[
          styles.layer,
          {
            transformOrigin: BRIM,
            transform: [
              { translateY: tip.interpolate({ inputRange: [0, 1], outputRange: [0, -11] }) },
              { rotate: tip.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-16deg"] }) },
            ],
          },
        ]}
      />
    </View>
  );
}

function Price({ text, c }: { text: string; c: Colors }) {
  return (
    <View
      style={[styles.price, { backgroundColor: c.accent, borderColor: c.edge, boxShadow: `2px 2px 0px ${c.shadow}` }]}
    >
      <Text style={[styles.priceText, { color: c.onAccent }]}>{text}</Text>
    </View>
  );
}

const SAY: Record<Given | "failed", [string, string] | undefined> = {
  done: ["Thank you!", "Your tip keeps Tinfoil Kit free for everyone."],
  pending: ["Thank you!", "Your tip goes through once it's approved."],
  failed: ["Tinfoil Kit is free", "That tip didn't go through. Try again in a moment."],
  cancelled: undefined,
};

// Support Tinfoil Kit: three tips, in the words of this phone's version, each through the store's own sheet
export function Support() {
  const c = useColors();
  const offline = useOffline();
  const { ids, tiers } = useJar();
  const [shown, setShown] = useState<string[] | null>(); // the prices; null: the store can't offer them
  const [busy, setBusy] = useState<string>();
  const [given, setGiven] = useState<Given | "failed">();

  const wanted = ids.join(" ");
  useEffect(() => {
    if (offline) return;
    let gone = false;
    prices(wanted.split(" ")).then(
      (p) => !gone && setShown(p ?? null),
      () => !gone && setShown(null),
    );
    return () => {
      gone = true;
    };
  }, [wanted, offline]);

  async function tip(id: string) {
    setBusy(id);
    try {
      const got = await give(id);
      if (got !== "cancelled") setGiven(got);
    } catch {
      setGiven("failed");
    } finally {
      setBusy(undefined);
    }
  }

  const [title, lede] = (given && SAY[given]) || [
    "Tinfoil Kit is free",
    "No ads, no accounts, nothing to unlock. If it's helped you, a tip keeps it going.",
  ];

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
      <NoInternet />
      <Mark tipped={given === "done" || given === "pending"} />
      <Text testID="support-title" style={[styles.title, { color: c.ink }]}>
        {title}
      </Text>
      <Text style={[styles.lede, { color: c.mute }]}>{lede}</Text>
      <Label text="Leave a tip" />
      {offline ? (
        <Text style={[styles.note, { color: c.mute }]}>Tips need the internet.</Text>
      ) : shown === null ? (
        <Text testID="tips-unavailable" style={[styles.note, { color: c.mute }]}>
          Tips can&apos;t be reached right now. Try again later.
        </Text>
      ) : (
        tiers.map((t, i) => {
          const id = ids[i];
          const price = shown?.[i];
          return (
            <Pressable
              key={id}
              testID={`tip-${i + 1}`}
              accessibilityRole="button"
              accessibilityLabel={`${t.title}, ${price ?? "loading"}. ${t.line}`}
              accessibilityState={{ disabled: !price || !!busy, busy: busy === id }}
              disabled={!price || !!busy}
              onPress={() => tip(id)}
              style={({ pressed }) => [
                styles.tier,
                page(c),
                { backgroundColor: pressed ? c.line : c.cell },
                pressed && { transform: [{ translateX: 2 }, { translateY: 2 }], boxShadow: `1px 1px 0px ${c.shadow}` },
              ]}
            >
              <View style={styles.words}>
                <Text style={[styles.tierTitle, { color: c.ink }]}>{t.title}</Text>
                <Text style={[styles.tierLine, { color: c.mute }]}>{t.line}</Text>
              </View>
              <Price text={busy === id ? "…" : (price ?? "…")} c={c} />
            </Pressable>
          );
        })
      )}
      <Text style={[styles.footer, { color: c.mute }]}>
        {`Tips go through ${STORE}, which takes the payment, so Tinfoil Kit never sees your name or card. They unlock nothing: everything stays free for everyone.`}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: space.xl },
  mark: { width: SIZE, height: SIZE, marginTop: space.s, marginBottom: space.m },
  layer: { position: "absolute", width: SIZE, height: SIZE },
  title: { fontSize: 26, fontWeight: "800", letterSpacing: -0.3 },
  lede: { fontSize: 16, lineHeight: 22, marginTop: space.s, marginBottom: space.xl },
  note: { fontSize: 15, lineHeight: 21, marginTop: space.s, marginBottom: space.m },
  tier: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    padding: space.m + 2,
    marginTop: space.s,
    marginBottom: space.s,
    marginRight: 3,
  },
  words: { flex: 1 },
  tierTitle: { fontSize: 17, fontWeight: "700" },
  tierLine: { fontSize: 14, lineHeight: 19, marginTop: 3 },
  price: { borderWidth: 1.5, borderRadius: radius.cell, paddingHorizontal: space.m, paddingVertical: 7, minWidth: 72 },
  priceText: { fontSize: 16, fontWeight: "800", textAlign: "center" },
  footer: { fontSize: 13, lineHeight: 18, marginTop: space.l, marginHorizontal: space.xs },
});
