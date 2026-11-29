import { expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Alert, type AlertButton } from "react-native";

import { starter } from "@/kit/catalog";
import { store } from "@/kit/store";
import { book } from "@/kit/test-zim";

import { Ask } from "./ask";

const mockPush = jest.fn();
const mockNavigate = jest.fn();
const mockSetParams = jest.fn();
let mockParams: { type?: string } = {};
const mockOpened: string[] = [];
const mockSurvival = book([
  {
    ns: "C",
    path: "Water_purification",
    title: "Water purification",
    body: "<p><b>Water purification</b> makes water safe to drink.</p><p>Bring water to a rolling boil for 1 minute.</p>",
  },
  { ns: "C", path: "Fire", body: "<p>Keep a fire small and out of the wind.</p>" },
]);

let mockAI = "none"; // what the phone's AI can do
const mockAnswer = jest.fn<(instructions: string, prompt: string) => Promise<string>>();
const mockDownload = jest.fn<(cellular: boolean) => Promise<void>>();

// Online, as a phone says once it knows: in tests the phone never says
jest.mock("expo-network", () => ({
  ...jest.requireActual<object>("expo-network"),
  useNetworkState: () => ({ isInternetReachable: true }),
}));
jest.mock("expo-router", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  const { Pressable } = jest.requireActual<typeof import("react-native")>("react-native");
  // The header's button, drawn where the test can press it: iOS's bar button, or Android's
  const Toolbar = ({ children }: { children: ReactNode }) => children;
  Toolbar.Button = (props: { accessibilityLabel: string; onPress(): void }) =>
    createElement(Pressable, { accessibilityRole: "button", ...props });
  return {
    router: {
      push: (to: unknown) => mockPush(to),
      navigate: (to: unknown) => mockNavigate(to),
      setParams: (p: unknown) => mockSetParams(p),
    },
    Stack: {
      Screen: ({ options }: { options: { headerRight?: () => ReactNode } }) => options.headerRight?.() ?? null,
      Toolbar,
    },
    useFocusEffect: (effect: () => () => void) =>
      jest.requireActual<typeof import("react")>("react").useEffect(effect, [effect]),
    useLocalSearchParams: () => mockParams,
  };
});
jest.mock("../../modules/kit-files", () => ({
  aiState: async () => mockAI,
  aiDownload: (cellular: boolean) => mockDownload(cellular),
  aiAnswer: (instructions: string, prompt: string) => mockAnswer(instructions, prompt),
}));
jest.mock("@/kit/downloads", () => ({ libraryPath: () => "/library" }));
jest.mock("@/kit/books", () => {
  const { Zim } = jest.requireActual<typeof import("@/kit/zim")>("@/kit/zim");
  return {
    ...jest.requireActual<object>("@/kit/books"),
    openBook: (path: string) => (mockOpened.push(path), new Zim(mockSurvival)),
  };
});

test("the app opens on Ask, which offers books first: the try-it kit, then Settings, and says when they're coming", async () => {
  const user = userEvent.setup();
  await render(<Ask />);
  expect(screen.getByText("Start with the try-it kit")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Not now" }));
  expect(screen.getByText("No books yet")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Choose books" }));
  expect(mockNavigate).toHaveBeenCalledWith("/settings");

  await act(async () => store.queue(starter[0].id));
  expect(screen.getByText("Your books are on their way")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Open the Library" }));
  expect(mockNavigate).toHaveBeenCalledWith("/library");
});

test("the ? at the top shows the first run's slides again", async () => {
  await render(<Ask />);
  await userEvent.press(screen.getByRole("button", { name: "How Tinfoil Kit works" }));
  expect(mockPush).toHaveBeenCalledWith("/intro");
});

test("from the Library's search button, the question's field is ready to type in", async () => {
  mockParams = { type: "1" };
  await render(<Ask />);
  expect(mockSetParams).toHaveBeenCalledWith({ type: undefined });
  mockParams = {};
});

test("a question finds the best passages in the books on this phone, and each opens its page", async () => {
  const user = userEvent.setup();
  await render(<Ask />);
  const id = starter[0].id;
  await act(async () => {
    store.queue(id);
    store.update(id, { status: "ready", file: "survival.zim" });
  });
  await user.type(screen.getByTestId("ask-question"), "How do I purify water?");
  await user.press(screen.getByTestId("ask-search"));
  expect(await screen.findByText("Best passages")).toBeOnTheScreen();
  expect(mockOpened).toContain("/library/survival.zim");
  expect(screen.getByText("Water purification")).toBeOnTheScreen();
  expect(screen.getByText(starter[0].title)).toBeOnTheScreen();
  expect(screen.queryByText("No books yet")).toBeNull();
  expect(screen.getByText(/rolling boil/)).toBeOnTheScreen();
  expect(screen.getByText(/^Done in \d+\.\ds\.$/)).toBeOnTheScreen();

  await user.press(screen.getByTestId("passage-0"));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/book/[id]",
    params: { id, page: "/Water_purification", from: "ask" },
  });

  await user.clear(screen.getByTestId("ask-question"));
  await user.type(screen.getByTestId("ask-question"), "quantum chromodynamics");
  await user.press(screen.getByTestId("ask-search"));
  expect(await screen.findByText("Nothing found")).toBeOnTheScreen();
  expect(screen.queryByTestId("ask-ai")).toBeNull();
});

test("questions to try, for the books on this phone: a tap asks one", async () => {
  const user = userEvent.setup();
  await act(async () => store.startOver(false));
  const water = starter.find((b) => b.id.includes("water"))!;
  await act(async () => {
    store.queue(water.id);
    store.update(water.id, { status: "ready", file: "survival.zim" });
  });
  await render(<Ask />);
  expect(screen.getByText("Try asking")).toBeOnTheScreen();
  expect(screen.queryByText("How do I stop heavy bleeding?")).toBeNull(); // no medical book on this phone
  await user.press(screen.getByText("How do I make water safe to drink?"));
  expect(screen.getByTestId("ask-question").props.value).toBe("How do I make water safe to drink?");
  expect(await screen.findByText("Best passages")).toBeOnTheScreen();
  expect(screen.queryByText("Try asking")).toBeNull();
});

test("on a phone with AI built in, it answers from the passages, citing them", async () => {
  mockAI = "ready";
  mockAnswer.mockResolvedValueOnce("**Boil it** for 1 minute [1].");
  const user = userEvent.setup();
  await render(<Ask />);
  await user.type(screen.getByTestId("ask-question"), "How do I purify water?");
  await user.press(await screen.findByTestId("ask-ai"));
  expect(await screen.findByText("Boil it for 1 minute [1].")).toBeOnTheScreen();
  expect(screen.getByText("The phone's AI, from your books")).toBeOnTheScreen();
  expect(screen.getByText("Sources")).toBeOnTheScreen();
  expect(screen.getByText("Water purification")).toBeOnTheScreen();
  const [instructions, prompt] = mockAnswer.mock.calls[0];
  expect(instructions).toContain("offline emergency kit");
  expect(prompt).toContain('[1] "Water purification"');
  expect(prompt).toContain("Question: How do I purify water?");

  // Search first, then the AI answers from the same passages; when it can't, the passages stay
  mockAnswer.mockRejectedValueOnce(new Error("guardrail"));
  await user.press(screen.getByTestId("ask-search"));
  expect(await screen.findByText("Best passages")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Have the AI answer from these" }));
  expect(await screen.findByText(/didn't answer this one/)).toBeOnTheScreen();
  expect(screen.getByText("Water purification")).toBeOnTheScreen();
  expect(mockAnswer).toHaveBeenCalledTimes(2);
});

// The AI's button, when it isn't ready, says why when it's tapped
const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
const press = (text: string) => {
  const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
  buttons.find((x) => x.text === text)!.onPress?.();
};

test("on an iPhone with Apple Intelligence turned off, Ask the AI says how to turn it on", async () => {
  mockAI = "off";
  const user = userEvent.setup();
  await render(<Ask />);
  await user.press(await screen.findByTestId("ask-ai-off"));
  expect(alert.mock.calls.at(-1)![1]).toMatch(/^Turn on Apple Intelligence in the iPhone's Settings/);
  expect(screen.queryByTestId("ask-ai")).toBeNull();
});

test("on an Android phone that can have Gemini Nano, it comes when the person asks, over Wi-Fi only", async () => {
  mockAI = "downloadable";
  mockDownload.mockRejectedValueOnce(Object.assign(new Error("Waiting for Wi-Fi"), { code: "ERR_NOT_ON_WIFI" }));
  const user = userEvent.setup();
  await render(<Ask />);
  await user.press(await screen.findByTestId("ask-get-ai"));
  expect(alert.mock.calls.at(-1)![1]).toMatch(/^Google's Gemini Nano answers from your books/);
  await act(async () => press("Get it"));
  expect(mockDownload).toHaveBeenCalledWith(false); // no mobile data unless allowed
  expect(alert.mock.calls.at(-1)!.slice(0, 2)).toEqual([
    "The phone's AI didn't download",
    "Connect to Wi-Fi to get it, or allow mobile data in Settings.",
  ]);

  mockDownload.mockImplementationOnce(async () => {
    mockAI = "ready";
  });
  await user.press(await screen.findByTestId("ask-get-ai"));
  await act(async () => press("Get it"));
  expect(await screen.findByTestId("ask-ai")).toBeOnTheScreen();
  expect(screen.queryByTestId("ask-get-ai")).toBeNull();
});
