import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Alert, Linking, Share } from "react-native";

import { closeMenu, Frame } from "@/components/menu";
import { PermissionPopUp } from "@/components/permission";
import { MODEL, starter } from "@/kit/catalog";
import { chats, openChat } from "@/kit/chats";
import { fake } from "@/kit/qa";
import { getTrip } from "@/kit/roads";
import { SAID } from "@/kit/speech";
import { store } from "@/kit/store";
import { book } from "@/kit/test-zim";
import type { Found } from "../../modules/kit-files";

import { Ask } from "./ask";

const mockPush = jest.fn();
const mockNavigate = jest.fn();
const mockOpened: string[] = [];
const mockSurvival = book([
  {
    ns: "C",
    path: "Water_purification",
    title: "Water purification",
    body: "<p><b>Water purification</b> makes water safe to drink.</p><p>Bring water to a rolling boil for 1 minute.</p>",
  },
  {
    ns: "C",
    path: "Bleeding",
    title: "Bleeding",
    body: "<p>To stop bleeding from a cut, press hard on the wound with a clean cloth for 10 minutes.</p>",
  },
]);

let mockAI = "ready"; // what the phone's built-in AI can do
let mockFits = false; // whether the phone can run the AI the app downloads
type Writing = { done: Promise<string>; stop(): void };
const mockStream =
  jest.fn<(instructions: string, prompt: string, onText: (text: string) => void, model?: string) => Writing>();
let mockHere: [number, number] | undefined; // where the map last found the person
const mockSpeak = jest.fn<(text: string) => Promise<boolean>>(async () => true);
const mockPrint = jest.fn(async (_html: string, _name: string) => {});
const mockCopy = jest.fn((_text: string) => {});
const mockNearest = jest.fn<(file: string, kind: string, near: [number, number], limit: number) => Promise<Found[]>>();
const mockFeedback = jest.fn<(message: string, o?: { tags?: Record<string, string> }) => void>();

// The AI writes its answer in two goes, then it's done
const writes = (answer: string) =>
  mockStream.mockImplementationOnce((_i, _p, onText) => {
    onText(answer.slice(0, 20));
    onText(answer);
    return { done: Promise.resolve(answer), stop() {} };
  });

// Online, as a phone says once it knows: in tests the phone never says
let mockReachable = true;
jest.mock("expo-network", () => ({
  ...jest.requireActual<object>("expo-network"),
  useNetworkState: () => ({ isInternetReachable: mockReachable }),
}));
jest.mock("expo-router", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  const { Pressable } = jest.requireActual<typeof import("react-native")>("react-native");
  // The header's buttons, drawn where the test can press them: iOS's bar buttons
  const Toolbar = ({ children }: { children: ReactNode }) => children;
  Toolbar.Button = (props: { accessibilityLabel: string; onPress(): void }) =>
    createElement(Pressable, { accessibilityRole: "button", ...props });
  Toolbar.View = ({ children }: { children: ReactNode }) => children;
  // More's choices, as if it were open
  Toolbar.Menu = ({ children }: { children: ReactNode }) => children;
  Toolbar.MenuAction = ({ children, onPress }: { children: string; onPress(): void }) =>
    createElement(Pressable, { accessibilityRole: "button", accessibilityLabel: children, onPress });
  return {
    router: {
      push: (to: unknown) => mockPush(to),
      navigate: (to: unknown) => mockNavigate(to),
      back: () => {},
    },
    Stack: { Screen: () => null, Toolbar },
    useFocusEffect: (effect: () => () => void) =>
      jest.requireActual<typeof import("react")>("react").useEffect(effect, [effect]),
    usePathname: () => "/",
  };
});
jest.mock("expo-router/react-navigation", () => ({ useHeaderHeight: () => 0 }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("../../modules/kit-files", () => ({
  aiState: async () => mockAI,
  aiFits: () => mockFits,
  aiStream: (instructions: string, prompt: string, onText: (text: string) => void, model?: string) =>
    mockStream(instructions, prompt, onText, model),
  useMetered: () => false,
  roadsNearest: (file: string, kind: string, near: [number, number], limit: number) =>
    mockNearest(file, kind, near, limit),
  speak: (text: string) => mockSpeak(text),
  stopSpeaking: () => {},
  dictationState: async () => "none", // no talking to type, unless the testing menu pretends it
  canPrint: () => true,
  printHTML: (html: string, name: string) => mockPrint(html, name),
  canCopy: () => true,
  copyText: (text: string) => mockCopy(text),
}));
jest.mock("@/kit/roads", () => ({
  ...jest.requireActual<object>("@/kit/roads"),
  here: () => mockHere,
  roadsFile: () => (mockHere ? "/roads/roads.bin" : undefined),
}));
jest.mock("@/kit/downloads", () => ({ libraryPath: () => "/library" }));
jest.mock("@/kit/sentry", () => ({
  report: () => {},
  sendFeedback: (message: string, o?: { tags?: Record<string, string> }) => mockFeedback(message, o),
}));
jest.mock("@/kit/books", () => {
  const { Zim } = jest.requireActual<typeof import("@/kit/zim")>("@/kit/zim");
  return {
    ...jest.requireActual<object>("@/kit/books"),
    openBook: (path: string) => (mockOpened.push(path), new Zim(mockSurvival)),
  };
});

const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const call = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });

beforeEach(async () => {
  mockAI = "ready";
  mockReachable = true;
  mockFits = false;
  mockHere = undefined;
  mockStream.mockClear();
  mockFeedback.mockClear();
  await act(async () => {
    store.startOver(false);
    store.understand(); // past the notice, but in its own test
    chats.clear();
    openChat(undefined);
  });
});

// A book on the phone, ready to read
async function withBook(match = "") {
  const b = starter.find((x) => x.id.includes(match)) ?? starter[0];
  await act(async () => {
    store.queue(b.id);
    store.update(b.id, { status: "ready", file: "survival.zim" });
  });
  return b;
}

async function ask(question: string) {
  const user = userEvent.setup();
  await user.type(await screen.findByPlaceholderText("Ask anything"), question);
  await user.press(screen.getByTestId("ask-send"));
}

test("the app opens on Ask, which offers the download guide first, then shows how the downloads are going", async () => {
  const user = userEvent.setup();
  await render(<Ask />);
  expect(screen.queryByText("What do you need to know?")).toBeNull(); // nothing to ask from yet: the card in its place
  expect(screen.getByText("Get your phone ready")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Choose what to download" }));
  expect(mockPush).toHaveBeenCalledWith("/guide");
  await user.press(screen.getByRole("button", { name: "See all downloads" }));
  expect(mockNavigate).toHaveBeenCalledWith("/downloads"); // a page over the tabs, also in Settings

  await act(async () => store.queue(starter[0].id));
  expect(screen.queryByTestId("ready-card")).toBeNull();
  expect(screen.getByText("Getting your phone ready")).toBeOnTheScreen();
  expect(screen.getByText("You can ask once your books are in.")).toBeOnTheScreen();
  mockNavigate.mockClear();
  await user.press(screen.getByRole("button", { name: "See downloads" }));
  expect(mockNavigate).toHaveBeenCalledWith("/downloads");
});

test("once the books are in, the card gives way to the question, though the map is still on its way", async () => {
  await render(<Ask />);
  await act(async () => {
    store.queue(starter[0].id);
    store.getMap("us/rhode-island");
  });
  expect(screen.getByTestId("ask-getting")).toBeOnTheScreen();
  await act(async () => store.update(starter[0].id, { status: "ready", file: "survival.zim" }));
  expect(screen.queryByTestId("ask-getting")).toBeNull();
  expect(screen.getByText("What do you need to know?")).toBeOnTheScreen();
  expect(store.get().mapDownload).toMatchObject({ status: "queued" }); // on the Map tab, with its own band
});

test("before the first question, a notice: for when there's no other help, and it can be wrong; Ask waits for it", async () => {
  await act(async () => store.startOver(false));
  await withBook("water");
  const user = userEvent.setup();
  await render(<Ask />);
  expect(await screen.findByTestId("ask-notice")).toHaveTextContent(/It can be wrong, and it isn't a doctor/);
  expect(screen.getByPlaceholderText("Ask anything")).toBeOnTheScreen(); // the box stays, under the notice

  // A situation tapped waits for it, and is asked once it's understood
  writes("1. Boil it [1].");
  await user.press(await screen.findByRole("button", { name: "How do I make water safe to drink?" }));
  expect(mockStream).not.toHaveBeenCalled();
  await user.press(screen.getByRole("button", { name: "I understand" }));
  expect(await screen.findByText(/Boil it/)).toBeOnTheScreen();
  expect(store.get().understood).toBe(true);
  expect(screen.queryByTestId("ask-notice")).toBeNull();
  expect(screen.getByPlaceholderText("Ask anything")).toBeOnTheScreen();
});

test("offline, the line under the box says AI can make mistakes, in place of the band", async () => {
  mockReachable = false;
  await withBook();
  await render(<Ask />);
  expect(await screen.findByTestId("ask-careful")).toHaveTextContent("AI can make mistakes. It isn't medical advice.");
  expect(screen.queryByTestId("ask-online")).toBeNull();
});

test("with no AI to answer, there's no notice: Ask says why", async () => {
  await act(async () => store.startOver(false));
  mockAI = "none";
  await render(<Ask />);
  expect(await screen.findByText("This iPhone can't run the AI")).toBeOnTheScreen();
  expect(screen.queryByTestId("ask-notice")).toBeNull();
});

test("More at the top shows the first run's slides again, and Menu the menu, with the chats before", async () => {
  const user = userEvent.setup();
  await render(
    <Frame on>
      <Ask />
    </Frame>,
  );
  await user.press(screen.getByRole("button", { name: "How it works" }));
  expect(mockPush).toHaveBeenCalledWith("/intro");
  await user.press(screen.getByRole("button", { name: "Menu" }));
  expect(screen.getByTestId("menu-new")).toBeOnTheScreen();
  await act(async () => closeMenu());
  // The chat's scroll bar at its right edge: iOS's safe area, laid out while the menu held the screen over, put it
  // the menu's width in
  expect(screen.getByTestId("chat").props).toMatchObject({ automaticallyAdjustsScrollIndicatorInsets: false });
});

test("a question searches the books, and the phone's AI writes its answer as it goes: steps, each citing its passage", async () => {
  const b = await withBook();
  const user = userEvent.setup();
  await render(<Ask />);
  writes("1. Bring water to a rolling boil for 1 minute [1].\n2. Let it cool, covered.");
  await ask("How do I purify water?");
  expect(await screen.findByTestId("ask-answer")).toHaveTextContent(/rolling boil for 1 minute/); // its source says it too
  expect(screen.getAllByText("How do I purify water?")).toHaveLength(2); // the chat's title, and the question above its answer
  expect(screen.getByText("Let it cool, covered.")).toBeOnTheScreen();
  expect(mockOpened).toContain("/library/survival.zim");
  const [instructions, prompt] = mockStream.mock.calls[0];
  expect(instructions).toContain("never invent one");
  expect(prompt).toContain('[1] "Water purification"');
  expect(prompt).toContain("Question: How do I purify water?");
  expect(chats.all()[0]).toMatchObject({ title: "How do I purify water?", turns: [{ state: "done" }] });

  // Its sources under it, each opening its page
  expect(screen.getByText("From your books")).toBeOnTheScreen();
  await user.press(screen.getByTestId("passage-0"));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/book/[id]",
    params: { id: b.id, page: "/Water_purification", from: "ask" },
  });

  // Read aloud, in the phone's own voice
  await user.press(screen.getByRole("button", { name: "Read aloud" }));
  expect(mockSpeak).toHaveBeenCalledWith(
    "Step 1. Bring water to a rolling boil for 1 minute.\nStep 2. Let it cool, covered.",
  );

  // Share sends the question and answer, with the line about mistakes
  await user.press(screen.getByRole("button", { name: "Share" }));
  expect(share).toHaveBeenCalledWith({
    message:
      "How do I purify water?\n\n1. Bring water to a rolling boil for 1 minute [1].\n2. Let it cool, covered.\n\n" +
      "AI can make mistakes. It isn't medical advice.",
  });

  // Print, on the phone's print screen: the question, the answer, its sources and the line about mistakes
  await user.press(screen.getByRole("button", { name: "Print" }));
  const [html, name] = mockPrint.mock.calls[0];
  expect(name).toBe("How do I purify water?");
  expect(html).toContain("<h1>How do I purify water?</h1>");
  expect(html).toContain("<b>2.</b> Let it cool, covered.");
  expect(html).toContain(`[1] Water purification, ${b.title}`);
  expect(html).toContain("AI can make mistakes. It isn&#39;t medical advice.");

  // Copy puts the answer, with the line about mistakes, on the phone's clipboard, and says so for a moment
  await user.press(screen.getByRole("button", { name: "Copy" }));
  expect(mockCopy).toHaveBeenCalledWith(
    "1. Bring water to a rolling boil for 1 minute [1].\n2. Let it cool, covered.\n\n" +
      "AI can make mistakes. It isn't medical advice.",
  );
  expect(screen.getByRole("button", { name: "Copied" })).toBeOnTheScreen();

  // A follow-up carries the chat so far, and searches with the question before it
  writes("Boil it for 3 minutes above 2,000 metres [1].");
  await ask("And at altitude?");
  expect(await screen.findByText(/3 minutes above/)).toBeOnTheScreen();
  expect(mockStream.mock.calls[1][1]).toContain("Earlier in this chat:\nUser: How do I purify water?\nYou: 1. Bring");
  expect(chats.all()).toHaveLength(1);
  expect(chats.all()[0].turns).toHaveLength(2);

  // More, at the top, shares or prints the whole chat
  await user.press(screen.getByRole("button", { name: "Share chat" }));
  expect(share).toHaveBeenLastCalledWith({
    message:
      "How do I purify water?\n\n1. Bring water to a rolling boil for 1 minute [1].\n2. Let it cool, covered.\n\n" +
      "And at altitude?\n\nBoil it for 3 minutes above 2,000 metres [1].\n\nAI can make mistakes. It isn't medical advice.",
  });
  await user.press(screen.getByRole("button", { name: "Print chat" }));
  const [whole, named] = mockPrint.mock.calls.at(-1)!;
  expect(named).toBe("How do I purify water?");
  expect(whole).toContain("<h2>How do I purify water?</h2>");
  expect(whole).toContain("<h2>And at altitude?</h2>");

  // Online, one band above the box: the internet first, and that AI can make mistakes, with no line under the box;
  // under each answer, Report
  expect(screen.getByTestId("ask-online")).toHaveTextContent(
    "You're online. Call for help or check a trusted health site first. AI can make mistakes.",
  );
  expect(screen.queryByTestId("ask-careful")).toBeNull();
  await user.press(screen.getAllByRole("button", { name: "Report" })[0]);
  const [title, , buttons] = alert.mock.calls.at(-1)!;
  expect(title).toBe("Report this answer?");
  expect(mockFeedback).not.toHaveBeenCalled();
  await act(async () => buttons!.find((b) => b.text === "Report")!.onPress!());
  expect(mockFeedback).toHaveBeenCalledWith(
    `Question: How do I purify water?\n\nPassages:\n[1] Water purification (${b.title})\n\n` +
      "Answer: 1. Bring water to a rolling boil for 1 minute [1].\n2. Let it cool, covered.",
    { tags: { kind: "report" } },
  );
  expect(screen.getByRole("button", { name: "Reported" })).toBeDisabled();

  // New chat: a fresh start, with the last one kept
  await user.press(screen.getByRole("button", { name: "New chat" }));
  expect(screen.getByText("What do you need to know?")).toBeOnTheScreen();
  expect(chats.all()).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Delete chat" })).toBeNull(); // nothing to delete yet

  // Delete chat, from More in the chat, asks first
  await act(async () => openChat(chats.all()[0].id));
  await user.press(screen.getByRole("button", { name: "Delete chat" }));
  const [asked, , choices] = alert.mock.calls.at(-1)!;
  expect(asked).toBe('Delete "How do I purify water?"?');
  await act(async () => choices!.find((b) => b.text === "Delete")!.onPress!());
  expect(chats.all()).toHaveLength(0);
  expect(screen.getByText("What do you need to know?")).toBeOnTheScreen();
});

test("Stop ends the answer where it is, and when the AI won't answer the passages show instead", async () => {
  await withBook();
  const user = userEvent.setup();
  await render(<Ask />);
  mockStream.mockImplementationOnce((_i, _p, onText) => {
    let fail = (_e: Error) => {};
    const done = new Promise<string>((_, reject) => (fail = reject));
    onText("1. Bring water to a boil");
    return { done, stop: () => fail(Object.assign(new Error("Stopped"), { code: "ERR_AI_STOPPED" })) };
  });
  await ask("How do I purify water?");
  await user.press(await screen.findByRole("button", { name: "Stop" }));
  expect(await screen.findByText("Stopped")).toBeOnTheScreen();
  expect(screen.getByText("Bring water to a boil")).toBeOnTheScreen();

  mockStream.mockImplementationOnce(() => ({
    done: Promise.reject(Object.assign(new Error("guardrail"), { code: "ERR_AI_REFUSED" })),
    stop() {},
  }));
  await ask("How do I purify water?");
  expect(await screen.findByText(/wouldn't answer this one/)).toBeOnTheScreen();
  expect(screen.getAllByText("From your books")).toHaveLength(2); // under the stopped answer, and in its place
  expect(screen.getAllByTestId("passage-0")[1]).toHaveTextContent(/Water purification/);
});

test("situations to start from, for the books on this phone: a tap asks one", async () => {
  await withBook("water");
  const user = userEvent.setup();
  await render(<Ask />);
  writes("1. Boil it [1].");
  expect(await screen.findByText("Make water safe")).toBeOnTheScreen();
  expect(screen.queryByText("Stop bleeding")).toBeNull(); // no medical book on this phone
  await user.press(screen.getByRole("button", { name: "How do I make water safe to drink?" }));
  expect(await screen.findByText(/Boil it/)).toBeOnTheScreen();
  expect(screen.getAllByText("How do I make water safe to drink?")).toHaveLength(2); // the chat's title, and the question
  expect(screen.queryByText("Make water safe")).toBeNull();
});

test("talk to type: what's said shows as it's heard, and goes in the box to send", async () => {
  await withBook();
  fake({ dictation: "ready" });
  const user = userEvent.setup();
  await render(
    <>
      <Ask />
      <PermissionPopUp />
    </>,
  );
  await user.press(await screen.findByRole("button", { name: "Say your question" }));
  await user.press(await screen.findByRole("button", { name: "Stop listening" }));
  expect(screen.getByTestId("ask-question").props.value).toBe(SAID);
  writes("1. Boil it [1].");
  await user.press(screen.getByTestId("ask-send"));
  expect(await screen.findByText(/Boil it/)).toBeOnTheScreen();
  expect(chats.all()[0].turns[0].question).toBe(SAID);

  // The microphone not allowed: where to turn it on; and the phone's speech model, downloaded once asked for
  await act(async () => fake({ dictation: "denied" }));
  await user.press(screen.getByRole("button", { name: "New chat" }));
  await user.press(await screen.findByRole("button", { name: "Say your question" }));
  expect(await screen.findByText("The microphone is off")).toBeOnTheScreen();
  await user.press(screen.getByText("Not now"));
  await act(async () => fake({ dictation: "download" }));
  await user.press(await screen.findByRole("button", { name: "Say your question" }));
  expect(alert.mock.calls.at(-1)![0]).toBe("Talk to type");
  await act(async () => fake({ dictation: undefined }));
});

test("someone hurt: the warning signs first, the nearest hospital with the way there, and the emergency number", async () => {
  await withBook();
  mockHere = [-89.65, 39.8];
  const hospital: Found = {
    kind: "poi",
    name: "St. Luke's Hospital",
    cat: "amenity=hospital",
    place: "",
    house: "1200",
    street: "Main Street",
    city: "Springfield",
    postcode: "",
    lat: 39.81,
    lon: -89.64,
    dist: 2900,
  };
  mockNearest.mockResolvedValue([hospital]);
  const user = userEvent.setup();
  await render(<Ask />);
  writes("Get help now if: blood is spurting; they feel faint.\n1. Press hard on the cut for 10 minutes [1].");
  await ask("My son cut his leg and it won't stop bleeding");
  expect(await screen.findByText("Get help now if")).toBeOnTheScreen();
  expect(screen.getByText("Blood is spurting")).toBeOnTheScreen();
  expect(screen.getByText("They feel faint")).toBeOnTheScreen();
  expect(await screen.findByText("St. Luke's Hospital")).toBeOnTheScreen();
  expect(mockNearest).toHaveBeenCalledWith("/roads/roads.bin", "hospital", [-89.65, 39.8], 1);
  await user.press(screen.getByRole("button", { name: /^Nearest hospital: St. Luke's Hospital/ }));
  expect(getTrip().to).toEqual(hospital);
  expect(mockNavigate).toHaveBeenCalledWith("/map");

  await user.press(screen.getByRole("button", { name: /^Call \d+ if you can$/ }));
  expect(call.mock.calls.at(-1)![0]).toMatch(/^tel:\d{3}$/);
  // A device that can't call, such as a tablet: the number, to dial from one that can
  call.mockRejectedValueOnce(new Error("Unable to open URL"));
  await user.press(screen.getByRole("button", { name: /^Call \d+ if you can$/ }));
  await waitFor(() =>
    expect(alert).toHaveBeenLastCalledWith(
      expect.stringMatching(/^Dial \d{3} from a phone$/),
      "This device can't make calls.",
    ),
  );
});

test("asked before any book is in, Ask says how far along they are; with some in, it answers and says which are coming", async () => {
  await act(async () => {
    store.queue(starter[0].id);
    store.update(starter[0].id, { status: "downloading", received: 25, total: 100 });
  });
  await render(<Ask />);
  await ask("How do I purify water?");
  expect(await screen.findByTestId("ask-no-books")).toHaveTextContent(
    "Your books are still downloading, 25% so far. Ask again once they're in.",
  );
  expect(mockStream).not.toHaveBeenCalled();
  expect(screen.queryByText(/Nothing in your books/)).toBeNull();

  await act(async () => store.update(starter[0].id, { status: "ready", file: "survival.zim" }));
  expect(screen.getByTestId("ask-no-books")).toHaveTextContent("Your books are in now. Ask again.");
  await act(async () => store.queue(starter[1].id));
  writes("1. Boil it [1].");
  await ask("How do I purify water?");
  expect(
    await screen.findByText(`Still downloading: ${starter[1].title}. Answers use them once they're in.`),
  ).toBeOnTheScreen();
});

test("an everyday question gets no warning signs or call button, whatever the AI writes", async () => {
  await withBook();
  await render(<Ask />);
  writes("Get help now if: someone gets sick after drinking it.\n1. Boil it for 1 minute [1].");
  await ask("How do I make water safe to drink?");
  expect(await screen.findByText(/Boil it for 1 minute/)).toBeOnTheScreen();
  expect(screen.queryByText("Get help now if")).toBeNull();
  expect(screen.queryByText(/gets sick/i)).toBeNull();
  expect(screen.queryByRole("button", { name: /^Call \d+ if you can$/ })).toBeNull();
});

test.each([
  ["off", "Turn on Apple Intelligence"],
  ["none", "This iPhone can't run the AI"],
  ["old", "This iPhone can't run the AI"], // too little memory for Apple Intelligence with a newer iOS, or Gemma
  ["downloading", "Apple Intelligence is getting ready"],
])("when the phone's AI is %s, Ask says why it can't answer, and waits for it", async (state, title) => {
  mockAI = state;
  await render(<Ask />);
  expect(await screen.findByText(title)).toBeOnTheScreen();
  expect(screen.queryByText("What do you need to know?")).toBeNull(); // the reason in place of the question
  expect(screen.getByPlaceholderText("Answers need the phone's AI").props.editable).toBe(false);
});

test("a phone with no AI built in that can run Gemma gets it when the person asks, then answers with it", async () => {
  mockAI = "none";
  mockFits = true;
  await withBook("water");
  const user = userEvent.setup();
  await render(<Ask />);
  expect(await screen.findByText("Get an AI for this iPhone")).toBeOnTheScreen();
  expect(screen.getByText(/It downloads once, 2\.6 GB, over Wi-Fi unless you allow mobile data/)).toBeOnTheScreen();
  await user.press(screen.getByTestId("ask-get-ai"));
  expect(store.get().items[MODEL.id]?.status).toBe("queued"); // as a book downloads
  expect(await screen.findByTestId("ask-getting")).toHaveTextContent(/You can ask once the AI is in\./);
  expect(screen.getByText("2.6 GB · waiting for Wi-Fi")).toBeOnTheScreen();
  expect(screen.queryByTestId("ask-why-downloading")).toBeNull(); // on the card, with the rest

  await act(async () => store.update(MODEL.id, { status: "failed", error: "The download stopped" }));
  expect(screen.getByTestId(`getting-${MODEL.id}`)).toHaveTextContent("Stopped: The download stopped.");
  await user.press(screen.getByRole("button", { name: "Try again" }));
  expect(store.get().items[MODEL.id]?.status).toBe("queued");

  await act(async () => store.update(MODEL.id, { status: "ready", file: MODEL.file }));
  writes("1. Bring water to a rolling boil for 1 minute [1].");
  await ask("How do I purify water?");
  expect(await screen.findByTestId("ask-answer")).toHaveTextContent(/rolling boil/);
  expect(mockStream.mock.calls.at(-1)![3]).toBe(`/library/${MODEL.file}`); // the AI the phone downloaded
});

test("the testing menu's AI to download, on an iPhone without Apple Intelligence, downloads as Gemma does", async () => {
  jest.useFakeTimers();
  await withBook("water");
  await act(async () => fake({ ai: "downloadable" }));
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  await render(<Ask />);
  expect(await screen.findByText("Get an AI for this iPhone")).toBeOnTheScreen();
  await user.press(screen.getByTestId("ask-get-ai"));
  expect(await screen.findByText("The AI is downloading")).toBeOnTheScreen(); // not Apple Intelligence's words
  expect(store.get().items[MODEL.id]).toBeUndefined(); // nothing downloads
  await act(async () => jest.advanceTimersByTime(3000));
  expect(await screen.findByPlaceholderText("Ask anything")).toBeOnTheScreen();
  await act(async () => fake({ ai: undefined }));
  jest.useRealTimers();
});
