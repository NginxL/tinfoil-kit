import { expect, test } from "@jest/globals";

import type { Found, Route } from "../../modules/kit-files";
import type { Turn } from "./chats";
import { answerPage, chatPage, directionsPage } from "./print";

const when = new Date(2026, 11, 1);

const turn: Turn = {
  question: "My son <burned> his hand on the stove",
  passages: [
    { book: "b", bookTitle: "Field medicine", title: "Burns", page: "/Burns", text: "" },
    { book: "b", bookTitle: "Field medicine", title: "Shock & fainting", page: "/Shock", text: "" },
  ],
  answer:
    "Get help now if: it's bigger than his palm; it blisters on the face\n1. Cool it under running water [1].\n2. Cover it loosely.",
  state: "done",
};

test("an answer on paper: the question, its warning signs only when it's urgent, its steps and its sources", () => {
  const html = answerPage(turn, true, when);
  expect(html).toContain("<title>My son &#60;burned&#62; his hand on the stove</title>"); // what's typed stays words
  expect(html).toContain("<h1>My son &#60;burned&#62; his hand on the stove</h1>");
  expect(html).toContain(
    '<p class="warning"><b>Get help now if:</b> it&#39;s bigger than his palm; it blisters on the face.</p>',
  );
  expect(html).toContain("<p><b>1.</b> Cool it under running water [1].</p>");
  expect(html).toContain('<p class="small">[2] Shock &#38; fainting, Field medicine</p>');
  expect(html).toContain("AI can make mistakes. It isn&#39;t medical advice.");
  expect(html).toMatch(/Printed from Tinfoil Kit on .*2026/);
  expect(answerPage(turn, false, when)).not.toContain("Get help now");
});

test("a whole chat on paper: its title, then each question with its answer and sources, and one line about mistakes", () => {
  const next: Turn = {
    question: "And if it blisters?",
    passages: [],
    answer: "Leave the blisters alone.",
    state: "done",
  };
  const html = chatPage({ id: "c", title: "Burned hand", updated: 0, turns: [turn, next] }, (i) => i === 0, when);
  expect(html).toContain("<h1>Burned hand</h1>");
  expect(html).toContain("<h2>My son &#60;burned&#62; his hand on the stove</h2>");
  expect(html).toContain("<b>Get help now if:</b>");
  expect(html).toContain("<h3>From your books</h3>");
  expect(html).toContain("<h2>And if it blisters?</h2><p>Leave the blisters alone.</p>");
  expect(html.match(/AI can make mistakes/g)).toHaveLength(1);
});

test("directions on paper: how and how long, each turn with how far, and the map they came from", () => {
  const place = (name: string): Found => ({
    kind: "poi",
    name,
    cat: "amenity=hospital",
    place: "",
    house: "",
    street: "",
    city: "",
    postcode: "",
    lat: 0,
    lon: 0,
    dist: null,
  });
  const step = { mod: "", ref: "", dest: "", destRef: "", exit: "", cls: "residential", at: 0, time: 60 } as const;
  const route: Route = {
    mode: "foot",
    dist: 1600,
    time: 1200,
    from: [0, 0],
    to: [0, 0],
    points: [],
    steps: [
      { ...step, type: "depart", name: "Oak Street", dist: 400, bearing: 0 },
      { ...step, type: "turn", mod: "left", name: "Main Street", dist: 1200 },
      { ...step, type: "arrive", name: "", dist: 0 },
    ],
  };
  const html = directionsPage({ to: place("Testville General"), route, by: "on foot" }, false, "Testville", when);
  expect(html).toContain("<h1>Directions to Testville General</h1>");
  expect(html).toContain("<p>On foot: 20 min, 1.6 km.</p>");
  expect(html).toContain('<p><b>2.</b> Turn left onto Main Street <span class="small">1.2 km</span></p>');
  expect(html).toContain("<p><b>3.</b> Arrive at your destination</p>");
  expect(html).toContain("From this phone's map of Testville. Roads may have changed.");

  const from = directionsPage(
    { to: place("Testville General"), from: place("The library"), route, by: "on foot" },
    true,
    "Testville",
    when,
  );
  expect(from).toContain("<p>From The library, on foot: 20 min, 1 mi.</p>");
});
