import { expect, test } from "@jest/globals";

import { parts, plain, prompt, spoken, urgent, written } from "./answer";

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

// Get help shows for these, with its call button
const URGENT = [
  "My son cut his hand and it won't stop bleeding",
  "How do I stop bleeding?",
  "Someone is unconscious and not breathing",
  "How do I do CPR?",
  "My daughter is choking",
  "I burned my hand on the stove",
  "How do I treat a burn?",
  "My dad has chest pain",
  "What are the signs of a stroke?",
  "He's having a seizure",
  "My toddler swallowed a button battery",
  "My kid ate some wild berries",
  "I think it's a broken leg",
  "How do I treat hypothermia?",
  "Someone is having an allergic reaction",
  "I got bitten by a snake",
  "Is this heat stroke?",
  "My baby has a fever of 104",
  "She's been vomiting all day and feels dizzy",
  "There's a fire in my kitchen",
  "I smell gas in my house",
  "My friend took too many pills",
  "He fell and hit his head",
  "My water broke",
  "Could it be carbon monoxide poisoning?",
  "He's diabetic and acting strange",
  "My wound looks infected",
];
// and not for these
const EVERYDAY = [
  "How do I make water safe to drink?",
  "How long should I boil water?",
  "How do I store water for a week?",
  "How do I purify water with bleach?",
  "How do I keep food cold without power?",
  "How long does food last in the freezer when the power is out?",
  "How do I cook without electricity?",
  "How do I start a fire in the wood stove?",
  "Can I burn wood indoors?",
  "How long does a candle burn?",
  "How do I charge my phone without power?",
  "How do I run a generator safely?",
  "How do I turn off the gas to my house?",
  "How do I fix a broken window?",
  "How do I fix a leaking pipe?",
  "How do I cut firewood?",
  "How do I tie a bowline knot?",
  "How do I find north without a compass?",
  "How do I use a ham radio?",
  "How do I make a shelter from a tarp?",
  "What should go in a first aid kit?",
  "How do I keep warm without heat?",
  "How do I grow potatoes?",
  "What's the capital of the United States?",
];

test("Get help is for someone hurt, sick or in danger now, never for water, food, power or repairs", () => {
  expect(URGENT.filter((q) => !urgent(q))).toEqual([]);
  expect(EVERYDAY.filter(urgent)).toEqual([]);
});

test("an answer to a question that isn't urgent has no warning signs, whatever the AI wrote", () => {
  const answer =
    "Get help now if: someone drinks it and gets sick;\n- diarrhea lasts days\n1. Boil it for 1 minute [1].";
  expect(parts(answer, false)).toEqual([{ kind: "step", n: 1, text: "Boil it for 1 minute [1]." }]);
  expect(spoken(answer, false)).toBe("Step 1. Boil it for 1 minute.");
  expect(written(parts(answer))).toBe(
    "Get help now if: someone drinks it and gets sick; diarrhea lasts days.\n1. Boil it for 1 minute [1].",
  );
});
