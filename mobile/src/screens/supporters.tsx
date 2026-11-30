import { router } from "expo-router";
import { useRef, useState, type ComponentRef } from "react";
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { Button } from "@/components/button";
import { Group, Prep, useOffline } from "@/components/group";
import { COHORTS, cohortOf, inCohort, LIMITS, mine, open, sendCard, supporters, type Cohort } from "@/kit/backers";
import { useFakes } from "@/kit/qa";
import { useKit, type Backer } from "@/kit/store";
import type { Supporter } from "@/kit/supporters";
import { column, space, useColors } from "@/theme";

const android = Platform.OS === "android";

// "December 1, 2026", from 2026-12-01: the day it says, wherever the phone is
export function day(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

const AVATAR = { big: 72, medium: 48, small: 32 };
const sizeOf = (n: number) => (n <= 10 ? "big" : n <= 100 ? "medium" : "small");

// One backer's spot, bigger the earlier they backed: the First 10's on orange with their message in full, the First
// 100's smaller, and everyone after in a line or two
export function Spot({ s, you, testID }: { s: Supporter; you?: boolean; testID?: string }) {
  const c = useColors();
  const size = sizeOf(s.n);
  const px = AVATAR[size];
  const cohort = cohortOf(s.n).title;
  const kicker = [`No. ${s.n}`, size === "big" && cohort, you && "You"].filter(Boolean).join(" · ");
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={`${s.name}, backer number ${s.n}, ${cohort}${you ? ", you" : ""}, backed ${day(s.date)}. ${s.message ?? ""}`}
      style={[styles.spot, size === "big" && { backgroundColor: c.tint, paddingVertical: space.l }]}
    >
      <View style={styles.spotTop}>
        <Image
          source={s.avatar}
          accessibilityIgnoresInvertColors
          style={[
            { width: px, height: px, borderRadius: px / 2 },
            (size === "big" || you) && { borderWidth: size === "big" ? 3 : 2, borderColor: c.accent },
          ]}
        />
        <View style={styles.words}>
          <Text style={[styles.kicker, { color: c.accent }]}>{kicker}</Text>
          <Text style={[styles[size], { color: c.ink }]} numberOfLines={2}>
            {s.name}
          </Text>
          {size === "small" ? null : <Text style={[styles.date, { color: c.mute }]}>{`Backed ${day(s.date)}`}</Text>}
        </View>
      </View>
      {s.message ? (
        <Text
          style={[size === "big" ? styles.bigMessage : styles.message, { color: size === "big" ? c.ink : c.mute }]}
          numberOfLines={size === "small" ? 2 : undefined}
        >
          {`“${s.message}”`}
        </Text>
      ) : null}
    </View>
  );
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

// A cohort's spots, to scale, taken ones in orange: the First 10's open ones as big numbered circles, the First 100's
// as small circles, and the First 1,000's as dots
function Seats({ cohort, list }: { cohort: Cohort; list: Supporter[] }) {
  const c = useColors();
  const taken = new Set(inCohort(cohort, list).map((s) => s.n));
  const all = range(cohort.from, cohort.to);
  const left = open(cohort, list);
  const label = `${left.toLocaleString()} of ${all.length.toLocaleString()} spots open`;
  if (all.length <= 10)
    return (
      <View accessible accessibilityLabel={label} style={[styles.seats, styles.bigSeats]}>
        {all
          .filter((n) => !taken.has(n))
          .map((n) => (
            <View key={n} style={[styles.bigSeat, { borderColor: c.faint }]}>
              <Text style={[styles.bigSeatText, { color: c.mute }]}>{n}</Text>
            </View>
          ))}
      </View>
    );
  if (all.length <= 100)
    return (
      <View accessible accessibilityLabel={label} style={[styles.seats, styles.smallSeats]}>
        {all.map((n) => (
          <View
            key={n}
            style={[
              styles.smallSeat,
              taken.has(n) ? { backgroundColor: c.accent, borderColor: c.accent } : { borderColor: c.faint },
            ]}
          />
        ))}
      </View>
    );
  // Runs of taken and open dots, as numbers mostly fill in order
  const runs: { taken: boolean; count: number }[] = [];
  for (const n of all) {
    const last = runs[runs.length - 1];
    if (last && last.taken === taken.has(n)) last.count++;
    else runs.push({ taken: taken.has(n), count: 1 });
  }
  return (
    <View accessible accessibilityLabel={label} style={styles.seats}>
      <Text style={[styles.dots, { color: c.faint }]}>
        {runs.map((r, i) => (
          <Text key={i} style={r.taken ? { color: c.accent } : undefined}>
            {(r.taken ? "● " : "○ ").repeat(r.count)}
          </Text>
        ))}
      </Text>
    </View>
  );
}

function Section({ cohort, list, you }: { cohort: Cohort; list: Supporter[]; you?: number }) {
  const people = inCohort(cohort, list);
  const finite = cohort.to !== Infinity;
  if (!finite && !people.length) return null;
  const left = finite ? open(cohort, list) : 0;
  const footer = !finite
    ? "Everyone who backed after the first 1,000."
    : `Backers ${cohort.from.toLocaleString()} to ${cohort.to.toLocaleString()}. ${
        left ? `${left.toLocaleString()} ${left === 1 ? "spot" : "spots"} open.` : "Every spot is taken."
      }`;
  return (
    <View testID={`cohort-${cohort.from}`}>
      <Group label={cohort.title} big footer={footer}>
        {people.map((s) => (
          <Spot key={s.n} s={s} you={s.n === you} />
        ))}
        {left ? <Seats cohort={cohort} list={list} /> : null}
      </Group>
    </View>
  );
}

// Where this phone's backer stands: not yet one, one whose spot is on its way, or one with a spot
function Standing({ backer, spot }: { backer?: Backer; spot?: Supporter }) {
  const offline = useOffline();
  if (spot)
    return (
      <Prep
        testID="your-standing"
        title={`You're backer No. ${spot.n}`}
        text={`In the ${cohortOf(spot.n).title}, here for good. Thank you for backing Tinfoil Kit.`}
      />
    );
  if (backer)
    return (
      <Prep
        testID="your-standing"
        title="You're a founding backer"
        text={
          backer.sent
            ? "Your spot shows here once a version of the app has it."
            : "Tell us what to put on your spot: a name, an idea for your avatar and a message."
        }
      >
        <Button
          testID="your-spot"
          plain={!!backer.sent}
          title={backer.sent ? "Change what you sent" : "Finish your spot"}
          onPress={() => router.push("/backer")}
        />
      </Prep>
    );
  if (offline) return null;
  return (
    <Prep
      testID="your-standing"
      title="Become a founding backer"
      text="Your name, an avatar made from your idea and a message of your own, here for good."
    >
      <Button
        testID="become-from-supporters"
        title="See how"
        onPress={() => router.push({ pathname: "/support", params: { from: "supporters" } })}
      />
    </Prep>
  );
}

// Supporters: everyone who backed Tinfoil Kit early, in cohorts that shrink each spot as they grow, with the spots
// still open
export function Supporters() {
  const c = useColors();
  const { backer } = useKit();
  const list = supporters(useFakes());
  const spot = mine(list, backer?.key);
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[column, styles.page]}>
      <Text style={[styles.lede, { color: c.mute }]}>
        Everyone who backed Tinfoil Kit early, here for good. The earlier the backer, the bigger the spot.
      </Text>
      <Standing backer={backer} spot={spot} />
      {COHORTS.map((cohort) => (
        <Section key={cohort.from} cohort={cohort} list={list} you={spot?.n} />
      ))}
      <Text style={[styles.foot, { color: c.mute }]}>
        Spots go in the order people back. A new backer shows here once a version of the app has them.
      </Text>
    </ScrollView>
  );
}

const NOTE =
  "What you send goes into the app and its public code for good, once a person has checked it, and a change reaches " +
  "later versions only. The store's receipt goes with it, to show the spot is yours: the day you bought and, from " +
  "Apple, your country and the price. No email, no account.";

// Your spot: what a backer would like on it, each part optional, sent with the store's receipt
export function YourSpot() {
  const c = useColors();
  const { backer } = useKit();
  const [name, setName] = useState(backer?.card?.name ?? "");
  const [idea, setIdea] = useState(backer?.card?.idea ?? "");
  const [message, setMessage] = useState(backer?.card?.message ?? "");
  const page = useRef<ComponentRef<typeof View>>(null);
  const [top, setTop] = useState(0); // where the page starts on the screen
  if (!backer) return null;
  const field = [styles.input, { color: c.ink }];
  function send() {
    sendCard({ name, idea, message });
    router.back();
  }
  return (
    // iOS's scroll view keeps a field clear of the keyboard by itself. Android's doesn't, as the app runs edge to edge
    // there, so the page pads itself up by as much as the keyboard covers, measured from where the page starts.
    <View ref={page} onLayout={() => page.current?.measureInWindow((x, y) => setTop(y))} style={styles.fill}>
      <KeyboardAvoidingView
        style={styles.fill}
        behavior="padding"
        enabled={Platform.OS === "android"}
        keyboardVerticalOffset={top}
      >
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={[column, styles.page]}
        >
          <View style={styles.top}>
            <Text testID="your-spot-title" accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
              {backer.sent ? "Your spot" : "Thank you!"}
            </Text>
            <Text style={[styles.topLede, { color: c.mute }]}>
              Tell us what to put on your spot on the Supporters page. Each part is optional.
            </Text>
          </View>
          <Group label="Name to show" footer="A nickname is fine. Left empty, your spot says “A founding backer”.">
            <TextInput
              testID="card-name"
              value={name}
              onChangeText={setName}
              maxLength={LIMITS.name}
              placeholder="Your name or a nickname"
              placeholderTextColor={c.mute}
              autoComplete="off"
              textContentType="none"
              style={field}
            />
          </Group>
          <Group
            label="Avatar idea"
            footer="We make your avatar from this in Tinfoil Kit's own style. No real people, brands or characters."
          >
            <TextInput
              testID="card-idea"
              value={idea}
              onChangeText={setIdea}
              maxLength={LIMITS.idea}
              multiline
              placeholder="A lighthouse in a storm"
              placeholderTextColor={c.mute}
              style={[field, styles.many]}
            />
          </Group>
          <Group label="Message" footer={`${message.length} of ${LIMITS.message} characters. No links.`}>
            <TextInput
              testID="card-message"
              value={message}
              onChangeText={setMessage}
              maxLength={LIMITS.message}
              multiline
              placeholder="A few words for everyone who opens Tinfoil Kit"
              placeholderTextColor={c.mute}
              style={[field, styles.many]}
            />
          </Group>
          <Text style={[styles.note, { color: c.mute }]}>{NOTE}</Text>
          <View style={styles.buttons}>
            <Button testID="send-card" title={backer.sent ? "Send changes" : "Send"} onPress={send} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { paddingTop: space.s, paddingBottom: space.xl },
  lede: { fontSize: 15, lineHeight: 21, marginHorizontal: space.l * 2, marginBottom: space.l },
  foot: { fontSize: 13, lineHeight: 18, marginHorizontal: space.l * 2 },
  spot: { paddingHorizontal: space.l, paddingVertical: space.m, gap: space.s },
  spotTop: { flexDirection: "row", alignItems: "center", gap: space.m },
  words: { flex: 1 },
  kicker: { fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] },
  big: { fontSize: 20, fontWeight: android ? "500" : "700", marginTop: 2 },
  medium: { fontSize: android ? 16 : 17, fontWeight: "600", marginTop: 1 },
  small: { fontSize: 15, fontWeight: "500" },
  date: { fontSize: 13, marginTop: 2 },
  bigMessage: { fontSize: 17, lineHeight: 23 },
  message: { fontSize: android ? 14 : 15, lineHeight: 20 },
  seats: { paddingHorizontal: space.l, paddingVertical: space.m },
  bigSeats: { flexDirection: "row", flexWrap: "wrap", gap: space.m },
  bigSeat: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  bigSeatText: { fontSize: 17, fontWeight: "600", fontVariant: ["tabular-nums"] },
  smallSeats: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  smallSeat: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5 },
  dots: { fontSize: 9, lineHeight: 13, letterSpacing: 1 },
  top: { alignItems: "center", marginHorizontal: space.xl, marginTop: space.s, marginBottom: space.xl },
  title: { fontSize: 26, fontWeight: android ? "400" : "700", textAlign: "center" },
  topLede: { fontSize: 16, lineHeight: 22, marginTop: space.s, textAlign: "center" },
  input: { fontSize: 17, padding: space.l, paddingVertical: space.m },
  many: { minHeight: 88, textAlignVertical: "top" },
  note: { fontSize: 13, lineHeight: 18, marginHorizontal: space.l * 2, marginBottom: space.l },
  buttons: { marginHorizontal: space.l },
});
