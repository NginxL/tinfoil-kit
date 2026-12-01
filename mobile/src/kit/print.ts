// On paper, on the phone's own print screen, to keep and to save the battery: an answer or directions, as a page of
// HTML written here, every word of it escaped. A book's page prints as it's shown, from the book view itself.
import type { Found, Route } from "../../modules/kit-files";
import { CAREFUL, parts } from "./answer";
import type { Chat, Turn } from "./chats";
import { distance, foundName, instruction, minutes } from "./roads";

const escape = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

// Black on white in the phone's own font, large enough to read by a flashlight, with the day it was printed
function page(title: string, body: string, when: Date): string {
  const day = when.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title><style>` +
    "body{font:16px/1.45 -apple-system,system-ui,Roboto,sans-serif;color:#000;margin:0}" +
    "h1{font-size:24px;line-height:1.25;margin:0 0 16px}h2{font-size:17px;margin:24px 0 8px}" +
    "h3{font-size:15px;margin:16px 0 6px}p{margin:0 0 10px}" +
    ".warning{border:2px solid #000;border-radius:8px;padding:10px 12px;margin:0 0 16px}" +
    ".small,footer{font-size:13px;color:#333}footer{margin-top:28px}" +
    `</style></head><body><h1>${escape(title)}</h1>${body}` +
    `<footer>Printed from Tinfoil Kit on ${escape(day)}</footer></body></html>`
  );
}

// An answer as Ask shows it: the warning signs when the question was urgent, the steps, and the passages it read
export function answerPage(turn: Turn, urgent: boolean, when = new Date()): string {
  return page(turn.question, `${answered(turn, urgent, "h2")}<p class="small">${escape(CAREFUL)}</p>`, when);
}

// A whole chat: each question, with its answer under it, as answerPage has it
export function chatPage(chat: Chat, urgent: (turn: number) => boolean, when = new Date()): string {
  const turns = chat.turns.map((t, i) => `<h2>${escape(t.question)}</h2>${answered(t, urgent(i), "h3")}`).join("");
  return page(chat.title, `${turns}<p class="small">${escape(CAREFUL)}</p>`, when);
}

// An answer's steps and warning, then its sources under a heading of the given level
function answered(turn: Turn, urgent: boolean, heading: "h2" | "h3"): string {
  const answer = parts(turn.answer, urgent)
    .map((p) =>
      p.kind === "warning"
        ? `<p class="warning"><b>Get help now if:</b> ${escape(p.signs.join("; "))}.</p>`
        : p.kind === "step"
          ? `<p><b>${p.n}.</b> ${escape(p.text)}</p>`
          : p.kind === "general"
            ? `<p><b>Not from your books:</b> ${escape(p.text)}</p>`
            : `<p>${escape(p.text)}</p>`,
    )
    .join("");
  const sources = turn.passages.length
    ? `<${heading}>From your books</${heading}>` +
      turn.passages.map((s, i) => `<p class="small">[${i + 1}] ${escape(s.title)}, ${escape(s.bookTitle)}</p>`).join("")
    : "";
  return answer + sources;
}

// Directions as the way's card lists them: where they start, how and how long, each turn, and the map they came from
export function directionsPage(
  way: { to: Found; from?: Found; route: Route; by: string },
  imperial: boolean,
  area: string,
  when = new Date(),
): string {
  const how = `${way.by}: ${minutes(way.route.time)}, ${distance(way.route.dist, imperial)}.`;
  const start = way.from ? `From ${foundName(way.from)}, ${how}` : how[0].toUpperCase() + how.slice(1);
  const turns = way.route.steps
    .map(
      (s, i) =>
        `<p><b>${i + 1}.</b> ${escape(instruction(s))}` +
        (s.type !== "arrive" && s.dist > 0 ? ` <span class="small">${escape(distance(s.dist, imperial))}</span>` : "") +
        "</p>",
    )
    .join("");
  return page(
    `Directions to ${foundName(way.to)}`,
    `<p>${escape(start)}</p>${turns}<p class="small">From this phone's map of ${escape(area)}. Roads may have changed.</p>`,
    when,
  );
}
