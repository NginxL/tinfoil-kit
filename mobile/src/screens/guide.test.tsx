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
  expect(screen.getByTestId("title")).toHaveTextContent("Where do you live?");
  await user.type(screen.getByTestId("search"), "alab");
  expect(screen.getByText("Alabama")).toBeOnTheScreen();
  expect(screen.queryByText("Italy")).toBeNull();
  await user.press(screen.getByText("Alabama"));
  expect(mockPush).toHaveBeenCalledWith("/guide/plan");
});

test("what to download: the essentials with their sizes, then packs whose switches add to the total", async () => {
  const user = userEvent.setup();
  await act(async () => store.getMap("us/alabama"));
  await render(
    <Guide>
      <GuidePlan first />
    </Guide>,
  );
  expect(screen.getByTestId("title")).toHaveTextContent("What to download");
  expect(screen.getByText("Map of Alabama")).toBeOnTheScreen();
  for (const id of ESSENTIALS) expect(screen.getByTestId(`guide-book-${id}`)).toBeOnTheScreen();
  expect(screen.getByText(/^2\.6 GB of books, and about [\d.]+ [MG]B for the map of Alabama\.$/)).toBeOnTheScreen();
  expect(screen.getByRole("button", { name: /^Download/ })).toHaveTextContent(/GB in all, over Wi-Fi/);

  const total = () => String(screen.getByText(/ in all, over Wi-Fi$/).props.children);
  const before = total();
  await flip("guide-pack-switch-food", true);
  expect(total()).not.toBe(before); // 5.2 GB more

  // Download: the map, the essentials and the pack's books, each in its size, and the guide closes
  await user.press(screen.getByTestId("guide-download"));
  const food = PACKS.find((p) => p.id === "food")!.books;
  expect(Object.keys(store.get().items).sort()).toEqual([...ESSENTIALS, ...food].sort());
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
  expect(screen.getByText(/^2\.6 GB of books, and 2\.6 GB for the AI\.$/)).toBeOnTheScreen();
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
  expect(screen.queryByText(/for the AI/)).toBeNull();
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
