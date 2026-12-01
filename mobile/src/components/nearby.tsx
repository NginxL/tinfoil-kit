// After someone picks where they live, the places beside it that its map can take in too, each a switch with what it
// adds: their streets, with directions and search across the border. It sits at the bottom of a phone, and in the
// middle of an iPad, as the permission pop-ups do.
import { useState } from "react";
import { Modal, Platform, ScrollView, StyleSheet, Switch, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/button";
import { size } from "@/kit/format";
import { addedBytes } from "@/kit/guide";
import { partsOf, place, shortName, together, type Place } from "@/kit/places";
import { space, useColors } from "@/theme";

const NOUN: Record<string, string> = { us: "states", de: "states", ca: "provinces" };

// The place picked, with places beside it: onPick has it with those switched on, or alone after Not now. now is the
// map the phone has or is getting: when it's of this place, its places beside it start switched on, and Done keeps
// what's switched on, which is no change unless a switch moved.
export function NearbyPopUp({
  id,
  now,
  onPick,
  onCancel,
}: {
  id?: string;
  now?: string;
  onPick(id: string): void;
  onCancel(): void;
}) {
  const insets = useSafeAreaInsets();
  const wide = useWindowDimensions().width >= 600;
  const p = id ? place(id) : undefined;
  return (
    <Modal
      visible={!!p}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onCancel}
    >
      <View style={[styles.backdrop, wide ? styles.middle : { paddingBottom: insets.bottom + space.s }]}>
        {p ? <Card key={p.id} p={p} now={now} wide={wide} onPick={onPick} /> : null}
      </View>
    </Modal>
  );
}

function Card({ p, now, wide, onPick }: { p: Place; now?: string; wide: boolean; onPick(id: string): void }) {
  const c = useColors();
  const height = useWindowDimensions().height;
  const yours = !!now && partsOf(now)[0] === p.id;
  const [on, setOn] = useState(() => (yours ? partsOf(now).slice(1) : []));
  const nearby = p.near.map((n) => place(n)).filter((n) => !!n);
  const noun = NOUN[p.country] ?? "places";
  return (
    <View
      testID="nearby"
      accessibilityViewIsModal
      style={[styles.card, wide && styles.wide, { backgroundColor: c.cell, maxHeight: height * 0.8 }]}
    >
      <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
        {yours ? `${noun[0].toUpperCase()}${noun.slice(1)} nearby` : `Add ${noun} nearby?`}
      </Text>
      <Text style={[styles.text, { color: c.mute }]}>
        Your map can have their streets too, with directions and search across the border.
      </Text>
      <ScrollView style={styles.list} alwaysBounceVertical={false}>
        {nearby.map((n, i) => (
          <View key={n.id} style={[styles.row, i > 0 && { borderTopColor: c.line, borderTopWidth: hairline }]}>
            <View style={styles.words}>
              <Text style={[styles.name, { color: c.ink }]}>{shortName(n)}</Text>
              <Text style={[styles.size, { color: c.mute }]}>{size(addedBytes(n))}</Text>
            </View>
            <Switch
              testID={`nearby-${n.id}`}
              accessibilityLabel={shortName(n)}
              value={on.includes(n.id)}
              onValueChange={(v) => setOn((o) => (v ? [...o, n.id] : o.filter((x) => x !== n.id)))}
              trackColor={{ true: c.accent }}
            />
          </View>
        ))}
      </ScrollView>
      <View style={styles.buttons}>
        {yours ? (
          <Button title="Done" testID="nearby-done" onPress={() => onPick(together(p.id, on))} />
        ) : (
          <>
            <Button
              title="Add"
              testID="nearby-add"
              dim={!on.length}
              onPress={on.length ? () => onPick(together(p.id, on)) : undefined}
            />
            <Button title="Not now" plain testID="nearby-not-now" onPress={() => onPick(p.id)} />
          </>
        )}
      </View>
    </View>
  );
}

const CARD = Platform.OS === "android" ? 28 : 32;
const hairline = StyleSheet.hairlineWidth;

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: "flex-end", paddingHorizontal: space.s, backgroundColor: "#00000066" },
  middle: { justifyContent: "center", alignItems: "center" },
  card: { borderRadius: CARD, borderCurve: "continuous", padding: space.xl },
  wide: { width: "100%", maxWidth: 420 },
  title: { fontSize: 22, fontWeight: "700", textAlign: "center" },
  text: { fontSize: 16, lineHeight: 22, textAlign: "center", marginTop: space.s },
  list: { marginTop: space.l, flexGrow: 0 },
  row: { flexDirection: "row", alignItems: "center", gap: space.m, paddingVertical: space.s, minHeight: 52 },
  words: { flex: 1 },
  name: { fontSize: 17 },
  size: { fontSize: 15, marginTop: 2 },
  buttons: { marginTop: space.xl, gap: space.s },
});
