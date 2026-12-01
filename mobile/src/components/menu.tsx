// The app's menu, as chat apps have it: the map, the books and downloads on the phone and the chats before, with
// Settings and New chat at the bottom. On a phone it slides over the screen from the button at the top left; on a
// wide screen it stays open as a column at the left.
import { router, Stack, usePathname } from "expo-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  Alert,
  Animated,
  BackHandler,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon, icons } from "@/components/icon";
import { HeaderButtons } from "@/components/tab-stack";
import { chats, openChat, useChats, useOpenChat, type Chat } from "@/kit/chats";
import { radius, space, useColors, useStill } from "@/theme";

// As wide as an iPad on its side, or a phone that unfolds: the menu has room to stay open
export const useWide = () => useWindowDimensions().width >= 900;

let shown = false;
const listeners = new Set<() => void>();
function show(on: boolean) {
  shown = on;
  listeners.forEach((l) => l());
}
export const openMenu = () => show(true);
export const closeMenu = () => show(false);
const useShown = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => shown,
  );

// At the top left of each part of the app, as chat apps have it: the menu's button, where the menu isn't a column
// already, with the part's title beside it. iOS's bar would put the title in the middle, so there the title is an item
// of its own, with no glass behind it; Android's top app bar has it at the left already.
export function MenuButton({ title }: { title: string }) {
  const wide = useWide();
  const c = useColors();
  const { width } = useWindowDimensions();
  if (Platform.OS !== "ios")
    return (
      <>
        <Stack.Screen options={{ title }} />
        {wide ? null : (
          <HeaderButtons side="left" buttons={[{ icon: "menu", label: "Menu", testID: "menu", onPress: openMenu }]} />
        )}
      </>
    );
  return (
    <>
      <Stack.Screen options={{ title, headerTitle: () => null }} />
      <Stack.Toolbar placement="left">
        {wide ? null : <Stack.Toolbar.Button icon={icons.menu.ios} accessibilityLabel="Menu" onPress={openMenu} />}
        <Stack.Toolbar.View hidesSharedBackground>
          <Text
            testID="title"
            accessibilityRole="header"
            numberOfLines={1}
            style={[styles.title, { color: c.ink, maxWidth: width - 200 }]}
          >
            {title}
          </Text>
        </Stack.Toolbar.View>
      </Stack.Toolbar>
    </>
  );
}

const DAY = 24 * 60 * 60 * 1000;

// The chats by when each was last asked in: today, yesterday, the week before, and earlier
export function grouped(all: Chat[], now = Date.now()): { label: string; chats: Chat[] }[] {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const groups = ["Today", "Yesterday", "Previous 7 days", "Earlier"].map((label) => ({ label, chats: [] as Chat[] }));
  for (const c of all)
    groups[c.updated >= today ? 0 : c.updated >= today - DAY ? 1 : c.updated >= today - 7 * DAY ? 2 : 3].chats.push(c);
  return groups.filter((g) => g.chats.length);
}

// The chats with these words in their questions or answers
export function searched(all: Chat[], typed: string): Chat[] {
  const words = typed.trim().toLowerCase();
  if (!words) return all;
  return all.filter((c) =>
    [c.title, ...c.turns.flatMap((t) => [t.question, t.answer])].some((s) => s.toLowerCase().includes(words)),
  );
}

type Part = "/" | "/map" | "/reading" | "/downloads" | "/settings";

// To a part of the app, at its top: another part is there already, as each goes back to its top when left; this one,
// from a screen inside it beside a wide screen's column, goes back to it
function go(to: Part, path: string) {
  closeMenu();
  if (`/${path.split("/")[1]}` !== to) router.navigate(to);
  else if (path !== to) router.dismissAll();
}

// A chat off the phone, once the person says so: from the menu, touching and holding it, or from More in the chat
export function deleteChat(chat: Chat, open?: string) {
  Alert.alert(`Delete "${chat.title}"?`, "It comes off this phone.", [
    { text: "Cancel", style: "cancel" },
    {
      text: "Delete",
      style: "destructive",
      onPress: () => {
        if (open === chat.id) openChat(undefined);
        chats.remove(chat.id);
      },
    },
  ]);
}

function Item({
  icon,
  title,
  chosen,
  onPress,
  onLongPress,
  testID,
}: {
  icon?: keyof typeof icons;
  title: string;
  chosen?: boolean;
  onPress(): void;
  onLongPress?(): void;
  testID: string;
}) {
  const c = useColors();
  // The one showing, as each phone marks it: iOS's sidebars in gray, Material 3's drawer on a pale orange
  const mark = Platform.OS === "android" ? c.indicator : c.fill;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: !!chosen }}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.item,
        !icon && styles.chat,
        { backgroundColor: pressed ? c.pressed : chosen ? mark : "transparent" },
      ]}
    >
      {icon ? <Icon name={icon} color={c.ink} size={20} /> : null}
      <Text style={[icon ? styles.itemText : styles.chatText, { color: c.ink }]} numberOfLines={1}>
        {title}
      </Text>
    </Pressable>
  );
}

export function Menu() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const path = usePathname();
  const part = path.split("/")[1] || "ask";
  const to = (where: Part) => go(where, path);
  const all = useChats();
  const open = useOpenChat();
  const [typed, setTyped] = useState("");
  const found = searched(all, typed);
  const bottom = Math.max(insets.bottom, space.s);
  return (
    <View style={[styles.fill, { paddingTop: insets.top + space.s }]}>
      <View style={[styles.search, { backgroundColor: c.fill }]}>
        <Icon name="search" color={c.mute} size={16} />
        <TextInput
          testID="menu-search"
          value={typed}
          onChangeText={setTyped}
          placeholder="Search chats"
          placeholderTextColor={c.mute}
          returnKeyType="search"
          clearButtonMode="while-editing"
          style={[styles.searchText, { color: c.ink }]}
        />
      </View>
      <Item testID="menu-map" icon="map" title="Map" chosen={part === "map"} onPress={() => to("/map")} />
      <Item
        testID="menu-reading"
        icon="book"
        title="Reading"
        chosen={part === "reading"}
        onPress={() => to("/reading")}
      />
      <Item
        testID="menu-downloads"
        icon="download"
        title="Downloads"
        chosen={part === "downloads"}
        onPress={() => to("/downloads")}
      />
      <ScrollView
        style={styles.fill}
        contentContainerStyle={{ paddingBottom: BUTTON + space.xl + bottom }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {found.length === 0 ? (
          <Text style={[styles.none, { color: c.mute }]}>
            {typed.trim() ? "No chats with those words." : "Your chats show here. They stay on this phone."}
          </Text>
        ) : null}
        {grouped(found).map((g) => (
          <View key={g.label}>
            <Text style={[styles.label, { color: c.mute }]}>{g.label}</Text>
            {g.chats.map((chat) => (
              <Item
                key={chat.id}
                testID={`chat-${chat.id}`}
                title={chat.title}
                chosen={part === "ask" && chat.id === open}
                onPress={() => {
                  openChat(chat.id);
                  to("/");
                }}
                onLongPress={() => deleteChat(chat, open)}
              />
            ))}
          </View>
        ))}
      </ScrollView>
      {/* As Claude's app has them, over the chats as they scroll under: Settings at the left, New chat at the right */}
      <View
        pointerEvents="box-none"
        style={[styles.bar, { paddingBottom: bottom, backgroundImage: `linear-gradient(${c.cell}00, ${c.cell} 40%)` }]}
      >
        <Pressable
          testID="menu-settings"
          accessibilityRole="button"
          accessibilityLabel="Settings"
          accessibilityState={{ selected: part === "settings" }}
          onPress={() => to("/settings")}
          style={({ pressed }) => [styles.round, { backgroundColor: pressed ? c.pressed : c.fill }]}
        >
          <Icon name="settings" color={part === "settings" ? c.accent : c.ink} size={22} />
        </Pressable>
        <Pressable
          testID="menu-new"
          accessibilityRole="button"
          onPress={() => {
            openChat(undefined);
            to("/");
          }}
          style={({ pressed }) => [styles.pill, { backgroundColor: c.accent, opacity: pressed ? 0.85 : 1 }]}
        >
          <Icon name="plus" color={c.onAccent} size={20} />
          <Text style={[styles.pillText, { color: c.onAccent }]}>New chat</Text>
        </Pressable>
      </View>
    </View>
  );
}

// On a phone: over the screen from the left, with the screen dimmed beside it. A tap there, or Back, closes it.
export function SideMenu() {
  const c = useColors();
  const on = useShown();
  const wide = useWide();
  const still = useStill();
  const { width } = useWindowDimensions();
  const across = Math.min(320, Math.round(width * 0.84));
  const [slide] = useState(() => new Animated.Value(0)); // not useAnimatedValue, which the web preview lacks
  const [gone, setGone] = useState(true); // closed all the way, once it's slid off
  useEffect(() => {
    Animated.timing(slide, {
      toValue: on ? 1 : 0,
      duration: still ? 0 : 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => finished && setGone(!on));
  }, [on, still, slide]);
  useEffect(() => {
    if (!on) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => (closeMenu(), true));
    return () => back.remove();
  }, [on]);
  useEffect(() => {
    if (wide) closeMenu(); // a column now
  }, [wide]);
  if (wide || (!on && gone)) return null;
  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
      <Animated.View style={[StyleSheet.absoluteFill, styles.dim, { opacity: slide }]}>
        <Pressable
          testID="menu-close"
          accessibilityRole="button"
          accessibilityLabel="Close the menu"
          style={StyleSheet.absoluteFill}
          onPress={closeMenu}
        />
      </Animated.View>
      <Animated.View
        style={[
          styles.drawer,
          {
            width: across,
            backgroundColor: c.cell,
            transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [-across, 0] }) }],
          },
        ]}
      >
        <Menu />
      </Animated.View>
    </View>
  );
}

// On a wide screen: a column at the left, in place of a tab bar
export function MenuColumn() {
  const c = useColors();
  return (
    <View style={[styles.column, { backgroundColor: c.cell, borderColor: c.line }]}>
      <Menu />
    </View>
  );
}

const BUTTON = 48; // Settings' and New chat's height

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: "600", paddingHorizontal: space.xs },
  fill: { flex: 1 },
  dim: { backgroundColor: "rgba(0, 0, 0, 0.32)" },
  drawer: { position: "absolute", top: 0, bottom: 0, left: 0, boxShadow: "2px 0px 16px rgba(0, 0, 0, 0.18)" },
  column: { width: 320, borderRightWidth: StyleSheet.hairlineWidth },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    marginHorizontal: space.m,
    marginBottom: space.s,
    paddingHorizontal: space.m,
    minHeight: 40,
    borderRadius: radius.field,
  },
  searchText: { flex: 1, fontSize: 17, paddingVertical: space.s },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    marginHorizontal: space.s,
    paddingHorizontal: space.m,
    minHeight: Platform.OS === "android" ? 56 : 44,
    borderRadius: radius.field,
  },
  itemText: { fontSize: 17, fontWeight: Platform.OS === "android" ? "500" : "400", flexShrink: 1 },
  chat: { minHeight: Platform.OS === "android" ? 48 : 40 },
  chatText: { fontSize: 16, flexShrink: 1 },
  label: { fontSize: 13, fontWeight: "600", marginTop: space.l, marginBottom: space.xs, marginHorizontal: space.xl },
  none: { fontSize: 15, lineHeight: 21, marginTop: space.l, marginHorizontal: space.xl },
  bar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: space.l,
    paddingTop: space.xl,
  },
  round: { width: BUTTON, height: BUTTON, borderRadius: BUTTON / 2, alignItems: "center", justifyContent: "center" },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    height: BUTTON,
    paddingLeft: space.l,
    paddingRight: space.l + 4,
    borderRadius: BUTTON / 2,
    boxShadow: "0 4px 12px rgba(0, 0, 0, 0.16)",
  },
  pillText: { fontSize: 17, fontWeight: "600" },
});
