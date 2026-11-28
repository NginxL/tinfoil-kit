// The Library in the first mock-up's other two directions, picked in the testing menu so that they can be compared on a
// phone with the one built (C, Native, inked). Once one is chosen, the others go.
import { router } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { size } from "@/kit/format";
import { percent } from "@/kit/status";
import type { Item } from "@/kit/store";
import { space, useColors } from "@/theme";

// What every look shows and does, from the Library
export type Shelf = {
  getting: [string, Item][];
  ready: [string, Item][];
  title(id: string): string;
  line(it: Item): string; // its status, as the built look says it
  open(id: string): void;
  retry(id: string): void;
  hold(id: string, it: Item): void; // touch and hold: send, remove or stop
};

const EMPTY = "Books you get in Get more show up here, ready without the internet.";
const HOLD = "Touch and hold a book to send it to another phone or remove it.";

function Bar({ value, track, fill }: { value: number; track: string; fill: string }) {
  return (
    <View style={[styles.bar, { backgroundColor: track }]}>
      <View style={{ width: `${value}%`, height: "100%", backgroundColor: fill }} />
    </View>
  );
}

// A. Manual pages: the kit page's paper, ink outlines and hard shadows, with orange labels
function Card({
  children,
  ...press
}: {
  children: ReactNode;
  testID?: string;
  onPress?(): void;
  onLongPress?(): void;
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole={press.onPress || press.onLongPress ? "button" : undefined}
      {...press}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: pressed ? c.line : c.cell, borderColor: c.ink, boxShadow: `3px 3px 0px ${c.ink}` },
      ]}
    >
      {children}
    </Pressable>
  );
}

export function ManualLibrary(s: Shelf) {
  const c = useColors();
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
      <Pressable
        accessibilityRole="search"
        onPress={() => router.navigate("/ask")}
        style={[styles.search, { borderColor: c.ink, backgroundColor: c.cell }]}
      >
        <Text style={{ color: c.mute, fontSize: 15 }}>Search everything offline</Text>
      </Pressable>
      {s.getting.map(([id, it]) => (
        <Card
          key={id}
          testID={`getting-${id}`}
          onPress={it.status === "failed" ? () => s.retry(id) : undefined}
          onLongPress={() => s.hold(id, it)}
        >
          <Text style={[styles.kick, { backgroundColor: c.accent, color: c.onAccent }]}>
            {it.status === "failed" ? "Stopped" : "Downloading"}
          </Text>
          <Text style={[styles.cardTitle, { color: c.ink }]}>{s.title(id)}</Text>
          <Text style={[styles.cardDetail, { color: c.mute }]}>{s.line(it)}</Text>
          {it.status === "downloading" ? <Bar value={percent(it)} track={c.line} fill={c.accent} /> : null}
        </Card>
      ))}
      {s.ready.map(([id, it]) => (
        <Card key={id} testID={`ready-${id}`} onPress={() => s.open(id)} onLongPress={() => s.hold(id, it)}>
          <Text style={[styles.cardTitle, { color: c.ink }]}>{s.title(id)}</Text>
          <Text style={[styles.cardDetail, { color: c.mute }]}>{s.line(it)}</Text>
        </Card>
      ))}
      {s.getting.length + s.ready.length === 0 ? (
        <Card>
          <Text style={[styles.cardTitle, { color: c.ink }]}>Nothing yet</Text>
          <Text style={[styles.cardDetail, { color: c.mute }]}>{EMPTY}</Text>
        </Card>
      ) : null}
      {s.ready.length > 0 ? <Text style={[styles.footer, { color: c.mute }]}>{HOLD}</Text> : null}
    </ScrollView>
  );
}

// B. Night ink: dark first (the testing menu turns the app dark for it), with one big orange block for what's
// downloading and a plain list of the rest
export function NightLibrary(s: Shelf) {
  const c = useColors();
  const received = s.getting.reduce((n, [, it]) => n + it.received, 0);
  const total = s.getting.reduce((n, [, it]) => n + it.total, 0);
  const one = s.getting.length === 1 ? s.getting[0] : undefined;
  const short = (it: Item) =>
    it.status === "failed"
      ? "Tap to try again"
      : it.status === "downloading" && it.total
        ? `${percent(it)}%`
        : s.line(it).split(" · ")[0];
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
      {s.getting.length > 0 ? (
        <View testID="night-now" style={[styles.big, { backgroundColor: c.accent }]}>
          <Text style={[styles.bigKick, { color: c.onAccent }]}>Downloading</Text>
          <Text style={[styles.bigTitle, { color: c.onAccent }]}>
            {one ? s.title(one[0]) : `${s.getting.length} books`}
          </Text>
          <Text style={[styles.bigDetail, { color: c.onAccent }]}>
            {one ? s.line(one[1]) : total ? `${size(received)} of ${size(total)}` : "Starting"}
          </Text>
          <Bar value={total ? Math.floor((100 * received) / total) : 0} track="rgba(0,0,0,0.2)" fill={c.onAccent} />
        </View>
      ) : null}
      {[...s.getting, ...s.ready].map(([id, it]) => (
        <Pressable
          key={id}
          testID={`${it.status === "ready" ? "ready" : "getting"}-${id}`}
          accessibilityRole="button"
          onPress={it.status === "ready" ? () => s.open(id) : it.status === "failed" ? () => s.retry(id) : undefined}
          onLongPress={() => s.hold(id, it)}
          style={({ pressed }) => [styles.line, { borderBottomColor: c.line }, pressed && { backgroundColor: c.cell }]}
        >
          <View style={[styles.dot, { backgroundColor: it.status === "ready" ? c.accent : c.line }]} />
          <Text style={[styles.lineTitle, { color: c.ink }]}>{s.title(id)}</Text>
          <Text style={[styles.lineState, { color: c.mute }]}>{short(it)}</Text>
        </Pressable>
      ))}
      {s.getting.length + s.ready.length === 0 ? (
        <View style={styles.empty}>
          <Text style={{ color: c.ink, fontSize: 16 }}>Nothing yet</Text>
          <Text style={[styles.lineState, { color: c.mute, marginTop: 2 }]}>{EMPTY}</Text>
        </View>
      ) : null}
      {s.ready.length > 0 ? <Text style={[styles.footer, { color: c.mute }]}>{HOLD}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.l, paddingBottom: space.xl },
  footer: { fontSize: 13, marginTop: space.s, marginHorizontal: space.xs, lineHeight: 18 },
  bar: { height: 6, borderRadius: 3, overflow: "hidden", marginTop: space.s },
  search: { borderWidth: 1.5, borderRadius: 4, paddingHorizontal: space.m, paddingVertical: 10, marginBottom: space.m },
  card: { borderWidth: 1.5, borderRadius: 4, padding: space.m, marginBottom: space.m, marginRight: 3 },
  kick: {
    alignSelf: "flex-start",
    fontSize: 11,
    fontWeight: "700",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 2,
    overflow: "hidden",
    marginBottom: 6,
  },
  cardTitle: { fontSize: 16, fontWeight: "700" },
  cardDetail: { fontSize: 13, marginTop: 2 },
  big: { borderRadius: 18, padding: space.l, marginBottom: space.m },
  bigKick: { fontSize: 13, fontWeight: "600" },
  bigTitle: { fontSize: 24, fontWeight: "800", marginVertical: space.xs },
  bigDetail: { fontSize: 13 },
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    paddingVertical: space.m,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dot: { width: 9, height: 9, borderRadius: 5 },
  empty: { paddingVertical: space.m },
  lineTitle: { flex: 1, fontSize: 16 },
  lineState: { fontSize: 13 },
});
