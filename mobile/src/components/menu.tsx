// The app's menu, as chat apps have it: Search chats, every download and the chats before, with Support Tinfoil Kit,
// Settings and New chat at the bottom. Ask, the map and Reading are tabs at the bottom of the screen. On a phone the menu
// pushes the screen over from the left, from the button at the top left of each tab or a swipe from the left edge; on a
// wide screen it stays open as a column at the left.
import { router, Stack, usePathname } from "expo-router";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  Alert,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { Drawer } from "react-native-drawer-layout";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useOffline } from "@/components/group";
import { Icon, icons } from "@/components/icon";
import { HeaderButtons } from "@/components/tab-stack";
import { chats, openChat, useChats, useOpenChat, type Chat } from "@/kit/chats";
import { useKit } from "@/kit/store";
import { radius, space, useColors } from "@/theme";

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

type Tab = "/" | "/map" | "/reading";
type Page = "/downloads" | "/settings";

// On one of the tabs, or a page over them: Downloads, Settings, a book's page
const onTab = (path: string) => ["", "map", "reading"].includes(path.split("/")[1]);

// To a tab, from a page over the tabs too, which goes first
export function toTab(to: Tab, path = "/") {
  closeMenu();
  if (!onTab(path)) router.dismissAll();
  router.navigate(to);
}

// To a page over the tabs, at its top: in place of another page, or back to its top from a screen inside it, as a wide
// screen's column is beside them
function toPage(to: Page, path: string) {
  closeMenu();
  if (`/${path.split("/")[1]}` === to) {
    if (path !== to) router.dismissTo(to);
    return;
  }
  if (!onTab(path)) router.dismissAll();
  router.push(to);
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
  const all = useChats();
  const open = useOpenChat();
  const offline = useOffline();
  const { tipped, backer } = useKit();
  const [typed, setTyped] = useState("");
  const found = searched(all, typed);
  const bottom = Math.max(insets.bottom, space.s);
  // Until a tip or a founding backer's spot goes through, and while the store can be reached
  const support = !offline && !tipped && !backer;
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
      <Item
        testID="menu-downloads"
        icon="download"
        title="Downloads"
        chosen={part === "downloads"}
        onPress={() => toPage("/downloads", path)}
      />
      <ScrollView
        style={styles.fill}
        contentContainerStyle={{ paddingBottom: (support ? SUPPORT : 0) + BUTTON + space.xl + bottom }}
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
                  toTab("/", path);
                }}
                onLongPress={() => deleteChat(chat, open)}
              />
            ))}
          </View>
        ))}
      </ScrollView>
      {/* As Claude's app has them, over the chats as they scroll under: Settings at the left, New chat at the right,
          and Support Tinfoil Kit over them */}
      <View
        pointerEvents="box-none"
        style={[styles.bar, { paddingBottom: bottom, backgroundImage: `linear-gradient(${c.cell}00, ${c.cell} 40%)` }]}
      >
        {support ? (
          <Pressable
            testID="menu-support"
            accessibilityRole="button"
            onPress={() => {
              closeMenu();
              router.push({ pathname: "/support", params: { from: "menu" } });
            }}
            style={({ pressed }) => [styles.support, { backgroundColor: pressed ? c.pressed : c.fill }]}
          >
            <Icon name="heart" color={c.accent} size={22} />
            <View style={styles.fill}>
              <Text style={[styles.supportTitle, { color: c.ink }]}>Support Tinfoil Kit</Text>
              <Text style={[styles.supportText, { color: c.mute }]}>Free, with no ads. A tip keeps it going.</Text>
            </View>
            <Icon name="forward" color={c.mute} size={16} />
          </Pressable>
        ) : null}
        <View style={styles.buttons}>
          <Pressable
            testID="menu-settings"
            accessibilityRole="button"
            accessibilityLabel="Settings"
            accessibilityState={{ selected: part === "settings" }}
            onPress={() => toPage("/settings", path)}
            style={({ pressed }) => [styles.round, { backgroundColor: pressed ? c.pressed : c.fill }]}
          >
            <Icon name="settings" color={part === "settings" ? c.accent : c.ink} size={22} />
          </Pressable>
          <Pressable
            testID="menu-new"
            accessibilityRole="button"
            onPress={() => {
              openChat(undefined);
              toTab("/", path);
            }}
            style={({ pressed }) => [styles.pill, { backgroundColor: c.accent, opacity: pressed ? 0.85 : 1 }]}
          >
            <Icon name="plus" color={c.onAccent} size={20} />
            <Text style={[styles.pillText, { color: c.onAccent }]}>New chat</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

// Around the app once it's set up: the menu at the left. On a phone it pushes the screen over, as Claude's app does,
// from the button at the top left of each tab or a swipe from the left edge of Ask or Reading: on the map a swipe moves
// the map, and on a page over the tabs it goes back. A tap on the screen beside it, or Back, closes it. On a wide
// screen it's a column that stays.
export function Frame({ on, children }: { on: boolean; children: ReactNode }) {
  const c = useColors();
  const shown = useShown();
  const wide = useWide();
  const path = usePathname();
  const { width } = useWindowDimensions();
  const across = wide ? COLUMN : Math.min(COLUMN, Math.round(width * 0.84));
  const open = on && !wide && shown;
  useEffect(() => {
    if (!open) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => (closeMenu(), true));
    return () => back.remove();
  }, [open]);
  useEffect(() => closeMenu(), [wide, on]); // a column now, or set up just now: it starts closed
  return (
    <Drawer
      open={open}
      onOpen={openMenu}
      onClose={closeMenu}
      drawerType={on && wide ? "permanent" : "slide"}
      drawerStyle={[
        { width: across, backgroundColor: c.cell },
        on && wide ? { borderRightWidth: StyleSheet.hairlineWidth, borderColor: c.line } : null,
      ]}
      overlayStyle={styles.dim}
      overlayAccessibilityLabel="Close the menu"
      swipeEnabled={on && !wide && (path === "/" || path === "/reading")}
      renderDrawerContent={() => (on ? <Menu /> : null)}
      style={styles.fill}
    >
      {children}
    </Drawer>
  );
}

const BUTTON = 48; // Settings' and New chat's height
const SUPPORT = 72; // Support Tinfoil Kit's, with the room under it
const COLUMN = 320; // the menu's width, at most

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: "600", paddingHorizontal: space.xs },
  fill: { flex: 1 },
  dim: { backgroundColor: "rgba(0, 0, 0, 0.16)" },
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
  bar: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: space.l, paddingTop: space.xl },
  buttons: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  support: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    minHeight: SUPPORT - space.m,
    marginBottom: space.m,
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    borderRadius: radius.group,
    borderCurve: "continuous",
  },
  supportTitle: { fontSize: 16, fontWeight: "600" },
  supportText: { fontSize: 13, lineHeight: 18, marginTop: 2 },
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
