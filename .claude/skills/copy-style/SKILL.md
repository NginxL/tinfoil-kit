---
name: copy-style
description: How Tinfoil Kit's words read, in Apple's writing style. Use before writing or changing any words people see, in the phone app, the kit page, the website, alerts, errors, buttons, notifications, store listings or printed pages.
---

# Tinfoil Kit's copy style

Every word people see follows Apple's writing guidance ([Human Interface Guidelines, Writing](https://developer.apple.com/design/human-interface-guidelines/writing)). Only a safety warning about someone hurt, sick or in danger now takes the CDC's crisis style ([below](#safety-warnings)). The maintainer chose this on 2026-11-30. AGENTS.md's writing rules apply as well.

## The voice

- Clear, calm and friendly, the way a capable person would say it. Write to "you".
- Plain words. Say AI, book, map and directions, never LLM, model, GGUF, ZIM, tiles or pmtiles.
- Short sentences, one idea each. Lead with what the person needs, and cut what doesn't help them act.
- Contractions: it's, you're, can't.
- No "please", no exclamation marks, no "simply", "just" or "easy", no jokes in errors, no blame.
- "Tinfoil Kit" in full, never "Tinfoil" or "the kit app".
- One name for one thing, everywhere: Ask, Map, Reading, Downloads, Settings.

## Each kind of text

- **Titles and headings:** sentence case, no period. A screen's title names it: "Downloads", "What to download".
- **Buttons and menu items:** a verb for what happens, sentence case, no period: "Download", "Delete chat", "Print directions". "Cancel" backs out and "Not now" puts off. Use a verb in place of "OK" wherever one fits.
- **Alerts:** a title that says what happened or asks the question ("Delete this chat?"), a message only when it helps decide ("It comes off this phone."), and buttons that repeat the verb ("Delete", "Cancel"). Use the destructive style for anything that deletes.
- **Errors:** what happened and what to do next, in the person's terms: "This book didn't download. Check your connection and try again." No codes, and never "error" or "failed to".
- **Empty screens:** what will be here and how to get it: "Your chats show here. They stay on this phone."
- **Placeholders:** what to type, not instructions: "Ask anything", "Address or place in Alabama".
- **Details under a row:** one short line. Sizes come as the app works them out ("1.2 GB"), never "2 TB" or how often to update.
- **Permission pop-ups:** what it's for in one sentence, and that it stays on the phone when it does.
- **Accessibility labels:** the action or the thing, as a button would say it: "Menu", "Read aloud", "Print this page".
- **Numbers:** numerals, with a space before the unit: 5 min, 1.2 mi, 3 GB.

## Safety warnings

Only for someone hurt, sick or in danger now: the answer's "Get help now if" box and its call button, and warnings like Ask's notice. These follow the CDC's crisis and emergency risk communication style.

- Lead with the action: "Get help now if: …"
- Simple and specific, with no hedging and no reassurance that could turn out wrong.
- Say what to do now, and when to get help.

## Examples from the app

| Before | After |
| --- | --- |
| AI can be wrong. Not medical advice: see a doctor when you can. | AI can make mistakes. It isn't medical advice. |
| Search Alabama | Address or place in Alabama |
| Get books for this phone. Big ones wait for Wi-Fi unless you allow mobile data. | Big downloads wait for Wi-Fi unless you allow mobile data. |

## Before you finish

- Read it aloud. Would a calm person say it that way?
- Cut any word that doesn't help.
- Check that each button says what it does.
- Tests and the phone app's end-to-end flows match words exactly: change them in the same commit (search `mobile/e2e/`, `mobile/store/`, the `*.test.tsx` files and `tests/` for the old words).
- The kit page and the website's Try it demo keep the same words (AGENTS.md, "Keep these in step").
