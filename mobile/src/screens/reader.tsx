import { router, Stack } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  BackHandler,
  Easing,
  FlatList,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { bookView, canPrint, type BookViewHandle, type Page } from "../../modules/kit-files";
import { Group, Label, Row } from "@/components/group";
import { Icon, type icons } from "@/components/icon";
import { Progress } from "@/components/progress";
import { HeaderButton } from "@/components/tab-stack";
import { address, answer, cover, host, openBook, origin, parse, preview } from "@/kit/books";
import { catalog } from "@/kit/catalog";
import { libraryPath } from "@/kit/downloads";
import { size } from "@/kit/format";
import { Fulltext } from "@/kit/fulltext";
import { documents, type Doc } from "@/kit/search";
import { useKit } from "@/kit/store";
import type { Entry, Zim } from "@/kit/zim";
import { column, radius, space, useColors, useStill } from "@/theme";

const byId = new Map(catalog.map((b) => [b.id, b]));
const encoder = new TextEncoder();

function escape(text: string) {
  return text.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function problem(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return encoder.encode(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<style>body{font:17px/1.5 -apple-system,system-ui,sans-serif;margin:24px}</style>` +
      `<h1>This page couldn't be read</h1><p>${escape(message)}</p>`,
  );
}

// A damaged book can throw from anywhere in it: the screen stays up, and its pages say what's wrong as they're asked for
function safely<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch {
    return otherwise;
  }
}

function open(file: string | undefined): { zim?: Zim; error?: string } {
  if (!file) return { error: "This book isn't on the phone yet." };
  try {
    return { zim: openBook(file) };
  } catch (e) {
    return { error: `This book can't be opened: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// A file a page view can't show, copied out of the book for iOS's Quick Look or another app to open. `path` as parse()
// gives it.
async function openFile(zim: Zim, file: string, path: string, mime?: string, title?: string) {
  try {
    if (await preview(zim, file, path, mime, title)) return;
  } catch {} // no app for it
  Alert.alert("This file can't be opened", "No app on this phone opens this kind of file.");
}

// Reading a book, from its home page or the page Ask found. Its pages are in a page view that asks this screen for
// every file it needs; search finds pages by title, and the toolbar goes back and forward in the book and to its home
// page. Its back button names the part of the app it was opened from. A collection of documents opens at its list of them.
export function Reader({ id, page: first, back }: { id: string; page?: string; back?: string }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const item = useKit((s) => s.items[id]);
  const name = byId.get(id)?.title ?? id;
  const file = item?.status === "ready" && item.file ? `${libraryPath()}/${item.file}` : undefined;
  const book = useMemo(() => open(file), [file]);
  const BookView = bookView();
  const view = useRef<BookViewHandle>(null);
  const [page, setPage] = useState<Page>();
  const [life, setLife] = useState(0); // a new page view when Android ends the old one's process
  const [resume, setResume] = useState<string>(); // and the page it was on
  const last = useRef<string | undefined>(undefined);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState(false); // the first page has come in

  const zim = book.zim;
  const picture = useMemo(() => (file ? cover(file) : null), [file]);
  const docs = useMemo(() => (zim && !first ? safely(() => documents(zim), []) : []), [zim, first]);
  const main = useMemo(() => safely(() => zim?.mainPage(), undefined), [zim]);
  const home = `${origin(id)}${zim && main ? address(zim, main) : "/"}`;
  const typed = query.trim();
  const found = useMemo(() => safely(() => (zim && typed ? zim.titles(typed, 30) : []), []), [zim, typed]);
  const index = useMemo(() => (zim ? Fulltext.of(zim) : undefined), [zim]);
  // Pages with the words, once typing stops
  const [words, setWords] = useState<{ query: string; pages: Entry[] }>({ query: "", pages: [] });
  const inside = words.query === typed ? words.pages : [];
  const waiting = !!index && !!typed && words.query !== typed;

  useEffect(() => {
    if (!index || !typed) return;
    const later = setTimeout(() => {
      const titled = new Set(found.map((e) => e.index));
      let pages: Entry[] = [];
      try {
        // Pages only: the index can also hold the files they're made from, such as a raw template
        pages = index.search(typed, 20).filter((e) => !titled.has(e.index) && zim?.page(e));
      } catch {
        // an index this phone can't read: the titles are still there
      }
      setWords({ query: typed, pages });
    }, 250);
    return () => clearTimeout(later);
  }, [index, typed, found, zim]);

  // A page that never says it has loaded is still the book: the page view shows after a while whatever happens
  useEffect(() => {
    if (opened) return;
    const later = setTimeout(() => setOpened(true), 10000);
    return () => clearTimeout(later);
  }, [opened]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (searching) {
        setSearching(false); // as Cancel does
        setQuery("");
      } else if (page?.back) void view.current?.back();
      else return false;
      return true;
    });
    return () => sub.remove();
  }, [searching, page?.back]);

  if (zim && file && docs.length)
    return <Collection id={id} name={name} back={back} zim={zim} file={file} docs={docs} picture={picture} />;

  if (!zim || !file || !BookView) {
    return (
      <View style={[styles.empty, { backgroundColor: c.plain }]}>
        <Stack.Screen options={{ title: name, headerBackTitle: back }} />
        <Text style={[styles.emptyText, { color: c.mute }]}>
          {book.error ?? "Books open in the Tinfoil Kit app on a phone."}
        </Text>
      </View>
    );
  }

  function go(url: string) {
    setSearching(false);
    setQuery("");
    void view.current?.load(url);
  }

  function ask({ id: ask, url, main: asPage }: { id: number; url: string; main: boolean }) {
    const v = view.current;
    if (!v || !zim || !file) return;
    const done = (p: Promise<void>) => p.catch(() => {}); // the page view may have gone
    try {
      const at = parse(url);
      if (!at || at.host !== host(id)) return void done(v.respond(ask, 404, "text/plain", new Uint8Array()));
      const a = answer(zim, file, at.path, asPage);
      if ("file" in a) void done(v.respondFile(ask, a.status, a.mime, a.file, a.offset, a.length));
      else void done(v.respond(ask, a.status, a.mime, a.body));
    } catch (e) {
      void done(v.respond(ask, 500, "text/html; charset=utf-8", problem(e)));
    }
  }

  // A file the page view can't show, or a PDF, which iOS's Quick Look shows better, and shares and prints
  function show(url: string, mime: string) {
    const at = parse(url);
    if (at && zim && file) void openFile(zim, file, at.path, mime);
  }

  function leave(url: string) {
    const web = /^https?:\/\/([^/?#]+)/i.exec(url);
    Alert.alert(
      web ? "Open in your browser?" : "Open in another app?",
      web ? `This link goes to ${web[1]}, on the internet.` : "This link leaves the book.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Open", onPress: () => void Linking.openURL(url).catch(() => {}) },
      ],
    );
  }

  return (
    <View style={[styles.page, { backgroundColor: c.plain }]}>
      <Stack.Screen
        options={{
          title: page?.title || name,
          headerBackTitle: back,
          // A header with no color of its own floats over the screen on iOS 26, and the search would open under it
          headerStyle: { backgroundColor: c.plain },
        }}
      />
      <HeaderButton icon="search" label="Search this book" testID="search-book" onPress={() => setSearching(true)} />
      <View style={styles.page}>
        <BookView
          key={life}
          ref={view}
          style={styles.page}
          testID="book-pages"
          start={resume ?? (first ? `${origin(id)}${first}` : home)}
          onAsk={(e) => ask(e.nativeEvent)}
          onPage={(e) => {
            const p = e.nativeEvent;
            if (p.gone) {
              setResume(last.current);
              return setLife((n) => n + 1);
            }
            if (p.url) last.current = p.url;
            // In once the page has its title (Android gives the address until then) or has loaded
            if (p.url && (!p.loading || (p.title && p.title !== p.url))) setOpened(true);
            setPage(p);
          }}
          onLeave={(e) => leave(e.nativeEvent.url)}
          onOpen={(e) => show(e.nativeEvent.url, e.nativeEvent.mime)}
        />
        {!opened ? (
          // Until then the book's picture and name on paper, and the bar that runs while something's on its way,
          // instead of the page view's blank white
          <View
            testID="book-opening"
            accessible
            accessibilityLabel={`Opening ${name}`}
            style={[StyleSheet.absoluteFill, styles.cover, { backgroundColor: c.plain }]}
          >
            {picture ? <Image source={{ uri: picture }} style={styles.coverPicture} /> : null}
            <Text style={[styles.coverTitle, { color: c.ink }]}>{name}</Text>
            <View style={styles.coverBar}>
              <Progress moving />
            </View>
          </View>
        ) : page?.loading ? (
          <Loading />
        ) : null}
      </View>
      <View
        style={[
          styles.toolbar,
          { borderTopColor: c.line, backgroundColor: c.plain, paddingBottom: Math.max(insets.bottom, space.s) },
        ]}
      >
        <Tool
          icon="back"
          label="Back"
          testID="book-back"
          disabled={!page?.back}
          onPress={() => void view.current?.back()}
        />
        <Tool
          icon="forward"
          label="Forward"
          testID="book-forward"
          disabled={!page?.forward}
          onPress={() => void view.current?.forward()}
        />
        <Tool icon="home" label="The book's home page" testID="book-home" onPress={() => go(home)} />
        {Platform.OS === "ios" ? (
          <Tool icon="find" label="Find on this page" testID="book-find" onPress={() => void view.current?.find()} />
        ) : null}
        {canPrint() ? (
          <Tool icon="print" label="Print this page" testID="book-print" onPress={() => void view.current?.print?.()} />
        ) : null}
      </View>
      {searching ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: c.background }]}>
          <View style={styles.searchBar}>
            <TextInput
              testID="search-field"
              autoFocus
              value={query}
              onChangeText={setQuery}
              placeholder={`Search ${name}`}
              placeholderTextColor={c.mute}
              selectionColor={c.accent}
              cursorColor={c.accent}
              returnKeyType="search"
              autoCorrect={false}
              clearButtonMode="while-editing"
              style={[styles.searchField, { backgroundColor: c.fill, color: c.ink }]}
            />
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => {
                setSearching(false);
                setQuery("");
              }}
            >
              <Text style={[styles.cancel, { color: c.accent }]}>Cancel</Text>
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[column, { paddingBottom: insets.bottom }]}
          >
            {found.length > 0 ? (
              <Group label="Titles">
                {found.map((e) => (
                  <Row
                    key={e.index}
                    testID={`found-${e.title}`}
                    title={e.title}
                    onPress={() => go(`${origin(id)}${address(zim, e)}`)}
                  />
                ))}
              </Group>
            ) : null}
            {inside.length > 0 ? (
              <Group label="Pages with these words">
                {inside.map((e) => (
                  <Row
                    key={e.index}
                    testID={`inside-${e.title}`}
                    title={e.title}
                    onPress={() => go(`${origin(id)}${address(zim, e)}`)}
                  />
                ))}
              </Group>
            ) : null}
            {found.length || inside.length || waiting ? null : (
              <Text style={[styles.none, { color: c.mute }]}>
                {!typed
                  ? index
                    ? "Type the start of a page's title, or words in it."
                    : "Type the start of a page's title."
                  : index
                    ? "No page in this book has a title that starts that way, or all of these words."
                    : "No page in this book has a title that starts that way."}
              </Text>
            )}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

// What a document is, from its file's name, and its size as people read it, down to kilobytes for the small ones
const kindOf = (file: string) => /\.(\w{1,5})$/.exec(file)?.[1].toUpperCase() ?? "";
const weight = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : size(bytes));
const VIDEO = /^(MP4|M4V|MOV|WEBM|OGV)$/;
const PICTURE = /^(PNG|JPE?G|GIF|WEBP|HEIC|SVG)$/;

// Words as typed and as written, alike: lower case, without accents
function fold(text: string): string {
  const lower = text.toLowerCase();
  try {
    return lower.normalize("NFD").replace(/\p{M}/gu, "");
  } catch {
    return lower;
  }
}

type Item = { key: string; title: string; text: string; meta: string; kind: string; entry: Entry; words: string };

// A collection of documents, as nautilus makes them (most of the essentials): the phone's own list of them, searched
// as it's typed, instead of the home page a script fills in. A document opens in iOS's Quick Look, which shares and
// prints it, or in another app on Android; a page, in the book. One row for each file: a document can have several,
// such as each language's.
function Collection({
  id,
  name,
  back,
  zim,
  file,
  docs,
  picture,
}: {
  id: string;
  name: string;
  back?: string;
  zim: Zim;
  file: string;
  docs: Doc[];
  picture: string | null;
}) {
  const c = useColors();
  const [typed, setTyped] = useState("");
  const [opening, setOpening] = useState<string>();
  const about = useMemo(() => safely(() => zim.metadata("Description")?.trim() ?? "", ""), [zim]);
  const items = useMemo(() => {
    const all: Item[] = [];
    for (const doc of docs)
      for (const f of doc.files) {
        const entry = safely(() => zim.find(zim.content, `files/${f}`), undefined);
        if (!entry) continue; // listed, but not in the book
        const bytes = safely(() => zim.locate(zim.follow(entry))?.length, undefined);
        const several = doc.files.length > 1 ? f.split("/").pop() : "";
        all.push({
          key: f,
          title: doc.title,
          text: doc.text,
          meta: [several, doc.by, bytes ? weight(bytes) : ""].filter(Boolean).join(" · "),
          kind: kindOf(f),
          entry,
          words: fold(`${doc.title}\n${doc.text}\n${doc.by}\n${f}`),
        });
      }
    return all;
  }, [docs, zim]);
  const shown = useMemo(() => {
    const words = fold(typed).split(/\s+/).filter(Boolean);
    return words.length ? items.filter((it) => words.every((w) => it.words.includes(w))) : items;
  }, [items, typed]);
  const count = `${items.length} ${items.length === 1 ? "document" : "documents"}`;

  function open(it: Item) {
    if (opening) return;
    const entry = safely(() => zim.follow(it.entry), it.entry);
    if (entry.mime.startsWith("text/html"))
      return router.push({ pathname: "/book/[id]", params: { id, page: address(zim, entry), from: "book" } });
    setOpening(it.key);
    // Once its spinner is up: copying a big file out of the book takes a moment
    setTimeout(() => {
      const path = decodeURIComponent(address(zim, it.entry).slice(1));
      void openFile(zim, file, path, entry.mime, it.title).finally(() => setOpening(undefined));
    }, 50);
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: name,
          headerBackTitle: back,
          headerSearchBarOptions: {
            placeholder: `Search ${count}`,
            hideWhenScrolling: false,
            tintColor: c.accent,
            // iOS draws its own field, light or dark with the phone; Android's would be dark on a dark field
            ...(Platform.OS === "android" && { textColor: c.ink, hintTextColor: c.mute, headerIconColor: c.mute }),
            onChangeText: (e) => setTyped(e.nativeEvent.text),
          },
        }}
      />
      <FlatList
        testID="collection"
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[column, styles.docs]}
        data={shown}
        keyExtractor={(it) => it.key}
        ListHeaderComponent={
          shown.length ? (
            <>
              {(about || picture) && !typed.trim() ? (
                <View style={styles.aboutRow}>
                  {picture ? <Image source={{ uri: picture }} style={styles.aboutPicture} /> : null}
                  {about ? <Text style={[styles.about, { color: c.mute }]}>{about}</Text> : null}
                </View>
              ) : null}
              <Label text={typed.trim() ? `${shown.length} of ${count}` : count} />
            </>
          ) : undefined
        }
        renderItem={({ item, index }) => (
          <DocRow
            item={item}
            first={index === 0}
            last={index === shown.length - 1}
            busy={opening === item.key}
            onPress={() => open(item)}
          />
        )}
        ListEmptyComponent={
          <Group>
            <Row title="No document has these words" detail="Try other words." />
          </Group>
        }
      />
    </>
  );
}

// A document's row: a page with its kind on it, its title, what it's about, and its authors and size. iOS's grouped
// list, or Android's cards, one each, close to the next.
function DocRow({
  item,
  first,
  last,
  busy,
  onPress,
}: {
  item: Item;
  first: boolean;
  last: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  const c = useColors();
  const android = Platform.OS === "android";
  const corner = (end: boolean) => (end ? radius.group : android ? radius.between : 0);
  const icon = VIDEO.test(item.kind) ? "video" : PICTURE.test(item.kind) ? "picture" : "document";
  return (
    <View
      style={[
        styles.docCard,
        {
          backgroundColor: c.cell,
          marginTop: first || !android ? 0 : 2,
          borderTopLeftRadius: corner(first),
          borderTopRightRadius: corner(first),
          borderBottomLeftRadius: corner(last),
          borderBottomRightRadius: corner(last),
        },
      ]}
    >
      {first || android ? null : <View style={[styles.docLine, { backgroundColor: c.line }]} />}
      <Pressable
        testID={`doc-${item.key}`}
        accessibilityRole="button"
        accessibilityState={{ busy }}
        onPress={onPress}
        android_ripple={{ color: c.pressed }}
        style={({ pressed }) => [styles.doc, pressed && !android && { backgroundColor: c.pressed }]}
      >
        <View style={[styles.sheet, { backgroundColor: c.tint }]}>
          {busy ? <ActivityIndicator size="small" color={c.onTint} /> : <Icon name={icon} color={c.onTint} size={18} />}
          {item.kind ? <Text style={[styles.kind, { color: c.onTint }]}>{item.kind}</Text> : null}
        </View>
        <View style={styles.docText}>
          <Text style={[styles.docTitle, { color: c.ink }]} numberOfLines={3}>
            {item.title}
          </Text>
          {item.text ? (
            <Text style={[styles.docAbout, { color: c.mute }]} numberOfLines={2}>
              {item.text}
            </Text>
          ) : null}
          {item.meta ? (
            <Text style={[styles.docMeta, { color: c.mute }]} numberOfLines={1}>
              {item.meta}
            </Text>
          ) : null}
        </View>
      </Pressable>
    </View>
  );
}

// While another page of the book comes in, a thin bar runs along the top, as in a browser
function Loading() {
  const c = useColors();
  const still = useStill();
  const [run] = useState(() => new Animated.Value(0));
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.timing(run, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [run, still]);
  return (
    <View testID="book-loading" onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={styles.loading}>
      <Animated.View
        style={[
          styles.loadingBar,
          { backgroundColor: c.accent },
          still
            ? { width: "100%" }
            : {
                width: width / 3,
                transform: [{ translateX: run.interpolate({ inputRange: [0, 1], outputRange: [-width / 3, width] }) }],
              },
        ]}
      />
    </View>
  );
}

function Tool({
  icon,
  label,
  onPress,
  disabled,
  testID,
}: {
  icon: keyof typeof icons;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.tool, pressed && { opacity: 0.5 }]}
    >
      <Icon name={icon} color={disabled ? c.line : c.accent} size={22} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  empty: { flex: 1, justifyContent: "center", padding: space.xl },
  emptyText: { fontSize: 17, lineHeight: 24, textAlign: "center" },
  toolbar: {
    flexDirection: "row",
    justifyContent: "space-around",
    paddingTop: space.s,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tool: { padding: space.s, minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  searchBar: { ...column, flexDirection: "row", alignItems: "center", gap: space.m, padding: space.l },
  searchField: {
    flex: 1,
    fontSize: 17,
    minHeight: 40,
    borderRadius: radius.field,
    borderCurve: "continuous",
    paddingHorizontal: space.m,
    paddingVertical: space.s,
  },
  cancel: { fontSize: 17 },
  cover: { alignItems: "center", justifyContent: "center", padding: space.xl },
  coverPicture: {
    width: 64,
    height: 64,
    borderRadius: 14,
    borderCurve: "continuous",
    backgroundColor: "#FFFFFF",
    marginBottom: space.l,
  },
  coverTitle: { fontSize: 22, fontWeight: "700", textAlign: "center" },
  coverBar: { width: "60%", maxWidth: 240 },
  loading: { position: "absolute", top: 0, left: 0, right: 0, height: 3, overflow: "hidden", pointerEvents: "none" },
  loadingBar: { height: 3 },
  none: { fontSize: 15, marginHorizontal: space.xl, marginTop: space.l },
  docs: { paddingTop: space.s, paddingBottom: space.xl },
  aboutRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    marginHorizontal: space.l + space.xs,
    marginBottom: space.l,
  },
  aboutPicture: { width: 48, height: 48, borderRadius: 10, borderCurve: "continuous", backgroundColor: "#FFFFFF" },
  about: { flex: 1, fontSize: 15, lineHeight: 21 },
  docCard: { marginHorizontal: space.l, overflow: "hidden", borderCurve: "continuous" },
  docLine: { height: StyleSheet.hairlineWidth, marginLeft: space.l + 34 + space.m },
  doc: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.m,
    paddingHorizontal: space.l,
    paddingVertical: space.m,
  },
  sheet: {
    width: 34,
    height: 42,
    borderRadius: 6,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
    gap: 1,
  },
  kind: { fontSize: 9, fontWeight: "700", letterSpacing: 0.3 },
  docText: { flex: 1, gap: 2 },
  docTitle: Platform.select({
    android: { fontSize: 16, fontWeight: "500", lineHeight: 22 },
    default: { fontSize: 17, fontWeight: "600", lineHeight: 22 },
  }),
  docAbout: { fontSize: Platform.OS === "android" ? 14 : 15, lineHeight: 20 },
  docMeta: { fontSize: 13, lineHeight: 18 },
});
