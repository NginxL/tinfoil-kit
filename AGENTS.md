# Tinfoil Kit

An offline kit for when the internet goes down, for Apple Silicon Macs and Windows and Linux PCs (x64): local AI (llama.cpp), an offline library (Kiwix) and offline maps (pmtiles, Photon, GraphHopper) in one folder, on the computer's own disk or an external SSD. A kit on an exFAT drive starts on all three.

- `SETUP.command` (`SETUP-Windows.bat` on Windows) sets a kit up and brings it up to date: `./kit update`, `./kit sync`, `./kit test`, whenever the person runs it, on no schedule.
- `Open Tinfoil Kit.command` (`Open Tinfoil Kit for Windows.bat`) runs `./kit open`, which serves it all on 127.0.0.1 and opens the kit page: Ask, Map and Library, and under More: Notes, Share with family, Print the essentials, Make a copy, AI chat and Help.
- A kit is three folders. `TinfoilKit/app/` is this repo's `kit/` as released: only `./kit update` writes it, and it can be deleted any time for a new version's. `downloads/` holds everything sync gets, and `data/` the person's own files (kit.json, logs, notes and pins) with the kit's records in `data/.kit/`. Beside them, the program keeps a launcher for each computer and `Read me first.txt` (`topFiles`). In a git checkout, `kit/` is the app folder, with `downloads/` and `data/` inside it (git-ignored).

How it all works, and why: [docs/DESIGN.md](docs/DESIGN.md). Releases: [docs/RELEASING.md](docs/RELEASING.md). The maintainer is @travisbloom.

## Map

| Path | What it is |
| --- | --- |
| `kit/` | The kit's code. A release is this folder, with the license, README and THIRD-PARTY.md added (`build.sh archive`) |
| `kit/kit.json` | The standard list: settings, programs, models, maps, books and extras. A kit's own is `data/kit.json`, a copy that every command merges a new version's changes into |
| `kit/kit`, `kit/kit.cmd` | Run the kit's program for this computer (`tools/tinfoilkit-<computer> --root <kit folder>`). On Windows: `.\kit.cmd sync`. In a checkout with Go installed, `./kit` builds it first when it's missing or older than its source |
| `kit/tools/tinfoilkit/` | The kit's program, in Go: every `./kit` command, the launcher (`open.go`), sharing on the home network (`gate.go`, `qr.go`), the notes and pins server (`data.go`) and copies on another drive (`copy.go`). `build.sh` builds it for each computer, the same bytes anywhere; `build.sh check` runs gofmt, vet and its tests |
| `kit/tools/portal.html` | The kit page: one file, no build step, styled like the website (paper, ink, signal orange) in the computer's own fonts. Its logic is a `Kit` object, exported for the node tests. The website's Try it demo is a copy of it |
| `kit/tools/pins.json` | The exact build and SHA-256 of every program this version installs (`./kit pins`; the `pin program builds` workflow refreshes it weekly) |
| `kit/tools/regions.json` | The places "Where do you live?" offers, each with its map area, road data, address search, home and languages. `site/build_regions.py` makes it; the weekly `refresh builder sizes` workflow rebuilds it |
| `kit/tools/sources.json` | The kit builder's list, for `./kit pick`: a copy of the website's (`site/build_sources.py` writes both) |
| `kit/tools/release-signers` | The keys a release must be signed with to reach a kit |
| `kit/SETUP.command`, `kit/UNINSTALL.command`, `kit/Open Tinfoil Kit.command` | Setup and updates, removal, and the launcher, for a Mac or Linux: thin scripts around `./kit`. Every question SETUP asks is also an option (`--help`), and `--yes` asks nothing, so an AI agent can hand over one command |
| `kit/SETUP-Windows.bat`, `kit/UNINSTALL-Windows.bat`, `kit/Open Tinfoil Kit for Windows.bat` | The same for Windows, in cmd |
| `mac/` | The Mac app: a door to SETUP and the launcher (`TinfoilKit.m`, one Cocoa file, and `app.sh`), for the website's Mac download once Apple's signing is set up; until then releases leave it out and the website offers no download. `build.sh` builds it; `.github/release.sh` signs and notarizes it |
| `kit/.claude/skills/` | Skills for AI agents that set up or use a kit, with the exact commands, what they print and what to do when they fail: `tinfoil-install`, `tinfoil-update`, `tinfoil-data` (what goes in the kit), `tinfoil-status` (check it, fix it, open it), `tinfoil-home-server`, `tinfoil-copy` (a copy on another drive) and `tinfoil-uninstall`. They ship in releases, so an agent in a kit's app folder finds them |
| `kit/GUIDE.md` | The printable guide that lives in a kit |
| `site/` | The website, tinfoilkit.com: [The website](#the-website) |
| `mobile/` | The phone app, Tinfoil Kit for iPhone and Android: [The phone app](#the-phone-app) |
| `tests/` | Mocks of every download source and server, and the tests that run against them (DESIGN.md, "Tests") |
| `.github/` | The workflows, `release.sh`, and what contributors see: CONTRIBUTING, SECURITY, the code of conduct, issue and pull request templates, CODEOWNERS. `pr-gate.yml` enforces the contribution policy; Dependabot keeps the pinned actions current |
| `docs/` | DESIGN.md, RELEASING.md and the README's pictures |
| `package.json`, `eslint.config.mjs`, `ruff.toml`, `.editorconfig`, `.nvmrc` | Developer tools and their settings: Prettier, ESLint and axe-core (`npm ci --ignore-scripts`), ruff, and the Node version for nvm, which CI and Xcode Cloud use too. Releases leave them out |
| `THIRD-PARTY.md` | Every model, source and program the kit downloads, with its license and use policy |

## Verify

Use the cheapest check that proves the change, and paste its output in the commit or reply. Visual changes to the page or the site come with screenshots.

| Check | Command | When |
| --- | --- | --- |
| Targeted | One test, like `node tests/map_logic_test.js kit/tools/portal.html` (start its mocks as `tests/check.sh` does) | While iterating |
| Format and lint | `npm run lint` (`npm run fix` repairs), `ruff check . && ruff format --check .` (`ruff format . && ruff check --fix .` repairs), `kit/tools/tinfoilkit/build.sh check` | After editing the page, the site, the tests or the program. The quick gate runs them when the tools are installed; CI always does |
| Quick gate | `tests/check.sh` | Before every push. CI runs it on every push |
| End to end | `tests/build_fixtures.sh` once, then `tests/run_all.sh` (Linux x86_64; needs GitHub and download.kiwix.org, which cloud sessions can't reach) | Changes to `kit/tools/` or `kit/kit.json`. CI runs it on those pushes |
| Drive | The `drive test` workflow (`drive.yml`): it sets a kit up on an exFAT disk on a Mac and on Windows, starts it on all three, and films each screen. Pushes to `main` and the nightly run start it when a file it covers changed, and Monday's always runs. By hand: Actions > drive test > Run workflow at `main` (`only: windows-setup` skips the Mac) | Once the bulk of a change to `kit/` or `mac/` is in, before calling it finished: check that its run passed, or run it by hand if a newer push cancelled it |
| Phone app | `cd mobile && npm ci --ignore-scripts && npm run check` (types, lint, unit tests), and `npm run check:android` for its Android code | Changes to `mobile/`. CI runs it and builds the app on push |
| Website | `python3 tests/site_test.py` (with `KIT_AXE=node_modules/axe-core/axe.min.js` it checks accessibility too) | Changes to `site/`. CI runs it on every push |
| Real Mac | `./kit sync && ./kit test` on a real drive | Before a release, by the maintainer |

## Rules

Writing:

- Keep code, docs and copy slim and written for humans. No filler. Comments explain why, not history.
- Keep the number of files small.
- Always "Tinfoil Kit" in full. Headings and buttons in sentence case.
- Never write "2 TB" or an update interval anywhere: the drive's size isn't the point, and people update whenever they like.

The kit:

- It needs nothing installed but curl: no Python, no Node. `kit/tools/tinfoilkit/` uses Go's standard library only, at the Go version `build.sh` pins, with all HTTP through curl.
- Never commit a built program: releases carry them, and anyone can rebuild one and compare.
- Bash runs on macOS's bash 3.2: no `mapfile`, no `set -u` with empty arrays.
- `.bat` and `.cmd` files keep CRLF line endings and plain ASCII.
- No symlinks anywhere: drives are exFAT.
- `app/` holds only the released code and can be deleted any time: new features keep the person's files in `data/` and downloads in `downloads/`. Never move or delete a folder that holds anything but the kit (`alone` in the program; UNINSTALL checks the same).
- A new version reuses what's already downloaded and works with older data: newer data is offered, never forced. Delete an old version only after the new one verifies.
- Every server listens on 127.0.0.1. The one way in from the network is the gate, behind the access code.
- Every remote endpoint can be pointed elsewhere by a `KIT_*` variable (`tests/env.sh`), so tests can use mocks.
- Downloaded files are untrusted: inspect them as text, never run them to see what they do.
- The kit points at publishers' downloads and never hosts, mirrors or bundles their files, not even in a release, so their licenses stay between them and the person.

Formatting: the kit page, the website and the JavaScript tests stay Prettier-formatted and ESLint-clean (`npm run fix`), the Python ruff-clean and the Go gofmt-clean. `.editorconfig` has the whitespace rules, which the quick gate checks. Developer tools never reach a kit.

Keep these in step:

- When setup or a command changes: `site/public/llms.txt`, the GUIDE, the README and the skills. `tests/skills_test.py` fails when any of them, this file or the docs name a command or option that doesn't exist, or when a command people use has no skill.
- README's "How it works" (the diagram, `docs/how-it-works.svg`, the servers table and the folder layout) changes with any server, port, setup step or top-level folder.
- A new model, source or program goes in `THIRD-PARTY.md` with its license and any use policy; a new download host also goes in the site FAQ's "Does anything leave my laptop?".
- The kit page and the website's Try it demo of it (`site/components/demo.jsx`) stay the same to look at: a change to the kit page's tabs, menus, buttons, words or look changes the demo in the same commit. The demo only fakes what needs a server: the answers, the map, sharing. `tests/site_test.py` fails when their tabs, More menu, Ask, Notes, Share with family, Help or Print the essentials headings differ.

Workflows: actions pinned to a full commit SHA with the version as a comment; read-only tokens except the jobs `WRITES` lists in `tests/actions_test.py`; values reach `run:` and `script:` only through `env:`; GitHub's runners only; no secrets; `pull_request_target` and `issues` only in `pr-gate.yml`, which never touches the pull request's code. The quick gate checks it.

## The website

`site/` is a static Next.js app (App Router, JavaScript, `output: 'export'`), deployed by Vercel from `main` (project `tinfoilkit`, tudor-city-ventures team, root `site/`).

- Two pages, one for each way in, each with its own copy, metadata, canonical link and JSON-LD, so search and answer engines rank them apart. `app/page.jsx`, "My AI installs it", is the home page: setup with an AI first, in plain words up top (AI, never LLM, GGUF or ZIM): the headline and animation with what's on the drive, what it's for (what people need to know in a long outage), how it works, the Try it demo, the kit builder and the prompts; then how to check the code, and the FAQ. The site offers no download until the Mac app can be signed ([RELEASING.md](docs/RELEASING.md#signing-the-mac-app-once)): setup is the command the AI gives. `app/agents/page.jsx`, "I'm an AI": `public/llms.txt`, the setup instructions for AI agents, read as the site builds and shown as markdown, with no images or icons. The versions strip in `components/header.jsx` links them, and the head script in `app/layout.jsx` and the redirects in `vercel.json` still land the old links: `/?for=agent` and `#instructions` on `/agents`, and `/ai-setup`, once a third page, on the home page.
- `components/site.jsx` has what the pages share (metadata, JSON-LD, FAQ markup, the footer), `app/globals.css` the styles, and the rest of `components/` the interactive parts: the animated hero (`hero.jsx`, on a canvas), the kit builder (`builder.jsx`), Set up with your AI and its dialog with the prompt (`setup.jsx`) and the Try it demo of the kit page (`demo.jsx`, with answers written ahead of time and a sample town in `demo-data.js`, so it runs no AI and needs no server).
- shadcn/ui is only for form controls (`components/ui/`); everything else is plain CSS.
- `site/build_sources.py` makes the builder's data (`sources.json`, and the kit's copy in `kit/tools/`) from `kit/kit.json` and copies `kit/kit.json` and `kit/tools/regions.json` beside it; `app/[file]/route.js` serves them. The weekly `refresh builder sizes` workflow updates the sizes (`./kit plan --json`).
- `site/build_images.py` draws the favicons and link-preview cards from the mark, `public/icon.svg`.
- For search and AI answer engines: `app/robots.txt` lets every crawler in and names `app/sitemap.xml`, which lists the two pages; each page's JSON-LD describes it (the kit, how to set it up and its source, the instructions for agents), and each FAQ entry carries schema.org Question markup. A copy change that alters a fact in the JSON-LD (`jsonLd` in each page: what the kit needs or does) updates it too. New FAQ entries copy the others' markup, and "What is Tinfoil Kit?" stays first on the home page: answer engines quote it.
- Packages are exact versions in `site/package.json`, installed with `npm ci --ignore-scripts`. Add one only when the site needs it, a release at least a week old, and list it in `THIRD-PARTY.md`.
- To work on it: `cd site && npm ci --ignore-scripts && npm run dev`. Next.js's guides for the installed version are then in `site/node_modules/next/dist/docs/`. Also run `npm run skills` there: it installs agent skills for this stack (React and Next.js practices, web design review, shadcn/ui, answer-engine optimization, schema.org markup) from their publishers, at the commits `site/skills.py` pins, into `site/.claude/skills/`, which git ignores. Where a skill and this file disagree, this file wins. Move a pin only after reading what changed (`python3 site/skills.py --latest` prints the links).

## The phone app

`mobile/` is Tinfoil Kit for iPhone and Android: an Expo app (React Native, TypeScript, Expo Router) with its own releases, separate from the kit's, and its own license: GPL-3.0 (`mobile/LICENSE`, with an exception for the Google libraries it links), where the rest of the repo is MIT. Its main way in is downloading from the internet, since most people have no drive; a kit on the home network is the other, behind the same access code as Share with family, over TLS held to the kit's own key (`src/kit/home.ts`). A phone shares its books and map with another the same way, behind a code on its screen, over TLS to a key of its own that its QR code names (Settings, Share with a phone: `src/kit/share.ts`), or sends one book with AirDrop or Quick Share (touch and hold it in Reading), which the other adds in Settings once the ZIM's own checksum matches, asking before it replaces one there (`src/kit/add.ts`). Every copy, from a file, a phone or a kit, says "not checked yet" until the phone can check it against Kiwix's SHA-256 (`src/kit/downloads.ts`).

- The phone gets the kit's books in their smallest editions (`src/kit/catalog.ts`, from `site/kit.json` and `site/sources.json`, which Metro reads from `../site`), its area's map with directions and search from its road data (Geofabrik's, which the phone prepares once with `roads.c`, the same C on both phones: `src/kit/roads.ts`), each turn said as it comes in the phone's own voice (`Voice.swift` and `Voice.kt`), and Ask, a chat with the AI built into the phone (Apple's on iPhone, Gemini Nano on Android), which answers from what it finds in the books, citing each passage, with the nearest help on the map when a question calls for it (`src/kit/answer.ts`; the chats stay on the phone, `src/kit/chats.ts`). Ask is for when there's no other help, and says so: a notice to understand before the first question, a band while the phone is online, and under each answer that AI can be wrong and isn't medical advice, with Report; it never works out a dose, and Settings has Terms and privacy (`src/screens/terms.tsx`). On a phone without one, Ask says why, and the books and map work as ever. No accounts, nothing to pay, big downloads on Wi-Fi unless the person allows mobile data.
- The look is each phone's own, light and dark: iOS's grouped lists and system colors, Android's Material 3, with the kit's signal orange as the one accent (`src/theme.ts`, `src/components/group.tsx`). Only the first run's slides keep the kit page's paper and ink. Copy follows the rules above.
- Layout: `src/app/` holds routes only, since every file there is a screen (Ask, Map, Reading, which has the books on the phone, and Settings, with a menu between them as chat apps have one, with the chats: over the screen from its button at the top left on a phone, and a column at the left on a wide screen, `src/components/menu.tsx`; and the three slides of the first run, after which the download guide opens over Ask: where you live, the essentials and packs to add, each download with a page of its own, and every download by topic from Settings, `src/screens/guide.tsx` and `src/screens/downloads.tsx`, with their words in `src/kit/guide.ts`); `src/screens/` the bigger screens' bodies, `src/components/` what screens share and `src/kit/` the logic, each test beside its file; `modules/kit-files/` is the native code Expo lacks: the downloads (books go to the phone's own downloader and are checked and filed with the app closed, `Books.swift` and `Books.kt`, except that Android's can't hold a kit's key, so the app copies from a kit itself; the map comes in parts), the TLS to a kit (`KitTLS` in `Home.swift` and `Home.kt`), the camera that reads a kit's or phone's QR code (`ScannerView`: iOS's own reader, and ZXing on Android, since Google's sends Google metrics), zstd's decoder for the books' pages (`ios/zstddeclib.c`, zstd 1.5.7's single-file decoder, as its `combine.py` makes it; zstd-jni on Android), keeping books out of iOS backups, the small server a phone shares with (`Home.swift` and `Home.kt`: only the files it lists, only with its code, over TLS with the phone's own key, `PhoneKey`), and the page view that shows a book, asking the app for each file (`src/kit/books.ts` answers, from the app's own reader for Kiwix's ZIM files, `src/kit/zim.ts`) and reaching nothing else. Search, in Ask and in each book, reads the book's own full-text index (`src/kit/fulltext.ts`: libzim's Xapian index, read by the app, since Xapian is GPL too) and ranks pages as Kiwix does. `e2e/` has the Maestro tests CI runs on a simulator and an emulator, in parts (`e2e/config.yaml`), with `e2e/internet.py` standing in for Kiwix, serving the books `tests/make_zims.py` makes, for Protomaps, serving the piece of its world map `src/kit/protomaps.test.ts` makes, for a kit at home, and for another phone copying from this one. `e2e/qa.py` runs them, filmed (`tests/drive.py record`), and a part that fails runs once more on a fresh install. Then it checks that each video shows the screens the test took when it took them, compares those screens with the last run's, and sums up the run on its page: the result, the videos captioned with the steps' labels, the screens that changed and the builds to try. The report job's log, which a cloud session can read though it can't download artifacts, has a few screens (`SHOW` in `mobile.yml`), each failed part's screen and every screen of `e2e/ipad/screens.yaml`, which the iPhone's job runs on an iPad afterwards, upright and on its side, in light and dark, each in base64 on one line, and ends with the summary. `store/screens.yaml` takes the App Store's and Google Play's screenshots from the build to try, on the real internet, when the `store screenshots` workflow is run by hand; its print jobs' logs have each screen whole, a part in each.
- Every build has a hidden testing menu, opened by seven taps on This phone in Settings: it pretends what a tester can't easily make happen (the phone's AI and talking to type in each state, a full phone, downloads that fail, no internet, tips and backing that go through or fail, made-up backers on the Supporters page), sends Sentry a test error or crash and starts over in a few ways (`src/kit/qa.ts`, `src/screens/testing.tsx`). Each App Store submission names it in the notes for App Review, as Apple's rules bar hidden features it isn't told about. Each CI run's page links builds to try by hand, which download from the real internet: an Android app and an iPhone simulator app.
- Crash reports, errors and feedback go to Sentry (project `tinfoil-kit` in the `dotheysupportit` organization: `src/kit/sentry.ts`): nothing while all is well, no IDs or IP addresses, and Send crash reports in Settings turns crashes and errors off. The IDs Sentry's phone code adds to a native crash report, out of the app's reach, the project's settings remove (Security & Privacy: Prevent Storing of IP Addresses, and an Advanced Data Scrubbing rule that removes anything in `$user.id || contexts.device.id || contexts.app.device_app_hash`). Send feedback, also in Settings (`src/screens/feedback.tsx`), takes what someone says or types, as Ask's question box does, and Report, under an answer, sends that question and answer, tagged `kind:report`; the phone turns speech into text itself (`useDictation` in `src/kit/speech.ts`: `Dictation.swift` on SpeechAnalyzer from iOS 26, `Dictation.kt` on Android's on-device recognizer from Android 12), never a recognizer online. Xcode Cloud keeps the one secret, `SENTRY_AUTH_TOKEN`, with which the build uploads debug symbols (`ci_scripts/ci_post_clone.sh`). CI has no token: its builds upload nothing (`SENTRY_DISABLE_AUTO_UPLOAD`, which a local Release build needs too), its tests send Sentry nothing (`EXPO_PUBLIC_SENTRY_DSN` empty), and its builds to try report as TestFlight's do, without symbols.
- Tips and founding backers: Support Tinfoil Kit, first in Settings, offers two tips and a founding backer's spot through the App Store or Google Play (`Tips.swift` and `Tips.kt`: StoreKit and the Play Billing Library; a tip is finished or consumed at once, and a backer's purchase is one the store keeps, so it comes back after a reinstall), and none of it unlocks anything. `site/public/phone.json`, which the app reads from tinfoilkit.com at most once a day with no cookies or ID (`src/kit/tips.ts`), and which it's built with for before then, sets whether a card at the end of Reading offers tips too (`library`). With a `b` and a `test` name, phones split in half by a random value that never leaves the phone, and each half pays with its own products (`tip.a.1`, `tip.a.2` and `backer.a`; `tip.b.1`, `tip.b.2` and `backer.b`: tips at $1 and $10 in both, backing at $25 in a and $100 in b, in both stores), so the stores' sales reports say which half gives more; a new test name splits them afresh. Backers get spots on the Supporters page, from Settings and Support (`src/screens/supporters.tsx`): the First 10, First 100 and First 1,000, then everyone after, each cohort's spots smaller than the one before, with the spots still open. After paying, a form takes a name to show, an idea for an avatar and a message, each optional, and sends them to Sentry as feedback tagged `kind:backer`, with the store's signed receipt attached (`src/kit/backers.ts`). A spot reaches phones in a new version of the app ([Adding a founding backer](#adding-a-founding-backer)), and a phone finds its own by its purchase's key.
- TestFlight: Xcode Cloud builds main for the internal testers, from `mobile/TinfoilKit.xcworkspace`, which holds the iOS project and its pods once `mobile/ci_scripts/ci_post_clone.sh` has made them as CI does, with Xcode Cloud's build number. Both sit beside `ios/`, since prebuild clears an `ios/` without a project. Apple keeps the signing key, so the repo stays free of secrets. Xcode Cloud takes Swift packages only at the versions the workspace's `Package.resolved` pins: MapLibre Native, at the version MapLibre React Native asks for (`ci_scripts/xcode-cloud.test.ts` checks). An upload needs each required-reason API the app calls named in `ios.privacyManifests` in `app.json`.
- Packages are exact versions in `mobile/package.json`, each a release at least a week old (`npm install --before=<a week ago> --save-exact`), installed with `npm ci --ignore-scripts`; match versions to the Expo SDK with `EXPO_OFFLINE=1 npx expo install --check`. List new ones in `THIRD-PARTY.md`.
- To work on it: `cd mobile && npm ci --ignore-scripts && npm run skills` (Expo's, Callstack's and Vercel's guides, pinned in `mobile/skills.py`, into the git-ignored `mobile/.claude/skills/`; this file wins where they disagree), then `npm run check`, which takes seconds: the logic's tests stand in for the phone (`src/kit/downloads.test.ts`). `npm run check:android` type-checks the Android code in about a minute, with a JDK. Nothing short of CI's iPhone build checks the Swift: about 30 minutes when native code changed, 10 when only JavaScript did, since CI then reuses the last build. A cloud session can't run a simulator: `npx expo export --platform web` and a browser give a rough look, and CI builds and tests the real apps.

## Workflow

Until the `main` ruleset requires pull requests ([RELEASING.md](docs/RELEASING.md#launch-once), step 4), the maintainer's agents commit straight to `main` in small increments, with no pull requests or review. Run the quick gate before each push and check CI after.

## Outside contributors

If you can't push to this repo, you're working for an outside contributor: [.github/CONTRIBUTING.md](.github/CONTRIBUTING.md) applies, and the Workflow section above doesn't.

- Open a pull request only for an open issue labeled `accepted`, and link it with `Closes #N`. Others are closed automatically.
- A feature, in an issue or a pull request, shows what it does in a screenshot or a short screen recording, which the person you work for makes or checks. Keep its description to a few plain sentences: the maintainer closes padded, AI-sounding text.
- The person you work for reads every issue and pull request before it's posted. Don't post on your own.
- Issues go through a form at `/issues/new/choose`, sent from the browser. Ones made with `gh` or the API skip the form and are closed automatically.
- Never add a `Signed-off-by` line. Only that person can sign off.

## From a cloud session

Cloud sessions can't reach library.kiwix.org, GitHub releases or most download hosts. Use the workflows instead: `kiwix search` (run by hand with search words) runs `./kit search`; `refresh builder sizes` runs `./kit plan --json`, lists any kit.json source that no longer resolves, and rebuilds `kit/tools/regions.json`; `pin program builds` runs `./kit pins`.

## Adding or replacing a library source

1. Find the exact ZIM name: run the `kiwix search` workflow (cloud) or `./kit search WORDS`.
2. Add it to `library` in `kit/kit.json` with a priority and a short note that ends with the rough size.
3. Give it a title and a one-line "why" in `COPY` in `site/build_sources.py`, and the page it comes from in `SOURCES` unless its name starts with that site's address, and check its group regex. If `THIRD-PARTY.md` doesn't cover its license yet, add it. Add its id to "What goes in" in `site/public/llms.txt`, where AIs find the ids for the setup command.
4. `python3 site/build_sources.py`, then `tests/check.sh`. After pushing, run `refresh builder sizes` to fill in the real size and confirm it resolves.

## Adding a founding backer

Each backer's card waits in Sentry until a version of the app has their spot. Real ones come only once the app is in the stores.

1. In Sentry (project `tinfoil-kit`), find the unresolved feedback tagged `kind:backer`, including any Sentry filed as spam. Each has the card (name, avatar idea, message) and `receipt.json`: the store's signed receipt, with the product, the day it was bought and the purchase's `key`.
2. Check each receipt with `node mobile/store/backer.ts receipt.json`: it prints the product, the day it was bought, the `key` and any problems, such as a receipt the store didn't sign, a sandbox or test purchase, or a key that isn't the card's. Leave out any with a problem. A later card with the same `key` is the backer changing theirs: it replaces the earlier one, and a spot already out keeps its number.
3. Read it as a person would: no links, no real people, brands or characters, nothing hateful or sexual. A name that breaks this becomes "A founding backer", a message that does is left out, and an idea that does gets an avatar of a lighthouse.
4. Number new spots after the highest in `mobile/src/kit/supporters.ts`, in the order they were bought. A number never changes once a version has it, and a refunded backer keeps their spot unless someone reports it.
5. Make the avatar through Vercel AI Gateway (the tudor-city-ventures team) in the house style, like `mobile/assets/supporters/example.jpg`: "A round two-color screen-print emblem of IDEA: ink #1C1F1A and signal orange #D9531E on cream #F3F0E6, thick outlines, flat shapes, no text, letters, logos, real people or characters." Save it as a 512 by 512 JPEG under 40 KB at `mobile/assets/supporters/N.jpg`.
6. Add `{ n, name, date, message, avatar, key }` to `SUPPORTERS`, with the day it was bought (`YYYY-MM-DD`, UTC) and the receipt's `key`, and run the phone app's check.
7. Ask the maintainer yes or no on each new spot, with its avatar and words. Push only the approved ones, then resolve their feedback in Sentry, and the turned-down ones too.

## Guardrails

- Never run a real `./kit sync` in CI or a cloud session: it downloads about 300 GB. Use the mocks in `tests/`.
- Vercel: touch only the `tinfoilkit` project in the tudor-city-ventures team. Never change other projects or team settings.
- A release reaches every kit at its next SETUP (`./kit update`). Publish one only with the maintainer's OK, from a commit that passed CI and a real-Mac run, with `.github/release.sh` on the maintainer's Mac ([docs/RELEASING.md](docs/RELEASING.md)). Kits install only releases signed with a key in `kit/tools/release-signers`, and that key never goes into GitHub or a workflow. Nor does the Developer ID certificate that signs the Mac app: it stays in that Mac's keychain.
- Ask the maintainer before buying anything and before anything that can't be undone.
- If missing access blocks you (GitHub, Vercel, anything else), stop and say exactly what to grant. Don't work around it.
