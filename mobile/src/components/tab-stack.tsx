import { Stack } from "expo-router";
import { useRef, useState, type ComponentRef } from "react";
import { Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";

import { Icon, icons } from "@/components/icon";
import { space, useColors } from "@/theme";

// iOS 26's bar stays clear over the page, and the phone frosts it once the page scrolls under it
const clear = Platform.OS === "ios" && parseInt(String(Platform.Version), 10) >= 26;

// The headers every stack shares: the phone's own, over the page's color, with the accent on iOS's buttons. Android
// keeps its own top app bar, its title and back arrow in the ink.
export function useHeader() {
  const c = useColors();
  const bar = clear ? undefined : { backgroundColor: c.background };
  return {
    headerShadowVisible: false,
    headerStyle: bar,
    headerTitleStyle: { color: c.ink },
    headerTintColor: Platform.OS === "android" ? c.ink : c.accent,
    contentStyle: { backgroundColor: c.background },
  };
}

// Each part of the app is a stack, its title at the left beside the menu's button (MenuButton), as chat apps have it
export function TabStack({ title }: { title: string }) {
  const header = useHeader();
  return (
    <Stack screenOptions={header}>
      <Stack.Screen name="index" options={{ title }} />
    </Stack>
  );
}

// Buttons at one side of a screen's header. On iOS they're the bar's own, which iOS 26 sets in glass that's light or
// dark with the phone, as its own apps have them; on Android, icon buttons in the top app bar's gray.
export type Header = {
  icon: keyof typeof icons;
  label: string;
  onPress(): void;
  testID?: string; // Android's: iOS's bar buttons take only a label
};

// What More, the last of them, offers: groups of choices, a line between each group, and what can't be undone in red
export type MenuItem = { icon: keyof typeof icons; label: string; onPress(): void; destructive?: boolean };

export function HeaderButtons({
  side = "right",
  buttons,
  menu,
}: {
  side?: "left" | "right";
  buttons: Header[];
  menu?: MenuItem[][];
}) {
  const c = useColors();
  if (Platform.OS === "ios")
    return (
      <Stack.Toolbar placement={side}>
        {buttons.map((b) => (
          <Stack.Toolbar.Button
            key={b.label}
            icon={icons[b.icon].ios}
            accessibilityLabel={b.label}
            onPress={b.onPress}
          />
        ))}
        {menu ? (
          <Stack.Toolbar.Menu icon={icons.more.ios} accessibilityLabel="More">
            {menu.map((group, i) => (
              <Stack.Toolbar.Menu key={i} inline>
                {group.map((m) => (
                  <Stack.Toolbar.MenuAction
                    key={m.label}
                    icon={icons[m.icon].ios}
                    destructive={m.destructive}
                    onPress={m.onPress}
                  >
                    {m.label}
                  </Stack.Toolbar.MenuAction>
                ))}
              </Stack.Toolbar.Menu>
            ))}
          </Stack.Toolbar.Menu>
        ) : null}
      </Stack.Toolbar>
    );
  const shown = () => (
    <View style={{ flexDirection: "row", gap: space.s }}>
      {buttons.map((b) => (
        <Pressable
          key={b.label}
          testID={b.testID}
          accessibilityRole="button"
          accessibilityLabel={b.label}
          hitSlop={space.s}
          onPress={b.onPress}
          style={{ padding: space.xs }}
        >
          <Icon name={b.icon} color={c.mute} size={24} />
        </Pressable>
      ))}
      {menu ? <More menu={menu} /> : null}
    </View>
  );
  return <Stack.Screen options={side === "left" ? { headerLeft: shown } : { headerRight: shown }} />;
}

// One button at the right of a screen's header
export function HeaderButton(b: Header) {
  return <HeaderButtons buttons={[b]} />;
}

// Android's More: Material's menu, opening under its button, which a tap anywhere else or Back closes
function More({ menu }: { menu: MenuItem[][] }) {
  const c = useColors();
  const button = useRef<ComponentRef<typeof View>>(null);
  const { width } = useWindowDimensions();
  const [at, setAt] = useState<{ top: number; right: number }>();
  const close = () => setAt(undefined);
  return (
    <>
      <Pressable
        ref={button}
        testID="more"
        accessibilityRole="button"
        accessibilityLabel="More"
        hitSlop={space.s}
        onPress={() =>
          button.current?.measureInWindow((x, y, w, h) =>
            setAt({ top: y + h, right: Math.max(space.s, width - x - w) }),
          )
        }
        style={{ padding: space.xs }}
      >
        <Icon name="more" color={c.mute} size={24} />
      </Pressable>
      <Modal visible={!!at} transparent statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
        <Pressable accessibilityLabel="Close the menu" style={StyleSheet.absoluteFill} onPress={close} />
        <View
          accessibilityRole="menu"
          style={[styles.menu, { top: at?.top, right: at?.right, backgroundColor: c.cell }]}
        >
          {menu.map((group, i) => (
            <View key={i} style={i ? [styles.group, { borderTopColor: c.line }] : undefined}>
              {group.map((m) => (
                <Pressable
                  key={m.label}
                  accessibilityRole="menuitem"
                  android_ripple={{ color: c.pressed }}
                  onPress={() => {
                    close();
                    m.onPress();
                  }}
                  style={styles.item}
                >
                  <Icon name={m.icon} color={m.destructive ? c.danger : c.ink} size={22} />
                  <Text style={[styles.itemText, { color: m.destructive ? c.danger : c.ink }]}>{m.label}</Text>
                </Pressable>
              ))}
            </View>
          ))}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  menu: {
    position: "absolute",
    minWidth: 200,
    maxWidth: 280,
    borderRadius: 16,
    paddingVertical: space.xs,
    elevation: 3,
  },
  group: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: space.xs, paddingTop: space.xs },
  item: { flexDirection: "row", alignItems: "center", gap: space.m, minHeight: 48, paddingHorizontal: space.m },
  itemText: { fontSize: 16 },
});
