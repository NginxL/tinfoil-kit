// What the AI built into the phone is asked, and its answer in parts to show: steps first, the warning signs apart
import type { Passage } from "./search";

// Both phones' AIs hold about 3,000 words at once, these instructions, the excerpts, the chat so far and the answer
// together, so they stay short
const SYSTEM =
  "You are Tinfoil Kit, an emergency helper on this phone. The internet and phone service may be down, so the user " +
  "can't look anything up. Answer from the library excerpts, calmly and briefly, in plain text without Markdown. " +
  'If someone may be hurt or in danger, start with one line: "Get help now if:" and the warning signs, separated by ' +
  "semicolons. Then give numbered steps (1. 2. 3.), each short, leading with what to do. Quote amounts, times, " +
  "temperatures and doses exactly as the excerpts give them, and never invent one. Never work out a dose for " +
  "someone's weight or age: say to follow the label or ask a pharmacist. Cite the excerpts like [1] after " +
  "what they support. If the excerpts don't cover the question, say so in one sentence. Then, unless it's about " +
  "health, medicine, water or food safety, wild plants, electricity, gas or fire, you may answer from general " +
  'knowledge on a line starting "Not from your books:". Never tell the user a wild plant or mushroom is safe to eat.';

export type Earlier = { question: string; answer: string };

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
export function spoken(answer: string): string {
  const cited = (text: string) => text.replace(/\s?\[\d+\]/g, "");
  return parts(answer)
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

export function parts(answer: string): Part[] {
  const out: Part[] = [];
  for (const raw of plain(answer).split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const last = out.at(-1);
    const warning = /^get help now if:?\s*(.*)$/i.exec(line);
    const step = /^(\d+)[.)]\s+(.*)$/.exec(line);
    const general = /^not from your books:?\s*(.*)$/i.exec(line);
    if (warning) out.push({ kind: "warning", signs: signsOf(warning[1]) });
    else if (step) out.push({ kind: "step", n: Number(step[1]), text: step[2] });
    else if (general) out.push({ kind: "general", text: general[1] });
    else if (last?.kind === "warning" && line.startsWith("• ")) last.signs.push(...signsOf(line.slice(2)));
    else if (last?.kind === "general") last.text = `${last.text} ${line}`.trim();
    else out.push({ kind: "text", text: line });
  }
  return out;
}
