import { afterEach, expect, jest, test } from "@jest/globals";
import { act, fireEvent, render, screen, userEvent } from "@testing-library/react-native";
import type { ReactNode } from "react";

import { ESSENTIALS, PACKS } from "@/kit/guide";
import { fake } from "@/kit/qa";
import { store } from "@/kit/store";

import { Download } from "./downloads";
import { GuideChangePlace, GuidePack, GuidePlan, GuideStart, PlanProvider, ReadyCard } from "./guide";

type MockOptions = {
  title?: string;
  headerSearchBarOptions?: { onChangeText(e: { nativeEvent: { text: string } }): void };
};

const mockPush = jest.fn();
const mockNavigate = jest.fn();
const mockBack = jest.fn();
const mockClose = jest.fn();
// The header as a test can use it: the bar's buttons, its search field and the sides' own buttons
jest.mock("expo-router", () => {
  const { createElement, Fragment } = jest.requireActual<typeof import("react")>("react");
  const { Pressable, Text, TextInput } = jest.requireActual<typeof import("react-native")>("react-native");
  const Toolbar = ({ children }: { children: ReactNode }) => createElement(Fragment, null, children);
  Toolbar.Button = ({ children, ...props }: { children: ReactNode; accessibilityLabel: string; onPress(): void }) =>
    createElement(Pressable, { accessibilityRole: "button", ...props }, createElement(Text, null, children));
  return {
    router: {
      push: (to: unknown) => mockPush(to),
      back: () => mockBack(),
      navigate: (to: unknown) => mockNavigate(to),
    },
    useNavigation: () => ({ getParent: () => ({ goBack: () => mockClose() }) }),
    Stack: {
      Screen: ({ options }: { options: MockOptions }) =>
        createElement(
          Fragment,
          null,
          options.title ? createElement(Text, { testID: "title" }, options.title) : null,
          options.headerSearchBarOptions
            ? createElement(TextInput, {
                testID: "search",
                onChangeText: (text: string) => options.headerSearchBarOptions!.onChangeText({ nativeEvent: { text } }),
              })
            : null,
        ),
      Toolbar,
    },
  };
});
jest.mock("expo-network", () => ({ useNetworkState: () => ({ isInternetReachable: true }) }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("expo-file-system", () => ({ Paths: { availableDiskSpace: 64e9 } }));
let mockAI = { state: "ready", downloads: false }; // what the phone's AI can do (ai.ts)
const mockGetAI = jest.fn();
jest.mock("@/kit/ai", () => ({ useAI: () => mockAI, aiDownload: () => mockGetAI() }));
jest.mock("@/kit/downloads", () => ({ removeBook: () => {} }));
const mockGetSpeech = jest.fn();
jest.mock("@/kit/speech", () => ({ getSpeechModel: () => mockGetSpeech() }));
jest.mock("@/kit/kiwix", () => ({
  ...jest.requireActual<object>("@/kit/kiwix"),
  findFile: async () => undefined,
}));

// A switch turned, as a finger turns it
const flip = async (testID: string, on: boolean) => {
  await act(async () => fireEvent(screen.getByTestId(testID), "valueChange", on));
};

function Guide({ children }: { children: ReactNode }) {
  return <PlanProvider>{children}</PlanProvider>;
}

afterEach(async () => {
  await act(async () => {
    store.startOver(false);
    fake({ full: false });
  });
  mockPush.mockClear();
  mockBack.mockClear();
  mockClose.mockClear();
  mockAI = { state: "ready", downloads: false };
});

test("the guide opens on where you live; a place picked goes on to what to download, with its map", async () => {
  const user = userEvent.setup();
  await render(
    <Guide>
      <GuideStart />
    </Guide>,
  );
  expect(screen.getByText("Where do you live?")).toBeOnTheScreen();
  expect(screen.getByText("Step 1 of 2")).toBeOnTheScreen();
  await user.type(screen.getByTestId("guide-search"), "alab");
  expect(screen.getByText("Alabama")).toBeOnTheScreen();
  expect(screen.queryByText("Italy")).toBeNull();
  // Then the states beside it, to add to the map, each with its size: none to start
  await user.press(screen.getByText("Alabama"));
  expect(mockPush).not.toHaveBeenCalled();
  expect(screen.getByText("Add states nearby?")).toBeOnTheScreen();
  expect(screen.getByText("Georgia")).toBeOnTheScreen();
  expect(screen.getByTestId("nearby-us/georgia").props.value).toBe(false);
  await user.press(screen.getByTestId("nearby-not-now"));
  expect(mockPush).toHaveBeenCalledWith("/guide/plan");
});

test("a state with states beside it, added: one map of them all, with directions across their borders", async () => {
  const user = userEvent.setup();
  await render(
    <Guide>
      <GuideStart />
      <GuidePlan />
    </Guide>,
  );
  await user.press(screen.getByText("Alabama"));
  await flip("nearby-us/georgia", true);
  await flip("nearby-us/tennessee", true);
  await user.press(screen.getByTestId("nearby-add"));
  expect(mockPush).toHaveBeenCalledWith("/guide/plan");
  expect(screen.getAllByText("Map of Alabama, Georgia and Tennessee").length).toBeGreaterThan(0);
  await user.press(screen.getByTestId("guide-download"));
  expect(store.get().mapDownload?.place).toBe("us/alabama+us/georgia+us/tennessee");
  expect(store.get().roadsDownload?.place).toBe("us/alabama+us/georgia+us/tennessee");
});

test("what to download: the essentials switched on, with their sizes, then packs whose switches add to the total", async () => {
  const user = userEvent.setup();
  await act(async () => store.getMap("us/alabama"));
  await render(
    <Guide>
      <GuidePlan first />
    </Guide>,
  );
  expect(screen.getByText("What to download")).toBeOnTheScreen();
  expect(screen.queryByText("Step 2 of 2")).toBeNull(); // one step, with the map on its way already
  expect(screen.getAllByText("Map of Alabama").length).toBeGreaterThan(0); // its row, and the card's picture
  for (const id of ESSENTIALS) {
    expect(screen.getByTestId(`guide-book-${id}`)).toBeOnTheScreen();
    expect(screen.getByTestId(`guide-switch-${id}`).props.value).toBe(true);
  }
  expect(screen.getByRole("button", { name: /^Download/ })).toHaveTextContent(/GB, over Wi-Fi/);

  const total = () => String(screen.getByText(/, over Wi-Fi$/).props.children);
  const before = total();
  await flip("guide-pack-switch-food", true);
  expect(total()).not.toBe(before); // 5.2 GB more
  const withFood = total();
  await flip("guide-switch-mdwiki_en_all_maxi", false);
  expect(total()).not.toBe(withFood);

  // Download: the map, the essentials but the one switched off, and the pack's books, each in its size, and the
  // guide closes
  await user.press(screen.getByTestId("guide-download"));
  const food = PACKS.find((p) => p.id === "food")!.books;
  expect(Object.keys(store.get().items).sort()).toEqual(
    [...ESSENTIALS.filter((id) => id !== "mdwiki_en_all_maxi"), ...food].sort(),
  );
  expect(store.get().mapDownload?.place).toBe("us/alabama");
  expect(mockClose).toHaveBeenCalled();
});

test("Not now, or any way out but Download, downloads nothing: its card stays in the chat", async () => {
  await act(async () => store.welcome([]));
  const user = userEvent.setup();
  const { unmount } = await render(
    <Guide>
      <GuideStart />
    </Guide>,
  );
  await user.press(screen.getByRole("button", { name: "Not now" }));
  expect(mockClose).toHaveBeenCalled();
  await unmount(); // as the guide closes
  expect(store.get().items).toEqual({});
});

test("skipping the map leaves it out; the plan's map row picks a place again", async () => {
  const user = userEvent.setup();
  await render(
    <Guide>
      <GuideStart />
    </Guide>,
  );
  await user.press(screen.getByTestId("guide-skip-map"));
  expect(mockPush).toHaveBeenCalledWith("/guide/plan");
});

test("a pack that won't fit can't be switched on, and says so", async () => {
  await act(async () => fake({ full: true }));
  await render(
    <Guide>
      <GuidePlan first />
    </Guide>,
  );
  expect(screen.getByTestId("guide-no-room")).toBeOnTheScreen(); // not even the essentials fit
  expect(screen.getByTestId("guide-pack-switch-repair").props.disabled).toBe(true);
  expect(screen.getAllByText(/^Needs [\d.]+ GB, and 1 MB is left\.$/).length).toBe(PACKS.length);
});

test("the AI a phone downloads comes first and downloads with the rest; an iPhone's own says to turn it on", async () => {
  mockAI = { state: "downloadable", downloads: true };
  const user = userEvent.setup();
  const { unmount } = await render(
    <Guide>
      <GuidePlan first />
    </Guide>,
  );
  expect(await screen.findByTestId("guide-ai-downloadable")).toBeOnTheScreen();
  expect(
    screen.getByText(/^Gemma, Google's open AI, writes Ask's answers on the phone\. 2\.6 GB\.$/),
  ).toBeOnTheScreen();
  expect(screen.getByTestId("guide-switch-gemma-4-E2B-it").props.value).toBe(true);
  await user.press(screen.getByTestId("guide-ai-downloadable"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/guide/item/[id]", params: { id: "gemma-4-E2B-it" } });
  await user.press(screen.getByTestId("guide-download"));
  expect(mockGetAI).toHaveBeenCalled();
  expect(mockGetSpeech).toHaveBeenCalled(); // Apple's speech model, for talking to type
  await unmount();

  mockAI = { state: "off", downloads: false };
  const off = await render(
    <Guide>
      <GuidePlan first />
    </Guide>,
  );
  expect(await screen.findByText("Apple Intelligence is off")).toBeOnTheScreen();
  await off.unmount();

  // One that can run neither says so
  mockAI = { state: "none", downloads: false };
  await render(
    <Guide>
      <GuidePlan first />
    </Guide>,
  );
  expect(await screen.findByText("This iPhone can't run the AI")).toBeOnTheScreen();
  expect(screen.queryByTestId("guide-switch-gemma-4-E2B-it")).toBeNull();
});

test("a pack's books: each a switch, the first switched on taking that book alone, and its page adds or leaves it out", async () => {
  const user = userEvent.setup();
  const [a, b] = PACKS.find((p) => p.id === "survival")!.books;
  await render(
    <Guide>
      <GuidePack id="survival" />
      <Download id={b} />
    </Guide>,
  );
  expect(screen.getAllByTestId("title")[0]).toHaveTextContent("Emergency and survival guides");
  await flip(`pack-switch-${a}`, true);
  expect(screen.getByTestId(`pack-switch-${a}`).props.value).toBe(true);
  expect(screen.getByTestId(`pack-switch-${b}`).props.value).toBe(false);
  expect(screen.getByText(/^1 book, /)).toBeOnTheScreen();
  // the other's page adds it
  await user.press(screen.getByRole("button", { name: "Add to my downloads" }));
  expect(screen.getByTestId(`pack-switch-${b}`).props.value).toBe(true);
  expect(screen.getByRole("button", { name: "Leave it out" })).toBeOnTheScreen();
});

test("a place picked again goes back to the plan", async () => {
  const user = userEvent.setup();
  await render(
    <Guide>
      <GuideChangePlace />
    </Guide>,
  );
  await user.press(screen.getByText("Wyoming"));
  await user.press(screen.getByTestId("nearby-not-now"));
  expect(mockBack).toHaveBeenCalled();
});

test("the guide's card opens the guide or the full list", async () => {
  const user = userEvent.setup();
  await render(<ReadyCard />);
  await user.press(screen.getByRole("button", { name: "Choose what to download" }));
  expect(mockPush).toHaveBeenCalledWith("/guide");
  await user.press(screen.getByRole("button", { name: "See all downloads" }));
  expect(mockNavigate).toHaveBeenCalledWith("/downloads");
});
