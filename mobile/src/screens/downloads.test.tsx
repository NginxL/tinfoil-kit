import { afterEach, expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent, waitFor, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { ActionSheetIOS, Alert, type AlertButton } from "react-native";

import { book, MODEL } from "@/kit/catalog";
import { ESSENTIALS, MAP } from "@/kit/guide";
import { store } from "@/kit/store";

import { Download, Downloads } from "./downloads";

type MockOptions = {
  title?: string;
  headerSearchBarOptions?: { onChangeText(e: { nativeEvent: { text: string } }): void };
};

const mockPush = jest.fn();
const mockNavigate = jest.fn();
const mockRemoved: string[] = [];
jest.mock("expo-router", () => {
  const { createElement, Fragment } = jest.requireActual<typeof import("react")>("react");
  const { Text, TextInput } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    router: { push: (to: unknown) => mockPush(to), navigate: (to: unknown) => mockNavigate(to) },
    useNavigation: () => ({ getParent: () => undefined }),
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
      Toolbar: Object.assign(({ children }: { children: ReactNode }) => children, {
        Button: () => null, // the menu's button, which these tests don't press
        View: ({ children }: { children: ReactNode }) => children,
      }),
    },
  };
});
jest.mock("expo-network", () => ({
  NetworkStateType: { WIFI: "WIFI", ETHERNET: "ETHERNET" },
  useNetworkState: () => ({ isInternetReachable: true }),
}));
let mockFits = false; // whether the phone takes the AI the app downloads, having none built in
jest.mock("../../modules/kit-files", () => ({
  ...jest.requireActual<object>("../../modules/kit-files"),
  aiState: async () => "none",
  aiFits: () => mockFits,
  useMetered: () => false,
}));
jest.mock("@/kit/downloads", () => ({
  removeBook: (id: string) => {
    mockRemoved.push(id);
    jest.requireActual<typeof import("@/kit/store")>("@/kit/store").store.remove(id);
  },
}));
const mockBrowse = jest.fn<(url: string) => Promise<unknown>>();
jest.mock("expo-web-browser", () => ({ openBrowserAsync: (url: string) => mockBrowse(url) }));
const mockReported: unknown[] = [];
jest.mock("@/kit/sentry", () => ({
  ...jest.requireActual<object>("@/kit/sentry"),
  report: (e: unknown) => mockReported.push(e),
}));
let mockFound: object | undefined;
jest.mock("@/kit/kiwix", () => ({
  ...jest.requireActual<object>("@/kit/kiwix"),
  findFile: async () => mockFound,
}));

afterEach(async () => {
  await act(async () => store.startOver(false));
  mockPush.mockClear();
  mockNavigate.mockClear();
  mockFound = undefined;
  mockFits = false;
});

const rows = () => screen.getAllByTestId(/^book-/).map((e) => String(e.props.testID).slice(5));

test("the full list: the essentials and the map first, then each pack, by topic, by the words typed", async () => {
  const user = userEvent.setup();
  await render(<Downloads />);
  expect(screen.getByText("Essentials")).toBeOnTheScreen();
  expect(rows().slice(0, ESSENTIALS.length + 1)).toEqual([MAP, ...ESSENTIALS]);
  expect(screen.getByText("Fixing things and power")).toBeOnTheScreen();

  await user.press(screen.getByTestId("topic-power"));
  expect(screen.getByText("The power's out.")).toBeOnTheScreen();
  expect(rows()).toContain("energypedia_en_all_nopic");
  expect(rows()).not.toContain("mdwiki_en_all_maxi");
  expect(screen.queryByText("Essentials")).toBeNull(); // none of the essentials is about power
  await user.press(screen.getByTestId("topic-power")); // again: all
  expect(rows()).toContain("mdwiki_en_all_maxi");

  await user.type(screen.getByTestId("search"), "knot");
  expect(rows()).toEqual(["zimgit-knots_en"]);
  await user.clear(screen.getByTestId("search"));
  await user.type(screen.getByTestId("search"), "zzzz");
  expect(screen.getByText("Nothing by that name")).toBeOnTheScreen();
});

test("sorted smallest first or by name, with the phone's own picker", async () => {
  const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions");
  const user = userEvent.setup();
  await render(<Downloads />);
  sheet.mockImplementationOnce((o, pick) => pick(1));
  await user.press(screen.getByTestId("sort"));
  expect(sheet.mock.calls[0][0].options).toEqual(["Recommended", "Smallest first", "A to Z", "Cancel"]);
  expect(screen.getByText("Smallest first")).toBeOnTheScreen();
  const sizes = rows()
    .filter((id) => id !== MAP)
    .map((id) => book(id)!.bytes!);
  expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
  sheet.mockImplementationOnce((o, pick) => pick(2));
  await user.press(screen.getByTestId("sort"));
  expect(rows()[1]).toBe("ham.stackexchange.com_en_all"); // Amateur radio Q&A, after the map
});

test("a + gets a book; its row then shows it coming, and a tap opens its page", async () => {
  const user = userEvent.setup();
  await render(<Downloads />);
  await user.press(screen.getByTestId("get-zimgit-water_en"));
  expect(store.get().items["zimgit-water_en"]).toMatchObject({ status: "queued" });
  expect(screen.queryByTestId("get-zimgit-water_en")).toBeNull();
  await user.press(screen.getByTestId("book-zimgit-water_en"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/download/[id]", params: { id: "zimgit-water_en" } });
});

test("what's downloading now comes first: each book as Reading has it, and the map with its directions as one", async () => {
  const user = userEvent.setup();
  await render(<Downloads />);
  expect(screen.queryByText("Downloading now")).toBeNull();
  await act(async () => {
    store.queue("zimgit-water_en");
    store.update("zimgit-water_en", { status: "downloading", received: 1e6, total: 4e6 });
    store.getMap("us/rhode-island");
  });
  expect(screen.getByText("Downloading now")).toBeOnTheScreen();
  expect(within(screen.getByTestId("now-zimgit-water_en")).getByText(/1 MB of 4 MB$/)).toBeOnTheScreen();
  expect(within(screen.getByTestId("now-map")).getByText("Map of Rhode Island")).toBeOnTheScreen();
  await user.press(screen.getByTestId("now-map"));
  expect(mockNavigate).toHaveBeenCalledWith("/map");
  await user.press(screen.getByTestId("now-zimgit-water_en"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/download/[id]", params: { id: "zimgit-water_en" } });
  await act(async () => store.update("zimgit-water_en", { status: "failed", error: "The phone is full." }));
  await user.press(screen.getByTestId("now-zimgit-water_en"));
  expect(store.get().items["zimgit-water_en"]).toMatchObject({ status: "queued" }); // tried again
});

test("a book's page: what it is, why, what's inside, what it answers, who made it, and its sizes; Get takes the size picked", async () => {
  const user = userEvent.setup();
  await render(<Download id="wikipedia_en_all_maxi" />);
  expect(screen.getByText("Why it matters")).toBeOnTheScreen();
  expect(screen.getByText("What's inside")).toBeOnTheScreen();
  expect(screen.getByText("It can answer")).toBeOnTheScreen();
  expect(screen.getByText("Who made it")).toBeOnTheScreen();
  expect(screen.getByTestId("who")).toHaveTextContent(/Wikipedia's editors.*Volunteers write Wikipedia/);
  const get = () => within(screen.getByTestId("get"));
  expect(get().getByText("2.7 GB")).toBeOnTheScreen(); // the best 50,000 articles, as text
  await user.press(screen.getByTestId("edition-wikipedia_en_all_nopic"));
  expect(get().getByText("53 GB")).toBeOnTheScreen();
  await user.press(screen.getByTestId("get"));
  expect(store.get().items.wikipedia_en_all_maxi).toMatchObject({
    status: "queued",
    edition: "wikipedia_en_all_nopic",
  });
  expect(screen.getByRole("button", { name: "Stop downloading" })).toBeOnTheScreen();
});

test("while there's internet, how recent it is and a look inside on Kiwix's website, which says so if it won't open", async () => {
  mockFound = { name: "zimgit-water_en", date: "2026-10", file: "zimgit-water_en_2026-10.zim", url: "u", bytes: 1 };
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockBrowse.mockResolvedValueOnce({ type: "cancel" });
  const user = userEvent.setup();
  await render(<Download id="zimgit-water_en" />);
  expect(await screen.findByText("October 2026")).toBeOnTheScreen();
  await user.press(screen.getByTestId("look-inside"));
  expect(mockBrowse).toHaveBeenLastCalledWith("https://library.kiwix.org/viewer#zimgit-water_en_2026-10");
  expect(alert).not.toHaveBeenCalled();

  // The phone wouldn't open it, as iOS 27 once wouldn't hand it to Safari: it says so, and Sentry hears of it
  const refused = new Error("Unable to open URL: https://library.kiwix.org/viewer#zimgit-water_en_2026-10");
  mockBrowse.mockRejectedValueOnce(refused);
  await user.press(screen.getByTestId("look-inside"));
  await waitFor(() => expect(alert).toHaveBeenCalledWith("Kiwix's website didn't open", expect.any(String)));
  expect(alert.mock.calls[0][1]).toContain("library.kiwix.org");
  expect(mockReported).toEqual([refused]);
});

test("one on the phone opens, or comes off it once that's confirmed; another size replaces it", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const press = (text: string) =>
    (alert.mock.calls.at(-1)![2] as AlertButton[]).find((x) => x.text === text)!.onPress?.();
  await act(async () => {
    store.queue("wikivoyage_en_all_maxi");
    store.update("wikivoyage_en_all_maxi", {
      status: "ready",
      file: "wikivoyage_en_all_nopic_2026-09.zim",
      received: 273e6,
      total: 273e6,
    });
  });
  const user = userEvent.setup();
  await render(<Download id="wikivoyage_en_all_maxi" />);
  await user.press(screen.getByRole("button", { name: "Open" }));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/book/[id]", params: { id: "wikivoyage_en_all_maxi" } });

  await user.press(screen.getByTestId("edition-wikivoyage_en_all_maxi"));
  expect(alert.mock.calls.at(-1)![0]).toBe("Get with pictures instead?");
  await act(async () => press("Get it"));
  expect(mockRemoved).toContain("wikivoyage_en_all_maxi");
  expect(store.get().items.wikivoyage_en_all_maxi).toMatchObject({
    status: "queued",
    edition: "wikivoyage_en_all_maxi",
  });

  await act(async () =>
    store.update("wikivoyage_en_all_maxi", { status: "ready", file: "wikivoyage_en_all_maxi_2026-09.zim" }),
  );
  await user.press(screen.getByRole("button", { name: "Remove from this phone" }));
  await act(async () => press("Remove"));
  expect(store.get().items.wikivoyage_en_all_maxi).toBeUndefined();
});

test("a phone that takes the AI the app downloads has it first on the list, with a page to get it or remove it", async () => {
  mockFits = true;
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const press = (text: string) =>
    (alert.mock.calls.at(-1)![2] as AlertButton[]).find((x) => x.text === text)!.onPress?.();
  const user = userEvent.setup();
  const list = await render(<Downloads />);
  expect(await screen.findByTestId("book-ai")).toBeOnTheScreen();
  expect(rows()[0]).toBe("ai");
  await user.press(screen.getByTestId("book-ai"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/download/[id]", params: { id: MODEL.id } });
  await list.unmount();

  await render(<Download id={MODEL.id} />);
  expect(screen.getByTestId("title")).toHaveTextContent("AI for this phone");
  expect(screen.getAllByText("Google, through Hugging Face")).toHaveLength(2); // under the title, and who made it
  await user.press(await screen.findByTestId("get"));
  expect(store.get().items[MODEL.id]).toMatchObject({ status: "queued" });
  expect(screen.getByTestId(`getting-${MODEL.id}`)).toHaveTextContent("Waiting for Wi-Fi");

  await act(async () => store.update(MODEL.id, { status: "ready", file: MODEL.file, total: MODEL.bytes }));
  await user.press(screen.getByRole("button", { name: "Remove from this phone" }));
  expect(alert.mock.calls.at(-1)!.slice(0, 2)).toEqual([
    "Remove the AI?",
    "Ask can't answer without it. You can get it again here.",
  ]);
  await act(async () => press("Remove"));
  expect(mockRemoved).toContain(MODEL.id);
});

test("the map's page sends you to the map to choose where you live", async () => {
  const user = userEvent.setup();
  await render(<Download id={MAP} />);
  expect(screen.getByText("Map of where you live")).toBeOnTheScreen();
  expect(screen.getByText("Depends on the place")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Choose where you live" }));
  expect(mockNavigate).toHaveBeenCalledWith("/map");
});
