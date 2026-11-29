import { router, Stack, useFocusEffect } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  Linking,
  Alert,
  Animated,
  Easing,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Button } from "@/components/button";
import { Group, NoInternet, Prep, useOnline } from "@/components/group";
import { Icon, type icons } from "@/components/icon";
import { MenuButton } from "@/components/menu";
import { HeaderButtons } from "@/components/tab-stack";
import { aiDownload, aiState, aiStream, type AIState } from "@/kit/ai";
import { parts, prompt, spoken, type Part } from "@/kit/answer";
import { openBook, preview } from "@/kit/books";
import { catalog } from "@/kit/catalog";
import { chats, newId, openChat, titleOf, useChats, useOpenChat, type Turn } from "@/kit/chats";
import { libraryPath } from "@/kit/downloads";
import { place as placeOf } from "@/kit/places";
import { foundLine, foundName, getTrip, here, roadsFile, setTrip } from "@/kit/roads";
import { keywords, search, type Passage } from "@/kit/search";
import { report, sendFeedback } from "@/kit/sentry";
import { joined, useDictation } from "@/kit/speech";
import { store, useKit } from "@/kit/store";
import { ReadyCard } from "@/screens/guide";
import { column, radius, space, useColors, useStill } from "@/theme";
import { roadsNearest, speak, stopSpeaking, type Found } from "../../modules/kit-files";

const byId = new Map(catalog.map((b) => [b.id, b]));

const since = (started: number) => Math.round((Date.now() - started) / 100) / 10;

// The documents a book's page view shows: pages and pictures. Others, PDFs among them, open in iOS's Quick Look, which
// shares and prints them, or in another app on Android.
const SHOWN = /^(html?|png|jpe?g|gif|webp|svg|txt)$/;
const shown = (file?: string) => !file || SHOWN.test(file);

// Situations to start from, offered for the books whose ids match: each asks a question those books answer
const SITUATIONS: { label: string; question: string; icon: keyof typeof icons; books: RegExp }[] = [
  {
    label: "Make water safe",
    question: "How do I make water safe to drink?",
    icon: "drop",
    books: /water|disaster|ready|cdc|appropedia|wikipedia/,
  },
  {
    label: "Stop bleeding",
    question: "How do I stop heavy bleeding?",
    icon: "bandage",
    books: /medic|mdwiki|army|wikipedia/,
  },
  {
    label: "Treat a burn",
    question: "How do I treat a burn?",
    icon: "firstAid",
    books: /medic|mdwiki|medline|wikipedia/,
  },
  {
    label: "Food without power",
    question: "How do I keep food safe without power?",
    icon: "food",
    books: /food|cooking|ready|prepper/,
  },
  {
    label: "Make a shelter",
    question: "How do I make an emergency shelter?",
    icon: "shelter",
    books: /disaster|outdoors|army|prepper/,
  },
  { label: "Tie a knot", question: "How do I tie a knot that holds?", icon: "knot", books: /knots|outdoors/ },
];

// The places nearby that a question calls for, from the map's road data: the first whose words it has
const NEARBY: { kind: string; label: string; icon: keyof typeof icons; words: RegExp }[] = [
  {
    kind: "hospital",
    label: "Nearest hospital",
    icon: "hospital",
    words:
      /bleed|blood|burn|broke|fracture|injur|wound|cut|fever|breath|chest|unconscious|poison|bite|faint|seizure|stroke/i,
  },
  {
    kind: "pharmacy",
    label: "Nearest pharmacy",
    icon: "pharmacy",
    words: /medicine|medication|pill|dose|insulin|prescri/i,
  },
  { kind: "drinking_water", label: "Nearest drinking water", icon: "water", words: /water|thirst|dehydrat/i },
  { kind: "shelter", label: "Nearest shelter", icon: "shelter", words: /shelter|evacuat|freez|hypotherm|heat stroke/i },
  { kind: "grocery", label: "Nearest grocery", icon: "grocery", words: /\bfood\b|formula|hungry/i },
  { kind: "gas", label: "Nearest gas station", icon: "gas", words: /\bfuel\b|gasoline|petrol|diesel|generator/i },
];

// The number for emergencies where the phone is set. Emergency calls go through any carrier's tower, with no plan or
// SIM, and newer iPhones and Pixels reach it by satellite. Most of the world answers 112, and phones put it through in
// most places that use another.
function emergencyNumber(): string {
  const region = new Intl.NumberFormat().resolvedOptions().locale.split("-").at(-1)?.toUpperCase();
  if (region === "US" || region === "CA" || region === "MX") return "911";
  if (region === "GB") return "999";
  if (region === "AU") return "000";
  return "112";
}

// Why the phone's AI can't answer, and what to do about it, in each phone's own words. Ask needs it; the map and the
// books work without it.
const device = Platform.OS === "ios" ? (Platform.isPad ? "iPad" : "iPhone") : "phone";
const WHY: Record<Exclude<AIState, "ready">, { title: string; text: string }> = {
  downloadable: {
    title: "Get the phone's AI",
    text: "Answers come from Google's Gemini Nano, the AI built into this phone. It downloads once, then works with no internet.",
  },
  off: {
    title: "Turn on Apple Intelligence",
    text:
      `Answers come from the AI built into your ${device}, and it's turned off. Turn it on in the ${device}'s Settings, ` +
      "under Apple Intelligence & Siri. It downloads once, then works with no internet.",
  },
  downloading:
    Platform.OS === "ios"
      ? {
          title: "Apple Intelligence is getting ready",
          text: `Your ${device} is downloading its AI. Answers start once it's in. Keep it on Wi-Fi and charging.`,
        }
      : {
          title: "The phone's AI is downloading",
          text: "Google's Gemini Nano is coming to this phone. Answers start once it's in.",
        },
  none:
    Platform.OS === "ios"
      ? {
          title: `This ${device} has no built-in AI`,
          text:
            "Answers come from Apple Intelligence, which is on iPhone 15 Pro and newer, and iPads with an M1 chip or " +
            `newer. The map and your books still work on this ${device}.`,
        }
      : {
          title: "This phone has no built-in AI",
          text:
            "Answers come from Google's Gemini Nano, which recent Pixel, Samsung and other phones have, and this one " +
            "doesn't. The map and your books still work on it.",
        },
  old: {
    title: `Update your ${device} for answers`,
    text: "Answers come from Apple Intelligence, which needs iOS 26 or later, on iPhone 15 Pro and newer or an iPad with an M1 chip or newer.",
  },
};

// Ask: a chat with the phone's AI about what's in the books on this phone. Each question searches the books afresh,
// and the AI writes its answer from what it finds, steps first, citing each passage, with the nearest help on the map
// when the question calls for it. The chats before are in the menu.
export function Ask() {
  const c = useColors();
  const { items, cellular, understood } = useKit();
  const online = useOnline();
  const all = useChats();
  const chatId = useOpenChat();
  const chat = all.find((x) => x.id === chatId);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const headerHeight = useHeaderHeight();
  const page = useRef<ComponentRef<typeof View>>(null);
  const [top, setTop] = useState(0); // where the page starts on the screen
  const [box, setBox] = useState({ height: 0, under: 0 }); // the chat's height on screen, and how much is under the header
  const rise = useRef(true); // to bring the last question to the top once it's laid out
  const writing = useRef<{ stop(): void }>(undefined);
  const [ai, setAI] = useState<AIState>("none");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const talk = useDictation((words) => setQuestion((q) => joined(q, words))); // what's said goes in the box, to send
  const talking = useRef(talk);
  useLayoutEffect(() => {
    talking.current = talk; // the latest, for when Ask is left
  });
  const mine = Object.entries(items).filter(([id]) => byId.has(id));
  const books = mine.filter(([, it]) => it.status === "ready" && it.file);
  const coming = mine.some(([, it]) => it.status !== "ready" && it.status !== "failed");
  const matched = SITUATIONS.filter((t) => books.some(([id]) => t.books.test(id)));
  const ideas = matched.slice(0, matched.length > 1 ? matched.length - (matched.length % 2) : 1); // two to a row

  // Another chat picked, or a new one from the menu: its last question at the top, and an answer still coming in to
  // the one before stops, as New chat stops it
  useEffect(() => {
    rise.current = true;
    writing.current?.stop();
  }, [chatId]);

  // What the phone's AI can do: again each time Ask shows, and every few seconds while its model downloads
  useFocusEffect(
    useCallback(() => {
      let on = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const check = () =>
        aiState().then((s) => {
          if (!on) return;
          setAI(s);
          if (s === "downloading") timer = setTimeout(check, 5000);
        });
      check();
      return () => {
        on = false;
        clearTimeout(timer);
        talking.current.stop(); // no listening once Ask is left
      };
    }, []),
  );

  // Android: Gemini Nano, from Google
  function getAI() {
    setAI("downloading");
    aiDownload(cellular)
      .catch((e: { code?: string }) =>
        Alert.alert(
          "The phone's AI didn't download",
          e.code === "ERR_NOT_ON_WIFI"
            ? "Connect to Wi-Fi to get it, or allow mobile data in Settings."
            : e.code === "ERR_OFFLINE"
              ? "Connect to the internet to get it."
              : "Try again later.",
        ),
      )
      .finally(() => aiState().then(setAI));
  }

  function send(asked = question, ok = understood) {
    const q = asked.trim();
    if (busy || ai !== "ready") return;
    if (!q) {
      field.current?.focus();
      return;
    }
    // Not before the notice is understood: a situation tapped waits, and is asked once it is
    if (!ok) {
      setQuestion(q);
      return;
    }
    Keyboard.dismiss();
    setQuestion("");
    setBusy(true);
    rise.current = true;
    const id = chat?.id ?? newId();
    const earlier = (chat?.turns ?? [])
      .filter((t) => t.answer)
      .map((t) => ({ question: t.question, answer: t.answer }));
    const turn: Turn = { question: q, passages: [], answer: "", state: "searching" };
    chats.put(chat ? { ...chat, turns: [...chat.turns, turn] } : { id, title: titleOf(q), updated: 0, turns: [turn] });
    openChat(id);
    // After the turn shows: the search holds up the screen while it reads
    setTimeout(() => {
      const started = Date.now();
      let passages: Passage[] = [];
      try {
        const library = libraryPath();
        // A short follow-up ("and for a child?") searches with the question before it
        const words = keywords(q).length < 3 && earlier.length ? `${earlier.at(-1)!.question} ${q}` : q;
        passages = search(
          words,
          books.map(([book, it]) => ({
            id: book,
            title: byId.get(book)!.title,
            zim: () => openBook(`${library}/${it.file}`),
          })),
        );
      } catch (e) {
        report(e); // and it says it found nothing
      }
      chats.turn(id, { passages, state: "writing" });
      const p = prompt(q, passages, earlier);
      const w = aiStream(p.instructions, p.prompt, (answer) => chats.turn(id, { answer }));
      writing.current = w;
      w.done
        .then((answer) => chats.turn(id, { answer, state: "done", seconds: since(started) }))
        .catch((e: { code?: string }) =>
          chats.turn(id, e.code === "ERR_AI_STOPPED" ? { state: "stopped" } : { state: "failed", why: e.code }),
        )
        .finally(() => {
          writing.current = undefined;
          setBusy(false);
        });
    }, 50);
  }

  function newChat() {
    writing.current?.stop();
    talk.cancel();
    openChat(undefined);
    setQuestion("");
    field.current?.focus();
  }

  // A passage opens its page in the book, and a document in the phone's own viewer
  function open(p: Passage) {
    const it = items[p.book];
    if (shown(p.file) || !it?.file)
      return router.push({ pathname: "/book/[id]", params: { id: p.book, page: p.page, from: "ask" } });
    const file = `${libraryPath()}/${it.file}`;
    let path = p.page.slice(1);
    try {
      path = decodeURIComponent(path);
    } catch {}
    preview(openBook(file), file, path).catch(() =>
      Alert.alert("This file can't be opened", "No app on this phone opens this kind of file."),
    );
  }

  const header = (
    <>
      <Stack.Screen options={{ title: chat?.title ?? "Ask", headerLargeTitle: false }} />
      <MenuButton />
      <HeaderButtons
        buttons={[
          { icon: "help", label: "How Tinfoil Kit works", testID: "ask-help", onPress: () => router.push("/intro") },
          { icon: "compose", label: "New chat", testID: "ask-new", onPress: newChat },
        ]}
      />
    </>
  );

  const body = (
    // Up by as much as the keyboard covers. It measures from the top of the page, so it's told where that is: under
    // Android's header, and at the top of the screen on iOS, whose header the page runs under.
    <KeyboardAvoidingView style={styles.fill} behavior="padding" keyboardVerticalOffset={top}>
      <ScrollView
        ref={scroll}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[column, styles.page]}
        onLayout={() =>
          scroll.current?.measureInWindow((x, y, w, height) =>
            setBox({ height, under: Platform.OS === "ios" ? Math.max(0, headerHeight - y) : 0 }),
          )
        }
      >
        <NoInternet />
        {chat ? (
          // The last question at the top, its answer written under it, as the newest chat apps do: it's read from the
          // start while it's written. It's at least the screen's height, so it can always rise that far.
          chat.turns.map((t, i) => {
            const last = i === chat.turns.length - 1;
            return (
              <TurnView
                key={i}
                turn={t}
                onOpen={open}
                minHeight={last ? box.height - box.under : undefined}
                onY={(y) => {
                  if (!last || !rise.current || !box.height) return;
                  rise.current = false;
                  scroll.current?.scrollTo({ y: y - box.under, animated: chat.turns.length > 1 });
                }}
              />
            );
          })
        ) : (
          <Start ai={ai} ideas={ideas} books={books.length} coming={coming} onAsk={(q) => send(q)} onGetAI={getAI} />
        )}
      </ScrollView>
      {understood || ai !== "ready" ? (
        <Composer
          field={field}
          value={question}
          onChange={setQuestion}
          onSend={() => send()}
          onStop={() => writing.current?.stop()}
          writing={busy}
          off={ai !== "ready"}
          online={online}
          talk={talk}
        />
      ) : (
        <Notice
          onUnderstood={() => {
            store.understand();
            if (question.trim()) send(question, true);
          }}
        />
      )}
    </KeyboardAvoidingView>
  );

  return (
    <View
      ref={page}
      onLayout={() => page.current?.measureInWindow((x, y) => setTop(y))}
      style={[styles.fill, { backgroundColor: c.background }]}
    >
      {header}
      {body}
    </View>
  );
}

// A new chat: what it's for, the situations to start from, and what stands in the way, if anything does
function Start({
  ai,
  ideas,
  books,
  coming,
  onAsk,
  onGetAI,
}: {
  ai: AIState;
  ideas: typeof SITUATIONS;
  books: number;
  coming: boolean;
  onAsk(question: string): void;
  onGetAI(): void;
}) {
  const c = useColors();
  // Where the AI can't answer, the reason takes the place of the question, so nothing promises what it can't do
  const why = ai === "ready" ? undefined : WHY[ai];
  return (
    <View>
      <View style={styles.start} testID={why ? `ask-why-${ai}` : undefined}>
        <Mark size={64} />
        <Text style={[styles.startTitle, { color: c.ink }]}>{why?.title ?? "What do you need to know?"}</Text>
        <Text style={[styles.startText, { color: c.mute }]}>
          {why?.text ?? "Ask in your own words. The answers come from your books, on this phone, with no internet."}
        </Text>
        {ai === "downloadable" ? (
          <Button testID="ask-get-ai" title="Get it" onPress={onGetAI} style={styles.startButton} />
        ) : ai === "downloading" ? (
          <ActivityIndicator color={c.mute} style={styles.startButton} />
        ) : null}
      </View>
      {books > 0 ? null : coming ? (
        <Prep
          testID="books-coming"
          title="Your books are on their way"
          text="Answers come from them once they're in. Reading, in the menu, shows how they're going."
        >
          <Button testID="see-books" title="See your books" onPress={() => router.navigate("/reading")} />
        </Prep>
      ) : (
        <ReadyCard />
      )}
      {ideas.length > 0 && ai === "ready" ? (
        <View style={styles.ideas}>
          {ideas.map((t, i) => (
            <Pressable
              key={t.question}
              testID={`try-${i}`}
              accessibilityRole="button"
              accessibilityLabel={t.question}
              onPress={() => onAsk(t.question)}
              style={({ pressed }) => [styles.idea, { backgroundColor: pressed ? c.pressed : c.cell }]}
            >
              <Icon name={t.icon} color={c.accent} size={20} />
              <Text style={[styles.ideaText, { color: c.ink }]}>{t.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

// Before the first question, in place of the box: what Ask is for, and that it can be wrong. Questions wait until it's
// understood, as the App Store and Google Play ask of an app that answers about health.
function Notice({ onUnderstood }: { onUnderstood(): void }) {
  const c = useColors();
  return (
    <SafeAreaView edges={["bottom"]} style={{ backgroundColor: c.background }}>
      <View style={[column, styles.composer]}>
        <View testID="ask-notice" style={[styles.notice, { backgroundColor: c.cell }]}>
          <View style={styles.noticeHead}>
            <Icon name="firstAid" color={c.accent} size={18} />
            <Text accessibilityRole="header" style={[styles.noticeTitle, { color: c.ink }]}>
              For when there&apos;s no other help
            </Text>
          </View>
          <Text style={[styles.noticeText, { color: c.mute }]}>
            Answers come from the AI on this phone, reading the books you downloaded. It can be wrong, and it isn&apos;t
            a doctor. If you can call for help, reach a doctor or get online, do that first. Check with a doctor before
            making medical decisions.
          </Text>
          <Button testID="ask-understood" title="I understand" onPress={onUnderstood} />
        </View>
      </View>
    </SafeAreaView>
  );
}

// The box at the bottom: the question, and the button that sends it, or stops the answer being written. With the box
// empty, the microphone takes its place, where the phone turns speech into text (speech.ts): what's said shows as it's
// heard, and goes in the box to send. While the phone is online, a band above it says the internet comes first; Ask
// still answers.
function Composer({
  field,
  value,
  onChange,
  onSend,
  onStop,
  writing,
  off,
  online,
  talk,
}: {
  field: React.RefObject<ComponentRef<typeof TextInput> | null>;
  value: string;
  onChange(text: string): void;
  onSend(): void;
  onStop(): void;
  writing: boolean;
  off: boolean; // no AI to answer: Ask says why
  online: boolean;
  talk: ReturnType<typeof useDictation>;
}) {
  const c = useColors();
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow", () =>
      setKeyboard(true),
    );
    const hide = Keyboard.addListener(Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide", () =>
      setKeyboard(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const can = writing || value.trim().length > 0;
  const listening = talk.state === "listening";
  const waiting = talk.state === "asking" || talk.state === "downloading";
  const mic = !off && talk.state !== "checking" && talk.state !== "unsupported" && (listening || waiting || !can);
  // Refused the microphone, which comes only from a tap on it: where to allow it
  useEffect(() => {
    if (talk.state === "denied") noMic();
  }, [talk.state]);
  function onMic() {
    if (talk.state === "denied") return noMic();
    if (talk.state === "needs-model")
      return Alert.alert(
        "Talk to type",
        "Your phone turns what you say into text itself, with no internet. It downloads what it needs for that, once.",
        [
          { text: "Not now", style: "cancel" },
          { text: "Download", onPress: talk.start },
        ],
      );
    talk.start();
  }
  return (
    // Clear of the home indicator or navigation bar, or right on the keyboard while it's up
    <SafeAreaView edges={keyboard ? [] : ["bottom"]} style={{ backgroundColor: c.background }} testID="ask-composer">
      <View style={[column, styles.composer]}>
        {online && !off ? (
          <View testID="ask-online" style={[styles.online, { backgroundColor: c.tint }]}>
            <Icon name="wifi" color={c.accent} size={15} />
            <Text style={[styles.onlineText, { color: c.ink }]}>
              You&apos;re online. Call for help or check a trusted health site first.
            </Text>
          </View>
        ) : null}
        <View style={[styles.box, { backgroundColor: c.cell, borderColor: c.line }]}>
          <TextInput
            ref={field}
            testID="ask-question"
            accessibilityLabel="Your question"
            value={listening ? joined(value, talk.text) : value}
            onChangeText={onChange}
            placeholder={
              off
                ? "Answers need the phone's AI"
                : listening
                  ? "Listening"
                  : talk.state === "downloading"
                    ? "Getting talk to type ready"
                    : talk.state === "error"
                      ? "It stopped listening. Try again, or type."
                      : "Ask anything"
            }
            editable={!off && !listening}
            placeholderTextColor={c.mute}
            selectionColor={c.accent}
            cursorColor={c.accent}
            multiline
            style={[styles.input, { color: c.ink }]}
          />
          {off ? null : mic ? (
            <Pressable
              testID="ask-talk"
              accessibilityRole="button"
              accessibilityLabel={listening ? "Stop listening" : "Say your question"}
              accessibilityState={{ busy: waiting }}
              disabled={waiting}
              hitSlop={space.s}
              onPress={listening ? talk.stop : onMic}
              style={[styles.send, { backgroundColor: listening ? c.accent : c.fill }]}
            >
              {waiting ? (
                <ActivityIndicator size="small" color={c.mute} />
              ) : (
                <Icon
                  name={listening ? "stop" : "mic"}
                  color={listening ? c.onAccent : c.ink}
                  size={listening ? 14 : 18}
                />
              )}
            </Pressable>
          ) : (
            <Pressable
              testID={writing ? "ask-stop" : "ask-send"}
              accessibilityRole="button"
              accessibilityLabel={writing ? "Stop" : "Send"}
              disabled={!can}
              hitSlop={space.s}
              onPress={writing ? onStop : onSend}
              style={[styles.send, { backgroundColor: can ? c.accent : c.fill }]}
            >
              <Icon name={writing ? "stop" : "send"} color={can ? c.onAccent : c.mute} size={writing ? 14 : 18} />
            </Pressable>
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}

function noMic() {
  Alert.alert("Tinfoil Kit can't use the microphone", "You can allow it in Settings.", [
    { text: "Not now", style: "cancel" },
    { text: "Open Settings", onPress: () => Linking.openSettings() },
  ]);
}

// One question and its answer
function TurnView({
  turn,
  onOpen,
  minHeight,
  onY,
}: {
  turn: Turn;
  onOpen(p: Passage): void;
  minHeight?: number;
  onY(y: number): void; // where it starts in the chat
}) {
  const c = useColors();
  const [passages, setPassages] = useState(false);
  const [reading, setReading] = useState(false);
  const [reported, setReported] = useState(false);
  const aloud = useRef(false); // this answer is being read, so it stops if the answer goes
  const answer = parts(turn.answer);
  useEffect(() => () => void (aloud.current && stopSpeaking()), []);
  function readAloud() {
    if (reading) return stopSpeaking();
    setReading(true);
    aloud.current = true;
    void speak(spoken(turn.answer)).finally(() => {
      aloud.current = false;
      setReading(false);
    });
  }
  const finished = turn.state === "done" || turn.state === "stopped" || turn.state === "failed";
  const cite = (n: number) => {
    const p = turn.passages[n - 1];
    if (p) onOpen(p);
  };
  // The nearest help the question calls for: in the warning, when the answer has one, or after the answer
  const help = answer.some((p) => p.kind === "warning");
  const near = <Nearby question={turn.question} inside={help} />;
  return (
    <View style={[styles.turn, { minHeight }]} onLayout={(e) => onY(e.nativeEvent.layout.y)}>
      <View style={[styles.asked, { backgroundColor: c.cell }]}>
        <Text style={[styles.askedText, { color: c.ink }]} selectable>
          {turn.question}
        </Text>
      </View>
      {turn.state === "searching" ? <Thinking text="Searching your books" /> : null}
      {turn.state === "writing" && !turn.answer ? (
        <Thinking text={turn.passages.length ? "Reading what it found" : "Nothing in your books on this"} />
      ) : null}
      {answer.length ? (
        <View testID="ask-answer">
          {answer.map((p, i) => (
            <AnswerPart key={i} part={p} onCite={cite}>
              {p.kind === "warning" ? near : null}
            </AnswerPart>
          ))}
        </View>
      ) : null}
      {turn.state === "failed" ? (
        <Text style={[styles.para, { color: c.mute }]}>
          {turn.why === "ERR_AI_REFUSED"
            ? "The phone's AI wouldn't answer this one. The passages below are from your books."
            : "The phone's AI didn't answer this one. The passages below are from your books."}
        </Text>
      ) : null}
      {turn.state === "stopped" ? <Text style={[styles.stopped, { color: c.mute }]}>Stopped</Text> : null}
      {!help && turn.state === "done" && turn.answer ? near : null}
      {finished && turn.answer ? (
        <>
          {turn.passages.length > 0 ? <Chips passages={turn.passages} onOpen={onOpen} /> : null}
          <View style={styles.actions}>
            <Action
              icon={reading ? "stop" : "speaker"}
              label={reading ? "Stop reading" : "Read aloud"}
              onPress={readAloud}
            />
            {turn.passages.length > 0 ? (
              <Action
                icon="quote"
                label={passages ? "Hide the passages" : "Show the passages"}
                onPress={() => setPassages(!passages)}
              />
            ) : null}
            <Action
              icon="share"
              label="Share"
              onPress={() => Share.share({ message: `${turn.question}\n\n${turn.answer}` })}
            />
          </View>
          <View style={styles.footnote}>
            <Text style={[styles.note, { color: c.mute }]}>
              AI can be wrong. Not medical advice: see a doctor when you can.
            </Text>
            <Action
              icon="flag"
              label={reported ? "Reported" : "Report"}
              testID="ask-report"
              onPress={
                reported
                  ? undefined
                  : () =>
                      Alert.alert(
                        "Report this answer?",
                        "The question, the answer and the titles of the passages it read go to Tinfoil Kit, so " +
                          "answers can get better. Nothing that says who you are goes with them.",
                        [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Report",
                            onPress: () => {
                              reportAnswer(turn);
                              setReported(true);
                            },
                          },
                        ],
                      )
              }
            />
          </View>
        </>
      ) : null}
      {finished && turn.passages.length > 0 && (passages || !turn.answer) ? (
        <View style={styles.bleed}>
          <Group label="From your books">
            {turn.passages.map((p, i) => (
              <Source
                key={`${p.book}${p.page}`}
                testID={`passage-${i}`}
                n={i + 1}
                passage={p}
                question={turn.question}
                onPress={() => onOpen(p)}
              />
            ))}
          </Group>
        </View>
      ) : null}
      {finished && turn.passages.length === 0 && !turn.answer ? (
        <Text style={[styles.para, { color: c.mute }]}>Nothing in your books on this. Try other words.</Text>
      ) : null}
    </View>
  );
}

function AnswerPart({ part, onCite, children }: { part: Part; onCite(n: number): void; children?: React.ReactNode }) {
  const c = useColors();
  if (part.kind === "warning")
    return (
      <View style={[styles.warning, { backgroundColor: c.tint }]}>
        <View style={styles.warningHead}>
          <Icon name="warning" color={c.accent} size={16} />
          <Text style={[styles.warningTitle, { color: c.accent }]}>Get help now if</Text>
        </View>
        {part.signs.map((s) => (
          <View key={s} style={styles.signRow}>
            <Text style={[styles.sign, { color: c.ink }]}>•</Text>
            <Text
              style={[styles.sign, styles.fill, { color: c.ink }]}
            >{`${s.charAt(0).toUpperCase()}${s.slice(1)}`}</Text>
          </View>
        ))}
        {children}
        <Pressable
          accessibilityRole="button"
          onPress={() => Linking.openURL(`tel:${emergencyNumber()}`)}
          style={({ pressed }) => [styles.call, { backgroundColor: pressed ? c.pressed : c.cell }]}
        >
          <Icon name="call" color={c.accent} size={14} />
          <Text style={[styles.callText, { color: c.accent }]}>Call {emergencyNumber()} if you can</Text>
        </Pressable>
      </View>
    );
  if (part.kind === "step")
    return (
      <View style={styles.step}>
        <View style={[styles.stepNumber, { backgroundColor: c.tint }]}>
          <Text style={[styles.stepNumberText, { color: c.accent }]}>{part.n}</Text>
        </View>
        <Text style={[styles.stepText, { color: c.ink }]} selectable>
          <Cited text={part.text} onCite={onCite} />
        </Text>
      </View>
    );
  if (part.kind === "general")
    return (
      <View style={styles.general}>
        <Text style={[styles.generalLabel, { color: c.mute }]}>Not from your books</Text>
        <Text style={[styles.para, { color: c.ink }]} selectable>
          {part.text}
        </Text>
      </View>
    );
  return (
    <Text style={[styles.para, { color: c.ink }]} selectable>
      <Cited text={part.text} onCite={onCite} />
    </Text>
  );
}

// Each [n] in orange, opening the passage it comes from
function Cited({ text, onCite }: { text: string; onCite(n: number): void }) {
  const c = useColors();
  return text.split(/(\s?\[\d+\])/).map((bit, i) =>
    i % 2 ? (
      <Text key={i} style={[styles.cite, { color: c.accent }]} onPress={() => onCite(Number(bit.replace(/\D/g, "")))}>
        {` ${bit.trim()}`}
      </Text>
    ) : (
      bit
    ),
  );
}

// The passages the answer cites, as a row of small cards, each opening its page
function Chips({ passages, onOpen }: { passages: Passage[]; onOpen(p: Passage): void }) {
  const c = useColors();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.chipRow}
      contentContainerStyle={styles.chips}
    >
      {passages.map((p, i) => (
        <Pressable
          key={`${p.book}${p.page}`}
          accessibilityRole="button"
          accessibilityLabel={`Source ${i + 1}: ${p.title}, ${p.bookTitle}`}
          onPress={() => onOpen(p)}
          style={({ pressed }) => [styles.chip, { backgroundColor: pressed ? c.pressed : c.cell }]}
        >
          <View style={[styles.chipNumber, { backgroundColor: c.accent }]}>
            <Text style={[styles.chipNumberText, { color: c.onAccent }]}>{i + 1}</Text>
          </View>
          <View style={styles.chipWords}>
            <Text style={[styles.chipTitle, { color: c.ink }]} numberOfLines={1}>
              {p.title}
            </Text>
            <Text style={[styles.chipBook, { color: c.mute }]} numberOfLines={1}>
              {p.bookTitle}
            </Text>
          </View>
        </Pressable>
      ))}
    </ScrollView>
  );
}

// A report, which the person chose to send: the question, the passages' titles and the answer, as feedback to Sentry
function reportAnswer(t: Turn) {
  const read = t.passages.map((p, i) => `[${i + 1}] ${p.title} (${p.bookTitle})`).join("\n");
  sendFeedback(
    [`Question: ${t.question}`, read && `Passages:\n${read}`, `Answer: ${t.answer}`].filter(Boolean).join("\n\n"),
    {
      tags: { kind: "report" },
    },
  );
}

function Action({
  icon,
  label,
  onPress,
  testID,
}: {
  icon: keyof typeof icons;
  label: string;
  onPress?: () => void; // none once it's done, such as a report sent
  testID?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !onPress }}
      disabled={!onPress}
      onPress={onPress}
      hitSlop={space.xs}
      style={({ pressed }) => [styles.action, { opacity: pressed ? 0.6 : 1 }]}
    >
      <Icon name={icon} color={c.mute} size={15} />
      <Text style={[styles.actionText, { color: c.mute }]}>{label}</Text>
    </Pressable>
  );
}

// The nearest place the question calls for, from the map's road data, with the way there on the map
function Nearby({ question, inside }: { question: string; inside?: boolean }) {
  const c = useColors();
  const { map } = useKit();
  const want = NEARBY.find((n) => n.words.test(question));
  const [found, setFound] = useState<Found>();
  useEffect(() => {
    const file = roadsFile();
    const at = here();
    if (!want || !file || !at) return;
    let on = true;
    roadsNearest(file, want.kind, at, 1)
      .then((f) => on && setFound(f[0]))
      .catch(() => {}); // no card
    return () => {
      on = false;
    };
  }, [want]);
  if (!want || !found) return null;
  const imperial = placeOf(map?.place ?? "")?.imperial ?? true;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${want.label}: ${foundName(found)}, ${foundLine(found, imperial)}`}
      accessibilityHint="Shows the way there on the map"
      onPress={() => {
        setTrip({ mode: getTrip().mode, to: found });
        router.navigate("/map");
      }}
      style={({ pressed }) => [
        styles.place,
        inside && styles.inside,
        { backgroundColor: pressed ? c.pressed : c.cell },
      ]}
    >
      <View style={[styles.placeIcon, { backgroundColor: c.tint }]}>
        <Icon name={want.icon} color={c.accent} size={18} />
      </View>
      <View style={styles.fill}>
        <Text style={[styles.placeLabel, { color: c.mute }]}>{want.label}</Text>
        <Text style={[styles.placeName, { color: c.ink }]} numberOfLines={1}>
          {foundName(found)}
        </Text>
        <Text style={[styles.placeLine, { color: c.mute }]} numberOfLines={1}>
          {foundLine(found, imperial)}
        </Text>
      </View>
      <View style={[styles.go, { backgroundColor: c.accent }]}>
        <Icon name="directions" color={c.onAccent} size={18} />
      </View>
    </Pressable>
  );
}

// The globe in its tinfoil hat, the hat tipping now and then while the phone works
const BRIM = "50.5% 48.1%"; // the middle of the hat's brim, as in the opening (splash.tsx)
function Mark({ size, busy }: { size: number; busy?: boolean }) {
  const still = useStill();
  const [tip] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!busy || still) return;
    const run = Animated.loop(
      Animated.sequence([
        Animated.timing(tip, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.delay(120),
        Animated.spring(tip, { toValue: 0, stiffness: 360, damping: 16, useNativeDriver: true }),
        Animated.delay(500),
      ]),
    );
    run.start();
    return () => run.stop();
  }, [busy, still, tip]);
  const layer = { position: "absolute" as const, width: size, height: size };
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Image source={require("../../assets/splash-globe.png")} style={layer} />
      <Animated.Image
        source={require("../../assets/splash-hat.png")}
        style={[
          layer,
          {
            transformOrigin: BRIM,
            transform: [
              { translateY: tip.interpolate({ inputRange: [0, 1], outputRange: [0, -size / 8] }) },
              { rotate: tip.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-16deg"] }) },
            ],
          },
        ]}
      />
    </View>
  );
}

function Thinking({ text }: { text: string }) {
  const c = useColors();
  return (
    <View style={styles.thinking} accessibilityLiveRegion="polite">
      <Mark size={28} busy />
      <Text style={[styles.thinkingText, { color: c.mute }]}>{text}</Text>
    </View>
  );
}

// A passage's words for its card: not its title again, and its lines run together as sentences
function snippet(p: Passage): string {
  const lines = p.text
    .split("\n")
    .map((l) => l.replace(/^[-•]\s+/, "").trim())
    .filter(Boolean);
  if (lines[0]?.toLowerCase() === p.title.toLowerCase()) lines.shift();
  return lines.map((l) => (/[.!?:;,]$/.test(l) ? l : `${l}.`)).join(" ");
}

// One passage: its number, which the answer cites, its page and book, and its words, the question's in ink
function Source({
  n,
  passage: p,
  question,
  onPress,
  testID,
}: {
  n: number;
  passage: Passage;
  question: string;
  onPress(): void;
  testID: string;
}) {
  const c = useColors();
  const stems = keywords(question).map((w) => w.slice(0, Math.max(4, w.length - 2)).toLowerCase());
  const text = snippet(p);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      android_ripple={{ color: c.pressed }}
      style={({ pressed }) => (pressed && Platform.OS !== "android" ? { backgroundColor: c.pressed } : null)}
    >
      <View style={styles.source}>
        <View style={[styles.number, { backgroundColor: c.accent }]}>
          <Text style={[styles.numberText, { color: c.onAccent }]}>{n}</Text>
        </View>
        <View style={styles.fill}>
          <Text style={[styles.title, { color: c.ink }]} numberOfLines={2}>
            {p.title}
          </Text>
          <View style={styles.where}>
            <Icon name={p.file ? "document" : "book"} color={c.mute} size={12} />
            <Text style={[styles.meta, { color: c.mute }]} numberOfLines={1}>
              {[p.bookTitle, p.file?.toUpperCase(), p.by].filter(Boolean).join(" · ")}
            </Text>
          </View>
          {text ? (
            <Text style={[styles.text, { color: c.mute }]} numberOfLines={4}>
              {text.split(/([\p{L}\p{N}][\p{L}\p{N}'’-]*)/u).map((part, i) =>
                i % 2 && stems.some((s) => part.toLowerCase().startsWith(s)) ? (
                  <Text key={i} style={[styles.mark, { color: c.ink }]}>
                    {part}
                  </Text>
                ) : (
                  part
                ),
              )}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { paddingTop: space.s, paddingBottom: space.l },
  start: {
    alignItems: "center",
    paddingHorizontal: space.xl,
    paddingTop: space.xl,
    paddingBottom: space.l,
    gap: space.s,
  },
  startTitle: { fontSize: 22, fontWeight: "700", textAlign: "center", marginTop: space.s },
  startText: { fontSize: 15, lineHeight: 21, textAlign: "center" },
  startButton: { marginTop: space.s },
  ideas: { flexDirection: "row", flexWrap: "wrap", gap: space.s, paddingHorizontal: space.l, marginTop: space.s },
  idea: {
    flexBasis: "47%",
    flexGrow: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    borderRadius: radius.group,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  ideaText: { flexShrink: 1, fontSize: 15, fontWeight: "600" },
  composer: { paddingHorizontal: space.m, paddingTop: space.s, paddingBottom: space.s },
  box: {
    flexDirection: "row",
    alignItems: "flex-end",
    borderRadius: 22,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: space.l,
    paddingRight: 6,
    paddingVertical: 6,
  },
  input: { flex: 1, fontSize: 17, maxHeight: 120, paddingTop: 7, paddingBottom: 7, marginRight: space.s },
  send: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  turn: { paddingHorizontal: space.l, paddingTop: space.m, paddingBottom: space.s },
  asked: {
    alignSelf: "flex-end",
    maxWidth: "85%",
    borderRadius: 18,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    paddingVertical: 9,
    marginBottom: space.m,
  },
  askedText: { fontSize: 17, lineHeight: 23 },
  thinking: { flexDirection: "row", alignItems: "center", gap: space.s, paddingVertical: space.s },
  thinkingText: { fontSize: 15 },
  para: { fontSize: 17, lineHeight: 24, marginBottom: space.s },
  stopped: { fontSize: 13, marginTop: space.xs },
  warning: { borderRadius: 14, borderCurve: "continuous", padding: 14, marginBottom: space.m, gap: 4 },
  warningHead: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 2 },
  warningTitle: { fontSize: 15, fontWeight: "700" },
  signRow: { flexDirection: "row", gap: space.s },
  sign: { fontSize: 16, lineHeight: 22 },
  call: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    borderRadius: 16,
    paddingHorizontal: space.m,
    paddingVertical: 7,
    marginTop: space.s,
  },
  callText: { fontSize: 15, fontWeight: "600" },
  step: { flexDirection: "row", gap: space.m, marginBottom: space.m },
  stepNumber: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -1,
  },
  stepNumberText: { fontSize: 14, fontWeight: "700", fontVariant: ["tabular-nums"] },
  stepText: { flex: 1, fontSize: 17, lineHeight: 24 },
  general: { marginBottom: space.s },
  generalLabel: { fontSize: 13, fontWeight: "600", textTransform: "uppercase", marginBottom: 2 },
  cite: { fontSize: 13, fontWeight: "700" },
  chipRow: { marginHorizontal: -space.l },
  chips: { gap: space.s, paddingVertical: space.xs, paddingHorizontal: space.l },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    borderRadius: 12,
    borderCurve: "continuous",
    paddingLeft: space.s,
    paddingRight: space.m,
    paddingVertical: space.s,
  },
  chipNumber: { width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  chipNumberText: { fontSize: 12, fontWeight: "700" },
  chipWords: { maxWidth: 190 },
  chipTitle: { fontSize: 14, fontWeight: "600" },
  chipBook: { fontSize: 12 },
  actions: { flexDirection: "row", gap: space.l, marginTop: space.s },
  action: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: space.xs },
  actionText: { fontSize: 14 },
  place: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    borderRadius: 14,
    borderCurve: "continuous",
    padding: space.m,
    marginBottom: space.m,
  },
  inside: { marginTop: space.s, marginBottom: 0 },
  bleed: { marginHorizontal: -space.l, marginTop: space.m },
  placeIcon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  placeLabel: { fontSize: 12, fontWeight: "600", textTransform: "uppercase" },
  placeName: { fontSize: 16, fontWeight: "600" },
  placeLine: { fontSize: 13 },
  go: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  footnote: { flexDirection: "row", alignItems: "center", gap: space.m, marginTop: space.xs },
  note: { flex: 1, fontSize: 13, lineHeight: 18 },
  notice: { borderRadius: radius.group, borderCurve: "continuous", padding: space.l, gap: space.s },
  noticeHead: { flexDirection: "row", alignItems: "center", gap: space.s },
  noticeTitle: { flexShrink: 1, fontSize: 17, fontWeight: "700" },
  noticeText: { fontSize: 15, lineHeight: 21, marginBottom: space.xs },
  online: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    borderRadius: 12,
    borderCurve: "continuous",
    paddingHorizontal: space.m,
    paddingVertical: space.s,
    marginBottom: space.s,
  },
  onlineText: { flex: 1, fontSize: 13, lineHeight: 18 },
  source: { flexDirection: "row", gap: space.m, paddingHorizontal: space.l, paddingVertical: 14 },
  number: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", marginTop: 1 },
  numberText: { fontSize: 13, fontWeight: "700", fontVariant: ["tabular-nums"] },
  title: { fontSize: 17, fontWeight: "600" },
  where: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 3, marginBottom: 5 },
  meta: { flexShrink: 1, fontSize: 13 },
  text: { fontSize: 15, lineHeight: 21 },
  mark: { fontWeight: "600" },
});
