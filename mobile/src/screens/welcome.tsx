import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SymbolView } from "expo-symbols";
import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/button";
import { Icon, type icons } from "@/components/icon";
import { Progress } from "@/components/progress";
import { useOpened } from "@/components/splash";
import { store } from "@/kit/store";
import { column, COLUMN, mono, page, radius, space, useColors, useLoop, usePaper, useStill } from "@/theme";

// The first run: three slides everyone swipes through. What you'd want to know when the internet goes down; getting it
// while you have internet, in orange; and all of it working once it's down, in ink. The picture above them turns from
// orange to ink as the finger moves, so the swipe is what turns the internet off. Then the download guide, over Ask.
// AGAIN: the same slides from Ask's ? button, which Done or the close button leave.
const SLIDES = [
  {
    kicker: "When the internet goes down",
    title: "Know what to do",
    lede: "Make water safe, stop bleeding, find your way home. Tinfoil Kit keeps the answers on your phone.",
  },
  {
    kicker: "While you have internet",
    title: "Get it now",
    lede: "Download the books and the map of where you live on Wi-Fi. It's free, with no account.",
  },
  {
    kicker: "When it's down",
    title: "It all still works",
    lede: "Look things up, ask a question, find your way on the map. No signal needed.",
  },
];

const fades = (x: Animated.Value, from: number, to: number) =>
  x.interpolate({ inputRange: [from, to], outputRange: [0, 1], extrapolate: "clamp" });

export function Welcome({ again = false }: { again?: boolean }) {
  const c = usePaper();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const still = useStill();
  const opened = useOpened();
  const [x] = useState(() => new Animated.Value(0)); // how far the slides have moved, in points
  const [shown, setShown] = useState(0); // the slide most in view
  const slides = useRef<ScrollViewInstance>(null);
  const aim = useRef(0); // the slide the last tap on Next went for, so a quick second tap goes one further
  const panel = Math.round(height * 0.47);
  // On an iPad the slides' pictures and words sit in a column down the middle, as the app's screens do
  const wide = Math.min(width, COLUMN);
  const side = Math.max(28, (width - COLUMN) / 2 + 28);
  const picture = { x, width, wide, top: insets.top, area: panel - insets.top, still };

  const last = SLIDES.length - 1;
  const at = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    Math.min(last, Math.max(0, Math.round(e.nativeEvent.contentOffset.x / width)));
  const onScroll = Animated.event([{ nativeEvent: { contentOffset: { x } } }], {
    useNativeDriver: true,
    listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => setShown(at(e)),
  });
  const next = () => {
    if (shown === last) return again ? router.back() : store.welcome([]);
    aim.current = Math.min(last, Math.max(aim.current, shown) + 1);
    slides.current?.scrollTo({ x: aim.current * width });
  };

  return (
    <View style={[styles.screen, { backgroundColor: c.background }]}>
      <StatusBar style={shown === last ? "light" : "auto"} />
      <View style={[styles.panel, { height: panel, borderBottomColor: c.edge }]}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: c.panel }]} />
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.accent, opacity: fades(x, 0, width) }]} />
        <Animated.View
          style={[StyleSheet.absoluteFill, { backgroundColor: c.night, opacity: fades(x, width, 2 * width) }]}
        />
      </View>
      <Animated.ScrollView
        ref={slides}
        testID="intro"
        horizontal
        pagingEnabled
        bounces={false}
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        onMomentumScrollEnd={(e) => (aim.current = at(e))} // where a swipe left it
        scrollEventThrottle={16}
        style={StyleSheet.absoluteFill}
      >
        {SLIDES.map((s, i) => (
          <View
            key={s.title}
            testID={`intro-${i + 1}`}
            style={{ width }}
            accessibilityElementsHidden={i !== shown}
            importantForAccessibility={i === shown ? "auto" : "no-hide-descendants"}
          >
            <View
              style={[styles.picture, { height: panel, width: wide }]}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              {i === 0 ? <Questions {...picture} start={opened} /> : null}
              {i === 1 ? <Downloads {...picture} active={shown === 1} /> : null}
              {i === 2 ? <Answer {...picture} active={shown === 2} /> : null}
            </View>
            <Animated.View
              style={[
                styles.words,
                column,
                {
                  opacity: x.interpolate({
                    inputRange: [(i - 0.7) * width, i * width, (i + 0.7) * width],
                    outputRange: [0, 1, 0],
                    extrapolate: "clamp",
                  }),
                },
              ]}
            >
              <View style={styles.kick}>
                {i === 1 ? <Icon name="wifi" color={c.accentText} size={14} /> : null}
                {i === 2 ? <Icon name="offline" color={c.ink} size={14} /> : null}
                <Text style={[styles.kickText, { color: [c.mute, c.accentText, c.ink][i] }]}>{s.kicker}</Text>
              </View>
              <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
                {s.title}
              </Text>
              <Text style={[styles.lede, { color: c.ink }]}>{s.lede}</Text>
            </Animated.View>
          </View>
        ))}
      </Animated.ScrollView>
      <View
        style={[styles.foot, { left: side, right: side, paddingBottom: insets.bottom + space.xl }]}
        pointerEvents="box-none"
      >
        <Dots shown={shown} />
        <Button
          inked
          testID="intro-next"
          title={shown === last ? (again ? "Done" : "Get started") : "Next"}
          onPress={next}
        />
      </View>
      {again ? (
        <Pressable
          testID="intro-close"
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={space.s}
          onPress={() => router.back()}
          style={[
            styles.close,
            page(c),
            { top: insets.top + space.s, right: side - 28 + space.l, backgroundColor: c.cell },
          ]}
        >
          <Icon name="close" color={c.ink} size={16} />
        </Pressable>
      ) : null}
    </View>
  );
}

// width: the screen's, which the slides move by; wide: the column the picture is laid out in
type Picture = { x: Animated.Value; width: number; wide: number; top: number; area: number; still: boolean };

// Slide one: what people ask when the internet's down, dropping in one at a time once the opening is over, and
// drifting at their own speeds as the slide moves away
const QUESTIONS: { icon: keyof typeof icons; text: string; left: number; top: number; wide: number; tilt: number }[] = [
  { icon: "water", text: "How do I make water safe to drink?", left: 0.06, top: 0.1, wide: 0.8, tilt: -4 },
  { icon: "place", text: "Which way is home?", left: 0.16, top: 0.42, wide: 0.72, tilt: 3 },
  { icon: "aid", text: "How do I stop bleeding?", left: 0.08, top: 0.7, wide: 0.76, tilt: -2 },
];
const DRIFT = [0.45, 0.25, 0.08];

function Questions({ x, width, wide, top, area, still, start }: Picture & { start: boolean }) {
  const c = usePaper();
  const [drops] = useState(() => QUESTIONS.map(() => new Animated.Value(0)));

  useEffect(() => {
    if (!start) return;
    const run = Animated.stagger(
      160,
      drops.map((d) =>
        still
          ? Animated.timing(d, { toValue: 1, duration: 300, useNativeDriver: true })
          : Animated.spring(d, { toValue: 1, stiffness: 170, damping: 12, useNativeDriver: true }),
      ),
    );
    run.start();
    return () => run.stop();
  }, [start, still, drops]);

  return QUESTIONS.map((q, i) => {
    const d = drops[i];
    return (
      <Animated.View
        key={q.text}
        style={[
          styles.question,
          page(c),
          {
            backgroundColor: c.cell,
            left: wide * q.left,
            top: top + area * q.top,
            width: wide * q.wide,
            opacity: d.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 1, 1] }),
            transform: [
              {
                translateX: x.interpolate({
                  inputRange: [0, width],
                  outputRange: [0, width * DRIFT[i]],
                  extrapolate: "clamp",
                }),
              },
              { translateY: still ? 0 : d.interpolate({ inputRange: [0, 1], outputRange: [-70, 0] }) },
              {
                rotate: still
                  ? `${q.tilt}deg`
                  : d.interpolate({ inputRange: [0, 1], outputRange: [`${q.tilt * 4}deg`, `${q.tilt}deg`] }),
              },
            ],
          },
        ]}
      >
        <Icon name={q.icon} color={i === 0 ? c.ink : c.accent} size={22} />
        <Text style={[styles.asked, { color: c.ink }]}>“{q.text}”</Text>
      </Animated.View>
    );
  });
}

// Slide two: a phone getting the kit while there's internet. Its downloads fill one after another, as Reading's
// do, with the time left counting down, then Ready.
const GETTING = ["Water treatment", "Field medicine books", "Map of where you live"];
const LEFT = ["3 min left", "2 min left", "1 min left"];

function downloadsAt(step: number) {
  return GETTING.map((title, i) => {
    const k = step - i * 3; // each starts as the one above it finishes
    if (k < 0) return { title, value: 0, label: "Next", moving: false };
    if (k >= 3) return { title, value: 100, label: "Ready", moving: false };
    return { title, value: [34, 67, 92][k], label: LEFT[k], moving: true };
  });
}

function Downloads({ x, width, wide, top, area, still, active }: Picture & { active: boolean }) {
  const c = usePaper();
  const [step, setStep] = useState(-1);
  const [pulse] = useState(() => new Animated.Value(1));
  const phone = Math.min(wide * 0.74, 310);

  useEffect(() => {
    if (!active || still) return;
    let k = -1;
    const timer = setInterval(() => {
      k += 1;
      setStep(k);
      if (k >= 3 * GETTING.length) clearInterval(timer);
    }, 550);
    // The waves: iOS draws its own, layer by layer (below); elsewhere the symbol breathes
    const breathe = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: 700,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    if (Platform.OS !== "ios") breathe.start();
    return () => {
      clearInterval(timer);
      breathe.stop();
      pulse.setValue(1);
      setStep(-1); // from the start next time it shows
    };
  }, [active, still, pulse]);

  return (
    <>
      <Animated.View style={[styles.waves, { top: top + area * 0.02, opacity: pulse }]}>
        <SymbolView
          name="wifi"
          tintColor={c.cell}
          size={Math.round(area * 0.2)}
          animationSpec={
            active && !still
              ? { variableAnimationSpec: { iterative: true, reversing: true }, repeating: true, speed: 0.7 }
              : undefined
          }
        />
      </Animated.View>
      <Animated.View
        style={[
          styles.phone,
          {
            left: (wide - phone) / 2,
            top: top + area * 0.3,
            width: phone,
            borderColor: c.ink,
            backgroundColor: c.background,
            transform: [
              {
                translateY: x.interpolate({
                  inputRange: [0, width, 2 * width],
                  outputRange: [still ? 0 : area * 0.4, 0, still ? 0 : area * 0.25],
                  extrapolate: "clamp",
                }),
              },
            ],
          },
        ]}
      >
        <View style={[styles.speaker, { backgroundColor: c.ink }]} />
        {downloadsAt(still ? 4 : step).map((d) => (
          <View key={d.title} style={[styles.getting, page(c), { backgroundColor: c.cell }]}>
            <View style={styles.gettingTop}>
              <Text numberOfLines={1} style={[styles.gettingTitle, { color: c.ink }]}>
                {d.title}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.gettingLabel, { color: d.label === "Ready" ? c.accentText : c.mute }]}
              >
                {d.label}
              </Text>
            </View>
            <Progress inked value={d.value} moving={d.moving} />
          </View>
        ))}
      </Animated.View>
    </>
  );
}

// Slide three: no signal, and the question from slide one answered from a book on the phone. The wifi is struck out
// as the finger brings the slide in; the question types itself, then the answer comes up.
const QUESTION = "“How do I make water safe to drink?”";

function Answer({ x, width, top, area, still, active }: Picture & { active: boolean }) {
  const c = usePaper();
  const [typed, setTyped] = useState(0);
  const [rise] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!active || still) return;
    let n = 0;
    let up: Animated.CompositeAnimation | undefined;
    const timer = setInterval(() => {
      n += 1;
      setTyped(n);
      if (n < QUESTION.length) return;
      clearInterval(timer);
      up = Animated.spring(rise, { toValue: 1, stiffness: 150, damping: 14, useNativeDriver: true });
      up.start();
    }, 30);
    return () => {
      clearInterval(timer);
      up?.stop();
      rise.setValue(0);
      setTyped(0);
    };
  }, [active, still, rise]);

  const n = still ? QUESTION.length : typed;
  return (
    <View style={[styles.answerArea, { height: top + area, paddingTop: top }]}>
      <View style={styles.kick}>
        <View>
          <Icon name="wifi" color={c.nightMute} size={14} />
          <Animated.View
            style={[
              styles.strike,
              {
                backgroundColor: c.accent,
                transform: [{ rotate: "45deg" }, { scaleX: fades(x, 1.3 * width, 1.9 * width) }],
              },
            ]}
          />
        </View>
        <Text style={[styles.kickText, { color: c.nightMute }]}>No signal</Text>
      </View>
      <Text style={[styles.heard, { color: c.onNight }]}>
        {QUESTION.slice(0, n)}
        <Text style={styles.unsaid}>{QUESTION.slice(n)}</Text>
      </Text>
      <Animated.View
        style={[
          styles.answer,
          {
            backgroundColor: c.cell,
            boxShadow: `4px 4px 0px ${c.accent}`,
            opacity: still ? 1 : rise.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
            transform: [{ translateY: still ? 0 : rise.interpolate({ inputRange: [0, 1], outputRange: [28, 0] }) }],
          },
        ]}
      >
        <View style={styles.kick}>
          <Icon name="book" color={c.mute} size={13} />
          <Text style={[styles.source, { color: c.mute }]}>Water treatment · on this phone</Text>
        </View>
        <Text style={[styles.said, { color: c.ink }]}>
          Bring it to a rolling boil for one minute, then let it cool.
        </Text>
      </Animated.View>
    </View>
  );
}

// Which slide is showing: a bar for it, an outline for each of the others
function Dots({ shown }: { shown: number }) {
  const c = usePaper();
  const [at] = useState(() => SLIDES.map((_, i) => new Animated.Value(i === 0 ? 1 : 0)));
  useEffect(() => {
    const run = Animated.parallel(
      at.map((v, i) => Animated.timing(v, { toValue: i === shown ? 1 : 0, duration: 220, useNativeDriver: false })),
    );
    run.start();
    return () => run.stop();
  }, [shown, at]);
  return (
    <View style={styles.dots}>
      {at.map((v, i) => (
        <Animated.View
          key={i}
          style={[
            styles.dot,
            {
              borderColor: c.ink,
              width: v.interpolate({ inputRange: [0, 1], outputRange: [8, 22] }),
              backgroundColor: v.interpolate({ inputRange: [0, 1], outputRange: [c.background, c.ink] }),
            },
          ]}
        />
      ))}
    </View>
  );
}

// The guide's card, once the guide's put off: the slide before it, in small, on its orange. While it shows, the
// essentials come in one after another, again and again
export function GetReady({ onChoose, onAll }: { onChoose(): void; onAll(): void }) {
  const c = useColors();
  const still = useStill();
  return (
    <View testID="ready-card" style={[styles.card, { backgroundColor: c.accent }]}>
      <View style={styles.art} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Coming still={still} />
      </View>
      <View style={styles.cardWords}>
        <View style={styles.kick}>
          <Icon name="wifi" color={c.onAccent} size={14} />
          <Text style={[styles.kickText, { color: c.onAccent }]}>While you have internet</Text>
        </View>
        <Text accessibilityRole="header" style={[styles.cardTitle, { color: c.onAccent }]}>
          Get your phone ready
        </Text>
        <Text style={[styles.cardText, { color: c.onAccent }]}>
          Choose where you live and what to download. The essentials and your map take 4 to 10 GB.
        </Text>
        <View style={styles.cardButtons}>
          <Pressable
            testID="open-guide"
            accessibilityRole="button"
            onPress={onChoose}
            style={({ pressed }) => [styles.onOrange, { backgroundColor: c.onAccent, opacity: pressed ? 0.85 : 1 }]}
          >
            <Text style={[styles.onOrangeText, { color: c.accent }]}>Choose what to download</Text>
          </Pressable>
          <Pressable
            testID="see-all"
            accessibilityRole="button"
            onPress={onAll}
            style={({ pressed }) => [styles.quiet, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Text style={[styles.quietText, { color: c.onAccent }]}>See all downloads</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

// The rows' steps, as on the slide: each fills as the one above it finishes, then all three wait, ready, and start over
function useSteps(still: boolean) {
  const [step, setStep] = useState(-1);
  useEffect(() => {
    if (still) return;
    let k = -1;
    const timer = setInterval(() => {
      k = (k + 1) % (3 * GETTING.length + 6);
      setStep(k);
    }, 550);
    return () => clearInterval(timer);
  }, [still]);
  return still ? 4 : Math.min(step, 3 * GETTING.length);
}

// The slide's phone, smaller, getting the essentials under the Wi-Fi, in the phone's own colors
function Coming({ still }: { still: boolean }) {
  const c = useColors();
  const step = useSteps(still);
  const t = useLoop(1600, still);
  return (
    <>
      <Animated.View
        style={[styles.cardWaves, { opacity: t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 0.35, 1] }) }]}
      >
        <Icon name="wifi" color={c.onAccent} size={34} />
      </Animated.View>
      <View style={[styles.cardPhone, { borderColor: c.onAccent, backgroundColor: c.background }]}>
        <View style={[styles.cardSpeaker, { backgroundColor: c.mute }]} />
        {downloadsAt(step).map((d) => (
          <View key={d.title} style={[styles.cardRow, { backgroundColor: c.cell }]}>
            <View style={styles.gettingTop}>
              <Text numberOfLines={1} style={[styles.cardRowTitle, { color: c.ink }]}>
                {d.title}
              </Text>
              <Text numberOfLines={1} style={[styles.cardRowLabel, { color: d.label === "Ready" ? c.accent : c.mute }]}>
                {d.label}
              </Text>
            </View>
            <Progress value={d.value} moving={d.moving} />
          </View>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  panel: { position: "absolute", top: 0, left: 0, right: 0, borderBottomWidth: 1.5 },
  picture: { overflow: "hidden", alignSelf: "center" },
  words: { paddingHorizontal: 28, paddingTop: 30 },
  kick: { flexDirection: "row", alignItems: "center", gap: space.s },
  kickText: { fontFamily: mono, fontSize: 13, letterSpacing: 0.6 },
  title: { fontSize: 34, lineHeight: 38, fontWeight: "800", letterSpacing: -0.6, marginTop: space.m },
  lede: { fontSize: 17, lineHeight: 25, marginTop: space.m, opacity: 0.85 },
  foot: { position: "absolute", bottom: 0, gap: 22 },
  close: { position: "absolute", width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  dots: { flexDirection: "row", justifyContent: "center", gap: space.s },
  dot: { height: 8, borderRadius: 2, borderWidth: 1.5 },
  question: {
    position: "absolute",
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    paddingHorizontal: space.l,
    paddingVertical: 14,
  },
  asked: { flex: 1, fontSize: 18, lineHeight: 23, fontWeight: "700" },
  waves: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  phone: {
    position: "absolute",
    height: 420,
    borderWidth: 3,
    borderRadius: 34,
    paddingTop: 16,
    paddingHorizontal: 14,
    gap: 10,
  },
  speaker: { alignSelf: "center", width: 64, height: 7, borderRadius: 4, marginBottom: 6 },
  getting: { paddingHorizontal: 10, paddingTop: 9, paddingBottom: 10, marginRight: 2 },
  gettingTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 6 },
  gettingTitle: { flexShrink: 1, fontSize: 14, fontWeight: "700" },
  gettingLabel: { flexShrink: 0, fontFamily: mono, fontSize: 10 },
  answerArea: { paddingHorizontal: 28, justifyContent: "center" },
  strike: { position: "absolute", left: 0, top: -1, width: 20, height: 2, borderRadius: 1, transformOrigin: "left" }, // corner to corner
  heard: { fontSize: 26, lineHeight: 30, fontWeight: "800", letterSpacing: -0.3, marginTop: space.l },
  unsaid: { color: "transparent" },
  answer: {
    borderRadius: 4,
    paddingHorizontal: space.l,
    paddingVertical: 14,
    marginTop: space.xl,
    marginRight: 4,
  },
  source: { fontFamily: mono, fontSize: 12, letterSpacing: 0.3 },
  said: { fontSize: 18, lineHeight: 24, fontWeight: "600", marginTop: space.s },
  card: {
    marginHorizontal: space.l,
    marginBottom: space.xl,
    borderRadius: radius.group,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  art: { height: 176, overflow: "hidden", alignItems: "center", paddingTop: 30 },
  cardWords: { paddingHorizontal: space.l + 4, paddingTop: space.l, paddingBottom: space.l },
  cardTitle: { fontSize: 28, lineHeight: 32, fontWeight: "800", letterSpacing: -0.4, marginTop: space.s },
  cardText: { fontSize: 15, lineHeight: 21, marginTop: space.s },
  cardButtons: { marginTop: space.l + 4, gap: space.xs },
  onOrange: { borderRadius: radius.button, paddingVertical: 14, alignItems: "center" },
  onOrangeText: { fontSize: 17, fontWeight: "600" },
  quiet: { paddingVertical: 12, alignItems: "center" },
  quietText: { fontSize: 17, fontWeight: "600" },
  cardWaves: { position: "absolute", top: 40, left: "50%", marginLeft: 130 },
  cardPhone: {
    width: 232,
    height: 220,
    borderWidth: 3,
    borderRadius: 28,
    paddingTop: 10,
    paddingHorizontal: 10,
    gap: 6,
  },
  cardSpeaker: { alignSelf: "center", width: 44, height: 5, borderRadius: 3, marginBottom: 4 },
  cardRow: { paddingHorizontal: 8, paddingTop: 6, paddingBottom: 7, borderRadius: 6 },
  cardRowTitle: { flexShrink: 1, fontSize: 12, fontWeight: "700" },
  cardRowLabel: { flexShrink: 0, fontFamily: mono, fontSize: 9 },
});
