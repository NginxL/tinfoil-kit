// What the phone's AI is asked, and its answer in parts to show: steps first, the warning signs apart
import type { Passage } from "./search";

// Both phones' AIs hold about 3,000 words at once, these instructions, the excerpts, the chat so far and the answer
// together, so they stay short
const SYSTEM =
  "You are Tinfoil Kit, an emergency helper on this phone. The internet and phone service may be down, so the user " +
  "can't look anything up. Answer from the library excerpts, calmly and briefly, in plain text without Markdown. " +
  'If someone is hurt, sick or in danger right now, start with one line: "Get help now if:" and the warning signs, ' +
  "separated by semicolons. " +
  "Then give numbered steps (1. 2. 3.), each short, leading with what to do. Quote amounts, times, " +
  "temperatures and doses exactly as the excerpts give them, and never invent one. Never work out a dose for " +
  "someone's weight or age: say to follow the label or ask a pharmacist. Cite the excerpts like [1] after " +
  "what they support. If the excerpts don't cover the question, say so in one sentence. Then, unless it's about " +
  "health, medicine, water or food safety, wild plants, electricity, gas or fire, you may answer from general " +
  'knowledge on a line starting "Not from your books:". Never tell the user a wild plant or mushroom is safe to eat.';

export type Earlier = { question: string; answer: string };

// Under the box, and on what's shared or printed
export const CAREFUL = "AI can make mistakes. It isn't medical advice.";

// Questions about someone hurt, sick or in danger now. Only these get the answer's "Get help now if" box and its call
// button: left to the AI, they went on answers like how to make water safe. Ambiguous words count only with a body
// part or a person, so burning wood, a broken window or a fire in the stove don't.
const URGENT = [
  /\bbleed|\bblood\b|\bwounds?\b|\bgash|\bstab(bed|bing)?\b|\bgunshot|\btourniquet/,
  /\bburn(ed|t|s)?\s+(\w+\s+)?(hand|arm|leg|foot|feet|finger|skin|face|mouth|tongue|eyes?|child|kid|baby|son|daughter|himself|herself|myself|themselves)\b/,
  /\b(got|get|was|were|is|been)\s+(badly\s+)?(burn(ed|t)|scalded)\b|\bburns?\s+(on|to)\s+(his|her|my|their|your|the)\b/,
  /\b(a|bad|serious|deep|second|third|2nd|3rd|degree|chemical|electrical)\s+burns?\b|\btreat(ing)?\s+(a\s+)?burns?\b|\bscald|\bsunburn/,
  /\b(unconscious|unresponsive|passed out|pass(es|ing)? out|faint(ed|ing|s)?|collaps(e|ed|es|ing)|knocked out)\b/,
  /\b(not|n't|cannot|stopped|trouble|hard|difficult\w*|short(ness)? of|struggling|gasping)\s+(\w+\s+)?breath/,
  /\bchok(e|ed|es|ing)\b|\bcpr\b|\baed\b/,
  /\b(chest pains?|heart attack|cardiac|strokes?|seizures?|convuls\w*)\b/,
  /\b(poison\w*|overdos\w*|swallow(ed|s|ing)?|too many (pills|tablets))\b/,
  /\b(drank|drunk|ate|eaten)\s+(\w+\s+){0,2}(bleach|cleaner|antifreeze|gasoline|petrol|kerosene|lamp oil|chemicals?|pills|medicine|mushrooms?|berries)\b/,
  /\b(allerg\w*\s+reaction|anaphyla\w*|epi ?pen|swell\w*|swollen)\b/,
  /\bbroken?\s+(a\s+|an\s+|the\s+)?(bones?|arm|leg|wrist|ankle|ribs?|neck|hip|collarbone|jaw)\b|\b(fractur\w*|dislocat\w*|sprain\w*)\b/,
  /\bbroken?\s+(his|her|my|their|your)\s+(\w+\s+)?(back|hand|foot|nose|finger|toe)\b/,
  /\b(head injur\w*|concuss\w*|hit\s+(his|her|my|their|your|the)\s+head)\b/,
  /\b(hypotherm\w*|frost ?bit\w*|heat ?stroke|heat exhaustion|sunstroke|dehydrat\w*)\b/,
  /\b(drown\w*|electrocut\w*|electric(al)? shock|struck by lightning)\b/,
  /\b(snake ?bit\w*|bitten|(dog|spider|animal|tick|bat|rat|scorpion)\s+bit\w*|stung|(bee|wasp|scorpion|jellyfish)\s+stings?)\b/,
  /\b(suicid\w*|self[- ]?harm|kill (my|him|her|them)sel(f|ves)|want to die)\b/,
  /\b(in labou?r|contractions|giving birth|water (just )?broke|deliver(ing)?\s+(a|the|her|my)\s+baby|miscarr\w*|pregnan\w*)\b/,
  /\b(low blood sugar|hypoglyc\w*|diabet\w*|insulin shock)\b/,
  /\b(carbon monoxide|gas leak|smell(s|ing)?\s+(of\s+|like\s+)?gas|smoke inhal\w*|on fire|trapped|explosion|shooter)\b/,
  /\b(house|home|kitchen|grease|building|apartment|forest|wild|brush)\s?fire|\bfire\s+(in\s+(the|my|our)\s+(house|home|kitchen|building|apartment|room|garage)|is spreading|spreading)\b/,
  /\b(fevers?|feverish|vomit\w*|throwing up|diarrh\w*|infect\w*|rash|pain(s|ful)?|hurts?|hurting|injur\w*|sick|ill|nause\w*|dizz\w*|bruis\w*)\b/,
].map((r) => new RegExp(r.source, "i"));

export const urgent = (question: string) => URGENT.some((r) => r.test(question));

// At most so many characters, ending at a word
const cut = (text: string, most: number) =>
  text.length > most ? `${text.slice(0, most + 1).replace(/\s+\S*$/, "")}…` : text;

// The question, the passages found for it, numbered as the answer cites them, and the chat so far in a few lines:
// the last three questions and the last answer cut short. Each question searches the books afresh.
export function prompt(
  question: string,
  passages: Passage[],
  earlier: Earlier[] = [],
): { instructions: string; prompt: string } {
  const excerpts = passages.map((p, i) => `[${i + 1}] "${p.title}" (${p.bookTitle})\n${p.text}`).join("\n\n");
  const last = earlier.slice(-3);
  const before = last.length
    ? "Earlier in this chat:\n" +
      last
        .map(
          (t, i) =>
            `User: ${cut(t.question, 200)}` + (i === last.length - 1 && t.answer ? `\nYou: ${cut(t.answer, 600)}` : ""),
        )
        .join("\n") +
      "\n\n"
    : "";
  return {
    instructions: SYSTEM,
    prompt:
      before +
      (passages.length
        ? `Library excerpts:\n\n${excerpts}\n\n`
        : "No library excerpts were found for this question.\n\n") +
      `Question: ${question}`,
  };
}

// The answer as plain words: the phone shows text, not Markdown
export function plain(answer: string): string {
  return answer
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[*-]\s+/gm, "• ")
    .trim();
}

// The answer's parts, as the chat shows them: the warning signs in a box of their own, numbered steps, what isn't from
// the books under a label of its own, and the rest as it is. A part still being written comes out the same way.
export type Part =
  | { kind: "warning"; signs: string[] }
  | { kind: "step"; n: number; text: string }
  | { kind: "general"; text: string }
  | { kind: "text"; text: string };

const signsOf = (text: string) =>
  text
    .split(/;\s*/)
    .map((s) => s.trim().replace(/[.;,]$/, ""))
    .filter(Boolean);

// The answer as it's read aloud: what each part is said first, and no numbers citing the books
export function spoken(answer: string, urgent = true): string {
  const cited = (text: string) => text.replace(/\s?\[\d+\]/g, "");
  return parts(answer, urgent)
    .map((p) =>
      p.kind === "warning"
        ? `Get help now if ${p.signs.join("; ")}.`
        : p.kind === "step"
          ? `Step ${p.n}. ${cited(p.text)}`
          : p.kind === "general"
            ? `Not from your books: ${p.text}`
            : cited(p.text),
    )
    .join("\n");
}

// A question that isn't urgent gets no warning signs, whatever the AI wrote.
export function parts(answer: string, urgent = true): Part[] {
  const out: Part[] = [];
  let left = false; // a warning left out: the signs listed under it go too
  for (const raw of plain(answer).split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const last = out.at(-1);
    const warning = /^get help now if:?\s*(.*)$/i.exec(line);
    const step = /^(\d+)[.)]\s+(.*)$/.exec(line);
    const general = /^not from your books:?\s*(.*)$/i.exec(line);
    if (warning && !urgent) {
      left = true;
      continue;
    }
    if (left && line.startsWith("• ")) continue;
    left = false;
    if (warning) out.push({ kind: "warning", signs: signsOf(warning[1]) });
    else if (step) out.push({ kind: "step", n: Number(step[1]), text: step[2] });
    else if (general) out.push({ kind: "general", text: general[1] });
    else if (last?.kind === "warning" && line.startsWith("• ")) last.signs.push(...signsOf(line.slice(2)));
    else if (last?.kind === "general") last.text = `${last.text} ${line}`.trim();
    else out.push({ kind: "text", text: line });
  }
  return out;
}

// The answer as words to share: each part as the chat shows it
export function written(answer: Part[]): string {
  return answer
    .map((p) =>
      p.kind === "warning"
        ? `Get help now if: ${p.signs.join("; ")}.`
        : p.kind === "step"
          ? `${p.n}. ${p.text}`
          : p.kind === "general"
            ? `Not from your books: ${p.text}`
            : p.text,
    )
    .join("\n");
}
