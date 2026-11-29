// The download guide, over the chat once the first slides are done, and again from its card in the chat or Settings.
// Where you live comes first, for the map; then the essentials everyone gets, each with why it matters; then packs
// to add if there's room, each a switch with its size, opening to its books. Nothing downloads till Download.
import { router, Stack, useNavigation } from "expo-router";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { FlatList, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Button } from "@/components/button";
import { Group, NoInternet, Prep, Row } from "@/components/group";
import { aiDownload, useAI, type AI } from "@/kit/ai";
import { book, MODEL } from "@/kit/catalog";
import { size } from "@/kit/format";
import {
  bytesToGet,
  ESSENTIALS,
  mapBytes,
  owed,
  packPart,
  PACKS,
  planned,
  SPARE,
  switchPack,
  tick,
  ticked,
  topic,
  topicsOf,
  type Plan,
} from "@/kit/guide";
import { findPlaces, place, type Place } from "@/kit/places";
import { spaceLeft, useFakes } from "@/kit/qa";
import { store, useKit, type Item } from "@/kit/store";
import { column, space, useColors } from "@/theme";

type Planning = { plan: Plan; change(f: (p: Plan) => Plan): void };

const Planned = createContext<Planning | undefined>(undefined);

// The guide's choices, shared by its screens while it's open. It starts from the map on the phone, if there is one.
export function PlanProvider({ children }: { children: ReactNode }) {
  const [plan, setPlan] = useState<Plan>(() => {
    const { map, mapDownload } = store.get();
    return { place: map?.place ?? mapDownload?.place, packs: [], left: [], picked: {} };
  });
  const value = useMemo(() => ({ plan, change: (f: (p: Plan) => Plan) => setPlan(f) }), [plan]);
  return <Planned.Provider value={value}>{children}</Planned.Provider>;
}

// The guide's choices on a screen of the guide, or undefined on one outside it, such as the full list's item pages
export function usePlan(): Planning | undefined {
  return useContext(Planned);
}

// Out of the guide from any of its screens. Leaving it any way but Download puts it off till later: its card stays.
function useClose() {
  const navigation = useNavigation();
  return () => navigation.getParent()?.goBack();
}

export function useLeaveGuide() {
  useEffect(
    () => () => {
      if (store.get().guide === "open") store.setGuide("later");
    },
    [],
  );
}

// The room the guide can fill: what's free, less what downloads under way still need and the room they leave. It
// changes outside React (other apps, the testing menu's full phone), so it's read again each time the screen draws.
function useRoom(items: Record<string, Item>): number {
  "use no memo";
  useFakes();
  try {
    return Math.max(0, spaceLeft() - SPARE - owed(items));
  } catch {
    return Infinity; // the web preview, which can't tell
  }
}

// Words at one side of the header: "Not now" or "Skip". iOS's bar buttons take only a label.
function HeaderText({
  side,
  title,
  onPress,
  testID,
}: {
  side: "left" | "right";
  title: string;
  onPress(): void;
  testID: string;
}) {
  const c = useColors();
  if (Platform.OS === "ios")
    return (
      <Stack.Toolbar placement={side}>
        <Stack.Toolbar.Button accessibilityLabel={title} onPress={onPress}>
          {title}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
    );
  const shown = () => (
    <Pressable testID={testID} accessibilityRole="button" hitSlop={space.s} onPress={onPress}>
      <Text style={[styles.headerText, { color: c.accent }]}>{title}</Text>
    </Pressable>
  );
  return <Stack.Screen options={side === "left" ? { headerLeft: shown } : { headerRight: shown }} />;
}

// The guide's first screen: where you live, unless the phone has its map already
export function GuideStart() {
  const planning = usePlan()!;
  const [first] = useState(() => (planning.plan.place === undefined ? "place" : "plan"));
  if (first === "plan") return <GuidePlan first />;
  return (
    <GuidePlaces
      first
      onPick={(id) => {
        planning.change((p) => ({ ...p, place: id }));
        router.push("/guide/plan");
      }}
    />
  );
}

// Another place, from the map's row on the plan
export function GuideChangePlace() {
  const planning = usePlan()!;
  return (
    <GuidePlaces
      onPick={(id) => {
        planning.change((p) => ({ ...p, place: id }));
        router.back();
      }}
    />
  );
}

function GuidePlaces({ first, onPick }: { first?: boolean; onPick(id: string | null): void }) {
  const c = useColors();
  const close = useClose();
  const [typed, setTyped] = useState("");
  const groups = useMemo(() => {
    const by = new Map<string, Place[]>();
    for (const p of findPlaces(typed)) by.set(p.group, [...(by.get(p.group) ?? []), p]);
    return [...by].map(([name, list]) => ({ name, list }));
  }, [typed]);
  return (
    <>
      <Stack.Screen
        options={{
          title: "Where do you live?",
          headerSearchBarOptions: {
            placeholder: "Search places",
            hideWhenScrolling: false,
            tintColor: c.accent,
            ...(Platform.OS === "android" && { textColor: c.ink, hintTextColor: c.mute, headerIconColor: c.mute }),
            onChangeText: (e) => setTyped(e.nativeEvent.text),
          },
        }}
      />
      {first ? <HeaderText side="left" title="Not now" testID="guide-not-now" onPress={close} /> : null}
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[column, styles.page]}
        data={groups}
        keyExtractor={(g) => g.name}
        initialNumToRender={2}
        ListHeaderComponent={
          <>
            <NoInternet />
            <Text style={[styles.lede, { color: c.mute }]}>
              The map of where you live has every street, with directions and places to find, and the rest of the world
              in less detail.
            </Text>
            <Group>
              <Row
                testID="guide-skip-map"
                title="Skip the map for now"
                detail="Get it on the map whenever you like"
                onPress={() => onPick(null)}
              />
            </Group>
          </>
        }
        renderItem={({ item }) => (
          <Group label={item.name}>
            {item.list.map((p) => (
              <Row key={p.id} testID={`guide-place-${p.id}`} title={p.name} onPress={() => onPick(p.id)} />
            ))}
          </Group>
        )}
        ListEmptyComponent={
          <Group>
            <Row title="No place by that name" detail="Try your country, state or a big city near you." />
          </Group>
        }
      />
    </>
  );
}

// A download's line on the plan: why it's there and its size, or that the phone has it
function line(it: Item | undefined, why: string, bytes: number): string {
  if (it?.status === "ready") return "On this phone";
  if (it) return "Downloading";
  return `${why} ${size(bytes)}.`;
}

// The phone's AI, at the top of the essentials: the one the app downloads comes with them, and an iPhone's own needs
// turning on
function AIRow({ ai }: { ai?: AI }) {
  if (!ai || ai.state === "ready") return null;
  if (ai.downloads || ai.state === "downloadable")
    return (
      <Row
        testID={`guide-ai-${ai.state}`}
        icon="ai"
        title={MODEL.title}
        detail={
          ai.state === "downloadable"
            ? `Gemma, Google's open AI, writes Ask's answers on the phone. ${size(MODEL.bytes)}.`
            : "Downloading. Ask answers once it's in."
        }
        go
        onPress={() => router.push({ pathname: "/guide/item/[id]", params: { id: MODEL.id } })}
      />
    );
  const said: Record<
    Exclude<AI["state"], "ready" | "downloadable">,
    { title: string; detail: string; warn?: boolean }
  > = {
    downloading: { title: "Apple Intelligence", detail: "Downloading. Ask answers once it's in." },
    off: {
      title: "Apple Intelligence is off",
      detail: "Ask needs it to answer. Turn it on in Settings, under Apple Intelligence & Siri.",
      warn: true,
    },
    old: { title: "No AI on this version", detail: "Ask needs iOS 26 to answer. The books and the map work as ever." },
    none:
      Platform.OS === "ios"
        ? { title: "No built-in AI", detail: "Ask needs it to answer. The books and the map work without it." }
        : {
            title: "This phone can't run the AI",
            detail: "Ask needs 6 GB of memory or more to answer. The books and the map work without it.",
          },
  };
  const s = said[ai.state];
  return <Row testID={`guide-ai-${ai.state}`} icon="ai" title={s.title} detail={s.detail} warn={s.warn} />;
}

export function GuidePlan({ first }: { first?: boolean }) {
  const c = useColors();
  const close = useClose();
  const { plan, change } = usePlan()!;
  const { items, map, cellular } = useKit();
  const ai = useAI();
  const room = useRoom(items);
  const p = plan.place ? place(plan.place) : undefined;
  const mapHere = !!p && map?.place === p.id;
  const mapSize = p && !mapHere ? mapBytes(p) : 0;
  const booksSize = bytesToGet(ESSENTIALS, items, plan.picked);
  const aiSize = ai?.state === "downloadable" ? MODEL.bytes : 0;
  const packs = PACKS.map((pack) => ({ pack, on: plan.packs.includes(pack.id), ...packPart(pack, plan, items) }));
  const total = mapSize + booksSize + aiSize + packs.reduce((sum, x) => sum + (x.on ? x.bytes : 0), 0);
  const parts = [
    booksSize && `${size(booksSize)} of books`,
    mapSize && `about ${size(mapSize)} for the map of ${p!.name}`,
    aiSize && `${size(aiSize)} for the AI`,
  ].filter(Boolean);

  const download = () => {
    if (p && !mapHere) store.getMap(p.id);
    if (ai?.state === "downloadable") aiDownload();
    store.queueAll(planned(plan), plan.picked);
    store.setGuide("done");
    close();
  };

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: "What to download" }} />
      {/* At the left as the guide's first screen; past where you live, at the right, across from Back */}
      <HeaderText side={first ? "left" : "right"} title="Not now" testID="guide-not-now" onPress={close} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[column, styles.page]}>
        <NoInternet />
        <Text style={[styles.lede, { color: c.mute }]}>
          All of it works without the internet once it&apos;s on your phone. Get it now, while you have internet.
        </Text>
        {total > room ? (
          <Prep
            testID="guide-no-room"
            title="Not enough room"
            text={`This needs ${size(total)}, and the phone has ${size(room)} to spare. Free some space, or leave something out.`}
          />
        ) : null}
        <Group
          label="Everyone gets these"
          footer={
            parts.length
              ? `${parts.slice(0, -1).join(", ")}${parts.length > 1 ? ", and " : ""}${parts.at(-1)}.`
              : undefined
          }
        >
          <AIRow ai={ai} />
          <Row
            testID="guide-map"
            icon="map"
            title={p ? `Map of ${p.name}` : "No map for now"}
            detail={
              mapHere
                ? "On this phone"
                : p
                  ? `Every street, with directions and places to find. About ${size(mapSize)}.`
                  : "Choose where you live, for its map"
            }
            go
            onPress={() => router.push("/guide/place")}
          />
          {ESSENTIALS.map((id) => {
            const b = book(id)!;
            return (
              <Row
                key={id}
                testID={`guide-book-${id}`}
                icon={topic(topicsOf(id)[0]).icon}
                title={b.title}
                detail={line(items[id], b.why, bytesToGet([id], {}, plan.picked))}
                go
                onPress={() => router.push({ pathname: "/guide/item/[id]", params: { id } })}
              />
            );
          })}
        </Group>
        <Group
          label="Add more if there's room"
          footer={room < Infinity ? `${size(room)} to spare on this phone.` : undefined}
        >
          {packs.map(({ pack, on, books, bytes }) => {
            const fits = on || total + bytes <= room;
            const some = on && books.length < pack.books.filter((id) => book(id)).length;
            const detail = !bytes
              ? "On this phone"
              : some
                ? `${books.length} of ${pack.books.filter((id) => book(id)).length} books. ${size(bytes)}.`
                : `${pack.text} ${size(bytes)}.`;
            return (
              <Row
                key={pack.id}
                testID={`guide-pack-${pack.id}`}
                icon={pack.icon}
                title={pack.title}
                detail={fits ? detail : `Needs ${size(bytes)}, and ${size(Math.max(0, room - total))} is left.`}
                warn={!fits}
                right={
                  <Switch
                    testID={`guide-pack-switch-${pack.id}`}
                    accessibilityLabel={pack.title}
                    value={on}
                    disabled={!fits || !bytes}
                    onValueChange={(v) => change((x) => switchPack(x, pack, v))}
                    trackColor={{ true: c.accent }}
                  />
                }
                onPress={() => router.push({ pathname: "/guide/pack/[id]", params: { id: pack.id } })}
              />
            );
          })}
        </Group>
      </ScrollView>
      <SafeAreaView edges={["bottom"]} style={[styles.bar, { backgroundColor: c.background, borderColor: c.line }]}>
        <View style={column}>
          <Button
            testID="guide-download"
            title={total ? "Download" : "Done"}
            subtitle={total ? `${size(total)} in all${cellular ? "" : ", over Wi-Fi"}` : undefined}
            onPress={download}
            style={styles.download}
          />
        </View>
      </SafeAreaView>
    </View>
  );
}

// A pack's books: each a switch, and a page of its own
export function GuidePack({ id }: { id: string }) {
  const c = useColors();
  const { plan, change } = usePlan()!;
  const { items } = useKit();
  const pack = PACKS.find((x) => x.id === id);
  if (!pack) return null;
  const books = pack.books.filter((x) => book(x));
  const { books: taken, bytes } = packPart(pack, plan, items);
  const on = plan.packs.includes(pack.id);
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[column, styles.page]}>
      <Stack.Screen options={{ title: pack.title }} />
      <Text style={[styles.lede, { color: c.mute }]}>{pack.text}</Text>
      <Group
        footer={
          on
            ? `${taken.length} ${taken.length === 1 ? "book" : "books"}${bytes ? `, ${size(bytes)}` : ""}. Tap a book to see what's in it.`
            : "Tap a book to see what's in it."
        }
      >
        {books.map((b) => {
          const x = book(b)!;
          return (
            <Row
              key={b}
              testID={`pack-book-${b}`}
              icon={topic(topicsOf(b)[0]).icon}
              title={x.title}
              detail={line(items[b], x.why, bytesToGet([b], {}, plan.picked))}
              right={
                <Switch
                  testID={`pack-switch-${b}`}
                  accessibilityLabel={x.title}
                  value={ticked(plan, pack, b)}
                  disabled={!!items[b]}
                  onValueChange={() => change((p) => tick(p, pack, b))}
                  trackColor={{ true: c.accent }}
                />
              }
              onPress={() => router.push({ pathname: "/guide/item/[id]", params: { id: b } })}
            />
          );
        })}
      </Group>
    </ScrollView>
  );
}

// In the chat and Reading while the phone has no books and none coming: the way into the guide
export function ReadyCard() {
  return (
    <Prep
      testID="ready-card"
      title="Get ready while you have internet"
      text="Choose where you live and what to download. The essentials and your map take 4 to 10 GB."
    >
      <Button testID="open-guide" title="Choose what to download" onPress={() => router.push("/guide")} />
      <Button testID="see-all" plain title="See all downloads" onPress={() => router.push("/downloads")} />
    </Prep>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { paddingTop: space.s, paddingBottom: space.xl },
  lede: { fontSize: 15, lineHeight: 20, marginHorizontal: space.l * 2, marginBottom: space.l },
  headerText: { fontSize: 17, paddingHorizontal: space.xs },
  bar: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.l, paddingTop: space.m },
  download: { marginBottom: space.s },
});
