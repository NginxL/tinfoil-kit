import { expect, test } from "@jest/globals";

import { parts, plain, prompt, spoken } from "./answer";

const water = { book: "b", bookTitle: "Survival guide", title: "Water purification", page: "/W", text: "Boil it." };

test("the AI gets the passages numbered, as its answer cites them", () => {
  const p = prompt("How do I purify water?", [water]);
  expect(p.instructions).toContain("never invent one");
  expect(p.instructions).toContain("Never work out a dose"); // no dose math, as the App Store's rules bar it
  expect(p.prompt).toBe(
    'Library excerpts:\n\n[1] "Water purification" (Survival guide)\nBoil it.\n\nQuestion: How do I purify water?',
  );
  expect(prompt("Why is the sky blue?", []).prompt).toBe(
    "No library excerpts were found for this question.\n\nQuestion: Why is the sky blue?",
  );
});

test("a follow-up carries the chat so far in a few lines: three questions, and the last answer cut short", () => {
  const earlier = [
    { question: "Is the tap water safe?", answer: "Not after a flood." },
    { question: "How do I purify water?", answer: "1. Boil it for one minute [1]." },
    { question: "How long do I boil it?", answer: `One minute. ${"Then let it cool. ".repeat(60)}` },
    { question: "And at altitude?", answer: "Three minutes above 2,000 metres [1]." },
  ];
  const p = prompt("What if I have no fuel?", [water], earlier).prompt;
  expect(p.startsWith("Earlier in this chat:\nUser: How do I purify water?\nUser: How long do I boil it?\n")).toBe(
    true,
  );
  expect(p).toContain("User: And at altitude?\nYou: Three minutes above 2,000 metres [1].\n\nLibrary excerpts:");
  expect(p).not.toContain("Is the tap water safe?");
  const long = prompt("More?", [], earlier.slice(2, 3)).prompt.split("\n")[2];
  expect(long).toMatch(/^You: One minute\. (Then let it cool\. )+Then let it…$/);
  expect(long.length).toBeLessThanOrEqual("You: ".length + 601);
});

test("its answer as plain words", () => {
  expect(plain("## Steps\n**Boil** water.\n- Let it cool\n* Store it\n")).toBe(
    "Steps\nBoil water.\n• Let it cool\n• Store it",
  );
});

test("its answer in parts: the warning signs apart, numbered steps, and what isn't from the books under its label", () => {
  expect(
    parts(
      "Get help now if: the bleeding doesn't stop; they feel faint.\n" +
        "1. Press hard on the wound with a clean cloth [1].\n" +
        "2) Keep pressing for 10 minutes.\n\n" +
        "Why: pressure lets the blood clot.",
    ),
  ).toEqual([
    { kind: "warning", signs: ["the bleeding doesn't stop", "they feel faint"] },
    { kind: "step", n: 1, text: "Press hard on the wound with a clean cloth [1]." },
    { kind: "step", n: 2, text: "Keep pressing for 10 minutes." },
    { kind: "text", text: "Why: pressure lets the blood clot." },
  ]);
  expect(parts("Get help now if:\n- they can't breathe\n- the burn is bigger than their hand\n1. Cool it")).toEqual([
    { kind: "warning", signs: ["they can't breathe", "the burn is bigger than their hand"] },
    { kind: "step", n: 1, text: "Cool it" },
  ]);
  expect(parts("Your books don't cover this.\nNot from your books: play a game\nwith them.")).toEqual([
    { kind: "text", text: "Your books don't cover this." },
    { kind: "general", text: "play a game with them." },
  ]);
  expect(parts("1. Boil the wa")).toEqual([{ kind: "step", n: 1, text: "Boil the wa" }]); // still being written
});

test("read aloud, each part says what it is, without the numbers that cite the books", () => {
  expect(
    spoken(
      "Get help now if: they can't breathe; it's spreading.\n1. Cool it with water [1].\nNot from your books: stay calm.",
    ),
  ).toBe(
    "Get help now if they can't breathe; it's spreading.\nStep 1. Cool it with water.\nNot from your books: stay calm.",
  );
});
