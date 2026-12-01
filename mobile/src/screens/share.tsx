import { File } from "expo-file-system";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { Stack } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, AppState, Platform, ScrollView, StyleSheet, Text, View } from "react-native";

import {
  newCode,
  phoneName as givenName,
  sharing,
  startSharing,
  stopSharing,
  type Sharing,
} from "../../modules/kit-files";
import { Group, Row } from "@/components/group";
import { QR } from "@/components/qr";
import { libraryPath } from "@/kit/downloads";
import { size } from "@/kit/format";
import { mapsPath } from "@/kit/maps";
import { allow } from "@/kit/permissions";
import { shared, type Here, type Shared } from "@/kit/share";
import { store, useKit } from "@/kit/store";
import { column, space, useColors } from "@/theme";

const LOOK = 1000; // ms between looks at how the sharing is going

// What other phones see this one as: on Android the name the person gave it, else its model; an iPhone gives apps no
// other name
function phoneName(): string {
  if (Platform.OS === "android") return givenName() || Platform.constants.Model;
  return Platform.OS === "ios" && Platform.isPad ? "iPad" : "iPhone";
}

function fileSize(path: string): number {
  try {
    const f = new File(`file://${path}`);
    return f.exists ? f.size : -1;
  } catch {
    return -1;
  }
}

const here = (): Here => ({ library: libraryPath(), maps: mapsPath(), size: fileSize });

// The code in two groups, as the kit shows its own: 4821 7736
const pretty = (code: string) => code.replace(/^(\d{4})(\d{4})$/, "$1 $2");

// This phone's books and map, for another phone on the Wi-Fi to copy: shared while this screen is open, with a code,
// over TLS with this phone's own key. Its QR code, like a kit's, names the key, so nothing else can pose as this phone.
export function Share() {
  const c = useColors();
  const items = useKit((s) => s.items);
  const map = useKit((s) => s.map);
  const shareCode = useKit((s) => s.shareCode);
  const [state, setState] = useState<Sharing>();
  const [problem, setProblem] = useState<string>();
  const name = phoneName();

  const what = useMemo(() => shared(name, { items, map }, here()), [name, items, map]);
  // as text, so sharing starts again when what's shared changes, not with each download's progress
  const options = JSON.stringify(what);

  useEffect(() => {
    if (!shareCode) store.setShareCode(newCode());
  }, [shareCode]);

  useEffect(() => {
    if (!shareCode) return;
    let gone = false;
    const { listing, files, folders } = JSON.parse(options) as Shared;
    // iOS asks about the local network the first time, after the pop-up that says why
    const allowed = allow("network");
    const start = () =>
      void allowed.then((yes) => {
        if (!yes || gone) return;
        setProblem(undefined);
        startSharing({ name, code: shareCode, listing: JSON.stringify(listing), files, folders }).catch(
          () => gone || setProblem("This phone can't share on this network. Check its Wi-Fi, then come back here."),
        );
      });
    start();
    void activateKeepAwakeAsync("share").catch(() => {});
    const look = setInterval(() => gone || setState(sharing()), LOOK);
    // iOS stops a server in the background: it stops here too, and starts again with the app
    const app = AppState.addEventListener("change", (s) => (s === "active" ? start() : stopSharing()));
    return () => {
      gone = true;
      clearInterval(look);
      app.remove();
      stopSharing();
      void deactivateKeepAwake("share").catch(() => {});
    };
  }, [shareCode, options, name]);

  const port = state?.port || 8000;
  const addresses = (state?.addresses ?? []).map((a) => (port === 8000 ? a : `${a}:${port}`));
  const link =
    shareCode && state?.on && state.pin && addresses.length
      ? `http://${addresses[0]}/?code=${shareCode}&pin=${state.pin}`
      : undefined;
  const { books, map: kitMap } = what.listing;
  const nothing = books.length === 0 && !kitMap;

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={column}>
      <Stack.Screen options={{ title: "Share with a phone" }} />
      {state?.stopped === "tries" ? (
        <Group footer="Someone typed a wrong code 10 times, so this phone stopped sharing.">
          <Row
            title="Share again, with a new code"
            testID="share-again"
            onPress={() => store.setShareCode(newCode())}
          />
        </Group>
      ) : null}
      {link ? (
        <Group
          label="QR code"
          footer="On the other phone, in Settings, tap Copy from a kit or phone, then Scan its QR code."
        >
          <View style={styles.qr}>
            <QR testID="share-qr" text={link} size={260} />
          </View>
        </Group>
      ) : null}
      <Group
        label="Code"
        footer={
          problem ??
          (link
            ? `Or pick ${name} there, or type ${addresses[0]}, then type this code.`
            : `On the other phone, in Settings, tap Copy from a kit or phone. Pick ${name}` +
              (addresses.length ? ` or type ${addresses[0]}` : "") +
              ", then type this code.")
        }
      >
        <Text testID="share-code" selectable style={[styles.code, { color: c.ink }]}>
          {shareCode ? pretty(shareCode) : ""}
        </Text>
      </Group>
      <Group
        footer={state && !addresses.length ? "Join a Wi-Fi: the other phone copies over the same one." : undefined}
      >
        <Row
          testID={state?.on ? "share-on" : undefined}
          icon="wifi"
          accent={!!state?.copying}
          title={state?.on ? `Sharing as ${name}` : "Starting…"}
          detail={
            state?.copying
              ? `Copying now: ${size(state.sent)} so far`
              : state?.sent
                ? `Copied ${size(state.sent)}`
                : addresses.join(", ") || undefined
          }
          right={!state?.on || state.copying ? <ActivityIndicator color={c.mute} /> : undefined}
        />
      </Group>
      <Group
        label="What it can copy"
        footer={
          nothing
            ? "Nothing yet: books and the map show here once they're on this phone."
            : "Keep this screen open while the other phone copies. Nothing else on this phone is shared."
        }
      >
        {books.map((b) => (
          <Row key={b.id} icon="book" title={b.title} detail={size(b.files[0].bytes)} />
        ))}
        {kitMap ? <Row icon="locate" title={kitMap.title} detail={size(kitMap.files[0].bytes)} /> : null}
      </Group>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  qr: { padding: space.l },
  code: {
    fontSize: 34,
    fontWeight: "600",
    letterSpacing: 4,
    fontVariant: ["tabular-nums"],
    textAlign: "center",
    padding: space.l,
  },
});
