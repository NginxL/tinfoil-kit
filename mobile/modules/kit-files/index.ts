// The bits of native code Expo lacks: book downloads that are checked and filed in the library with the app closed,
// books from a file checked the same way, unpacking the books' pages fast, keeping books out of iOS backups, downloads
// that take exactly the part of a file asked for, the view that shows a book's pages, asking the app for each file they
// need and reaching nothing else, finding a kit shared on the Wi-Fi, reading its QR code with the camera, sharing this
// phone like one, whether the connection is a phone's hotspot, the phone's AI, tips through the App Store
// or Google Play, directions and address search from the region's road data, speaking in the phone's own voice, and
// turning what someone says into text.
import { requireNativeView, requireOptionalNativeModule } from "expo";
import { useEffect, useState, type ComponentType, type Ref } from "react";
import type { ViewProps } from "react-native";

const native = requireOptionalNativeModule<{
  excludeFromBackup?(path: string): void; // iOS only: app.json turns Android's backups off
  download(o: DownloadOptions): Promise<number>;
  look?(o: DownloadOptions): Promise<Looked>; // Android only
  stopDownloads(): void;
  libraryPath(): string;
  startBook(o: BookOptions): Promise<void>;
  stopBook(id: string): void;
  forgetBook(id: string): void;
  books(): Promise<NativeBook[]>;
  addBook(from: string, to: string): Promise<Added | number>; // its size alone from builds before the SHA-256
  adding(): { done: number; total: number };
  moveBook(from: string, to: string): void;
  unzstd?(path: string, offset: number, length: number): Uint8Array; // missing from builds before it
  forgetPages?(): Promise<void>; // missing from builds before it
  findKits(seconds: number): Promise<FoundKit[]>;
  kitRequest?(o: KitRequest): Promise<KitAnswer>; // missing from builds before it
  cameraAccess?(): Promise<boolean>; // missing from builds before the camera
  startSharing(o: ShareOptions): Promise<number>;
  stopSharing(): void;
  sharing(): Sharing;
  newCode(): string;
  phoneName?(): string; // Android only, and missing from builds before it
  aiState?(): string; // iOS only: Apple Intelligence
  aiAnswer?(instructions: string, prompt: string): Promise<string>; // iOS only
  aiFits?(): boolean; // whether the phone can run the AI it downloads, in the builds that have it
  aiStream?(id: string, instructions: string, prompt: string, model?: string): Promise<string>;
  aiStop?(id: string): void;
  aiRelease?(): void;
  settleTips?(): void | Promise<void>; // missing from builds before tips; a promise on Android
  tipPrices?(ids: string[]): Promise<{ id: string; price: string }[]>;
  tip?(id: string): Promise<"done" | "pending" | "cancelled">;
  back?(id: string): Promise<Record<string, string>>; // missing from builds before the backer's tier
  backed?(ids: string[], restore: boolean): Promise<Record<string, string>>;
  yearly?(ids: string[]): Promise<Record<string, string>>; // missing from builds before yearly tips
  roadsBuild?(pbfs: string, dir: string): Promise<void>; // a path on each line; missing from builds before directions
  roadsBuilding?(): number;
  stopRoads?(): void;
  closeRoads?(): Promise<void>;
  roadsRoute?(file: string, points: number[], mode: string, heading: number): Promise<string>;
  roadsSearch?(file: string, words: string, lat: number, lon: number, limit: number): Promise<string>;
  roadsNearest?(file: string, kind: string, lat: number, lon: number, limit: number): Promise<string>;
  speak?(text: string, language: string): Promise<boolean>; // missing from builds before it
  stopSpeaking?(): void | Promise<void>;
  isSpeaking?(): boolean;
  follow?(mode: string, title: string, text: string): Promise<boolean>; // missing from builds before it
  followNote?(title: string, text: string): void; // Android only
  stopFollowing?(): void | Promise<void>;
  print?(html: string, name: string): Promise<void>; // missing from builds before printing
  copy?(text: string): void | Promise<void>; // missing from builds before copying
  dictationState?(): Promise<string>; // missing from builds before talking to type
  dictationDownload?(): Promise<void>;
  micAccess?(): Promise<boolean>;
  permission?(need: string): "granted" | "ask" | "off"; // iOS only, and missing from builds before it
  dictationStart?(): Promise<void>;
  dictationStop?(): Promise<string>;
  dictationCancel?(): Promise<void>;
  addListener(event: "onMetered", listener: (e: { metered: boolean }) => void): { remove(): void };
  addListener(event: "onAIText", listener: (e: { id: string; text: string }) => void): { remove(): void };
  addListener(
    event: "onDictation",
    listener: (e: { words: string; error?: string | null }) => void,
  ): { remove(): void };
  addListener(event: "onFix", listener: (e: PhoneFix) => void): { remove(): void };
  addListener(event: "onFollowEnd", listener: () => void): { remove(): void };
}>("KitFiles");

export type BookOptions = {
  id: string; // this download's own id
  book: string;
  title: string; // Android shows it while it downloads
  url: string;
  incoming: string; // where it lands to be checked
  path: string; // where it goes once it's checked
  sha256?: string;
  cellular: boolean; // false: Wi-Fi only, never a phone's hotspot
  headers?: Record<string, string>; // a kit at home's access code
  pin?: string; // a kit's key, for an https address: no other is trusted
};

export type BookState = {
  id: string;
  book: string;
  state: "downloading" | "downloaded" | "ready" | "failed"; // downloaded: being checked
  cellular: boolean;
  received?: number;
  total?: number;
  error?: string;
};

type NativeBook = Omit<BookState, "error"> & { error: string };

// The folder books go in, as a path: on Android, the app's own folder on shared storage, where its downloader writes
export function libraryPath(): string | undefined {
  return native?.libraryPath();
}

// A book, downloaded by the phone (it carries on with the app closed), then checked against its SHA-256 and moved
// into the library, also with the app closed. Its progress and outcome come from books().
export function startBook(o: BookOptions): Promise<void> {
  if (!native) return Promise.reject(new Error("Books download in the phone app"));
  return native.startBook(o);
}

// Stops a book's download, or lets go of one that's being checked
export function stopBook(id: string) {
  native?.stopBook(id);
}

// Lets go of a finished download's outcome, once the app has it
export function forgetBook(id: string) {
  native?.forgetBook(id);
}

export async function books(): Promise<BookState[]> {
  if (!native) return [];
  return (await native.books()).map(({ error, ...b }) => (error ? { ...b, error } : b));
}

export type Added = { bytes: number; sha256?: string };

// A book from a file, such as one sent with AirDrop or Quick Share: moved (iOS, which gives the app its own copy) or
// copied (Android) to `to`, and checked against the MD5 checksum that ends every ZIM file. Resolves with its size and
// its SHA-256, worked out in the same pass, for checking it against Kiwix's later. Its errors' codes: ERR_NOT_A_BOOK,
// ERR_DAMAGED (cut short or changed on the way), ERR_FILE.
export async function addBook(from: string, to: string): Promise<Added> {
  if (!native) throw new Error("Books are added in the phone app");
  const got = await native.addBook(from, to);
  return typeof got === "number" ? { bytes: got } : got;
}

// How much of the book being added is checked, in bytes
export function adding(): { done: number; total: number } {
  return native?.adding() ?? { done: 0, total: 0 };
}

// A checked book into its place in the library, over any file there
export function moveBook(from: string, to: string) {
  if (!native) throw new Error("Books are added in the phone app");
  native.moveBook(from, to);
}

// A cluster of a book's pages, a Zstandard frame at `offset` in its file, decompressed by zstd's own decoder: for the
// ZIM reader, where the phone has it
export const unzstd = native?.unzstd && native.unzstd.bind(native);

// What books' pages stored on the phone (some keep their list of documents), gone: for Wipe all data
export function forgetPages(): Promise<void> {
  return native?.forgetPages?.() ?? Promise.resolve();
}

export type DownloadOptions = {
  url: string;
  path: string;
  cellular: boolean; // false: Wi-Fi only, never a phone's hotspot
  headers?: Record<string, string>; // a kit at home's access code
  pin?: string; // a kit's key, for an https address: no other is trusted
  offset?: number;
  length?: number;
  at?: number;
};

export function excludeFromBackup(path: string) {
  native?.excludeFromBackup?.(path);
}

// A file on the internet, or `length` bytes of it from `offset`, into a new file, or at `at` into one that's there
// already, while the app is open. Resolves with how many bytes came. Its errors' codes: ERR_NOT_ON_WIFI (only mobile
// data, and it isn't allowed), ERR_OFFLINE, ERR_HTTP_<status>, ERR_NO_RANGE (the server sent other bytes than those
// asked for, and was stopped), ERR_GONE (the file to go into was deleted), ERR_STOPPED.
export function download(o: DownloadOptions): Promise<number> {
  if (!native) return Promise.reject(new Error("Maps download in the phone app"));
  return native.download(o);
}

// Where a file on the internet ends up once redirects are followed, its status (200 when it's there), size and when it
// last changed, asked by Android's own downloader as a download's parts are, with download's errors. Undefined on an
// iPhone, where fetch is the phone's own.
export type Looked = { url: string; status: number; size: number; modified: string };
export function look(url: string, cellular: boolean): Promise<Looked> | undefined {
  return native?.look?.({ url, path: "", cellular });
}

export function stopDownloads() {
  native?.stopDownloads();
}

// Whether the phone's connection costs money, as the downloads see it: mobile data, or a phone's hotspot, which
// expo-network calls Wi-Fi. Books wait it out unless the person allows mobile data. False until the phone says.
export function useMetered(): boolean {
  const [metered, setMetered] = useState(false);
  useEffect(() => {
    const listening = native?.addListener("onMetered", (e) => setMetered(e.metered));
    return () => listening?.remove();
  }, []);
  return metered;
}

export type Page = { url: string; title: string; back: boolean; forward: boolean; loading: boolean; gone?: boolean };
type Event<T> = { nativeEvent: T };

export type BookViewHandle = {
  load(url: string): Promise<void>;
  back(): Promise<void>;
  forward(): Promise<void>;
  find(): Promise<void>; // iOS's find on page
  print?(): Promise<void>; // the page as it's shown, on the phone's print screen; missing from builds before it
  respond(id: number, status: number, mime: string, body: Uint8Array): Promise<void>;
  respondFile(id: number, status: number, mime: string, path: string, offset: number, length: number): Promise<void>;
};

export type BookViewProps = ViewProps & {
  ref?: Ref<BookViewHandle>;
  start: string; // the first page's address
  onAsk(e: Event<{ id: number; url: string; main: boolean }>): void; // answer with respond or respondFile
  onPage?(e: Event<Page>): void;
  onLeave?(e: Event<{ url: string }>): void; // a link out of the book was tapped
  onOpen?(e: Event<{ url: string; mime: string }>): void; // a file the view can't show itself
};

let view: ComponentType<BookViewProps> | undefined;

export function bookView(): ComponentType<BookViewProps> | undefined {
  if (!native) return undefined;
  view ??= requireNativeView<BookViewProps>("KitFiles");
  return view;
}

export type ScannerProps = ViewProps & {
  onScan(e: Event<{ data: string }>): void; // each code once, when the camera first reads it
};

let scanner: ComponentType<ScannerProps> | undefined;

// The camera, reading QR codes: on the phone itself, by iOS on an iPhone and by ZXing on Android, so no picture leaves
// it. Shown once cameraAccess says yes. None in a build from before it.
export function scannerView(): ComponentType<ScannerProps> | undefined {
  if (!native?.cameraAccess) return undefined;
  scanner ??= requireNativeView<ScannerProps>("KitFiles", "ScannerView");
  return scanner;
}

// Whether the app may use the camera: the first time, the phone asks the person
export async function cameraAccess(): Promise<boolean> {
  return native?.cameraAccess ? native.cameraAccess() : false;
}

// A kit shared on this Wi-Fi, or a phone shared like one: its name, and where it answers
export type FoundKit = { name: string; host: string; port: number; phone: boolean };

// The kits shared on this Wi-Fi, and phones shared like one, found in that many seconds by the name each gives itself
// on the network (Bonjour). The first search asks the person to let the app find devices on the local network.
export async function findKits(seconds: number): Promise<FoundKit[]> {
  return native ? native.findKits(seconds) : [];
}

export type KitRequest = {
  url: string; // https://host:port/path
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  pin?: string; // the kit's key, when known: no other is trusted
  timeout?: number; // seconds
};

// The kit's answer, and the key it showed (`pin`)
export type KitAnswer = { status: number; body: string; pin: string };

// A request to a kit at home over TLS, to the key its pin names, or with no pin to whatever key it shows first, which
// the answer says: for the first visit to a kit found on the Wi-Fi or typed in, whose key is then kept (a QR code's
// link names the key, so a kit scanned is never in doubt). Its errors' codes: ERR_TLS (no TLS there: a kit from before
// it, or a phone with a build of this app from before it), ERR_PIN (a key other than the pin), ERR_OFFLINE,
// ERR_REQUEST.
export function kitRequest(o: KitRequest): Promise<KitAnswer> {
  if (!native?.kitRequest) return Promise.reject(Object.assign(new Error("This build can't"), { code: "ERR_TLS" }));
  return native.kitRequest(o);
}

export type ShareOptions = {
  name: string; // what other phones see
  code: string;
  listing: string; // what /data/files answers: the books and the map, as a kit lists them
  files: Record<string, string>; // each file's path in the listing, and the file on this phone
  folders: Record<string, string>; // a folder's path in it (the map's fonts and icons), and this phone's
};

export type Sharing = {
  on: boolean;
  port: number;
  addresses: string[]; // this phone's on the Wi-Fi
  sent: number; // bytes
  copying: number; // requests being answered
  stopped: "" | "tries" | "failed"; // why it stopped by itself: too many wrong codes, or the network
  pin?: string; // this phone's own key, which its QR code names, as a kit's names the kit's; none from older builds
};

// This phone shared like a kit at home, for another phone on the Wi-Fi to copy from: it answers only with the code,
// and serves only the listing and the files it names. Resolves with the port it listens on.
export function startSharing(o: ShareOptions): Promise<number> {
  if (!native) return Promise.reject(new Error("Sharing works in the phone app"));
  return native.startSharing(o);
}

export function stopSharing() {
  native?.stopSharing();
}

export function sharing(): Sharing {
  return native?.sharing() ?? { on: false, port: 0, addresses: [], sent: 0, copying: 0, stopped: "" };
}

// On Android, the name the person gave the phone in Settings, else its model; undefined on an iPhone, which gives apps
// no name but "iPhone"
export function phoneName(): string | undefined {
  return native?.phoneName?.();
}

// The code another phone types: 8 digits from the phone's secure random numbers
export function newCode(): string {
  if (!native) throw new Error("Sharing works in the phone app");
  return native.newCode();
}

// The AI built into the phone, where there is one: Apple Intelligence on iPhones from iOS 26. "off" until the person
// turns it on in Settings, "downloading" while its model comes, "old" on an iPhone before iOS 26, and "none" on a phone
// without it, as every Android phone is: those that can run it get Google's Gemma instead, which the app downloads
// (src/kit/ai.ts), "downloadable" until it's got. Gemma.swift and AI.kt run it.
export type AIState = "ready" | "off" | "downloadable" | "downloading" | "none" | "old";

const states = ["ready", "off", "downloading", "old"];

export async function aiState(): Promise<AIState> {
  try {
    const s = await native?.aiState?.();
    return s && states.includes(s) ? (s as AIState) : "none";
  } catch {
    return "none";
  }
}

// Whether the phone can run the AI the app downloads: one with enough memory (Gemma.swift, AI.kt)
export function aiFits(): boolean {
  try {
    return native?.aiFits?.() === true;
  } catch {
    return false;
  }
}

// Lets the downloaded AI's file go, before it's deleted
export function aiRelease() {
  native?.aiRelease?.();
}

// Its answer to a prompt, following the instructions
export function aiAnswer(instructions: string, prompt: string): Promise<string> {
  if (!native?.aiAnswer) return Promise.reject(new Error("This phone has no AI built in"));
  return native.aiAnswer(instructions, prompt);
}

// Its answer as it's written, from the AI built in, or from the downloaded model's file: onText gets all of it so far,
// again as each part comes, and `done` the whole. stop() ends it early, and `done` fails with ERR_AI_STOPPED. Builds
// from before answer all at once. Its errors' codes: ERR_AI_REFUSED (its own safety rules stopped it), ERR_AI_TOO_LONG
// (more than it holds at once), ERR_AI_BUSY, ERR_AI_FAILED.
export function aiStream(
  instructions: string,
  prompt: string,
  onText: (text: string) => void,
  model?: string,
): { done: Promise<string>; stop(): void } {
  const kit = native;
  if (!kit?.aiStream) {
    if (model) return { done: Promise.reject(new Error("This build can't run the AI it downloads")), stop() {} };
    const done = aiAnswer(instructions, prompt).then((text) => {
      onText(text);
      return text;
    });
    return { done, stop() {} };
  }
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const listening = kit.addListener("onAIText", (e) => {
    if (e.id === id) onText(e.text);
  });
  const done = (model ? kit.aiStream(id, instructions, prompt, model) : kit.aiStream(id, instructions, prompt))
    .then((text) => {
      onText(text); // the last part, whichever way the bridge delivers it
      return text;
    })
    .finally(() => listening.remove());
  return { done, stop: () => kit.aiStop?.(id) };
}

// Purchases (Tips.swift, Tips.kt) that went through with the app closed, settled: Google Play refunds one that's neither
// consumed nor acknowledged
export function settleTips() {
  Promise.resolve(native?.settleTips?.()).catch(() => {}); // no store on this phone: nothing to finish
}

// Each tip's price as the App Store or Google Play shows it, in the person's own currency. Products the store doesn't
// have are left out. Its errors' code: ERR_TIP_UNAVAILABLE (the store can't be reached).
export async function tipPrices(ids: string[]): Promise<{ id: string; price: string }[]> {
  if (!native?.tipPrices) throw new Error("Tips work in the phone app");
  return native.tipPrices(ids);
}

// A tip, through the store's own sheet: "done", "pending" (waiting for someone's approval, or a payment that goes
// through later) or "cancelled". A yearly one (yearly.*) renews until it's cancelled in the store, and replaces the
// yearly tip already given, if any. Its errors' codes: ERR_TIP_UNAVAILABLE (no store, or no such product),
// ERR_TIP_FAILED.
export function tip(id: string): Promise<"done" | "pending" | "cancelled"> {
  if (!native?.tip) return Promise.reject(new Error("Tips work in the phone app"));
  return native.tip(id);
}

// What proves a founding backer's purchase: the store's receipt, signed by Apple (a JWS) or Google (the purchase's JSON
// and its signature), when it was bought, and the key that finds the backer's spot among the Supporters
export type Proof = { product: string; date: number; key: string; receipt: string; store: "apple" | "google" };

function proof(r: Record<string, string>): Proof | undefined {
  if (!r.product || !r.key || !r.receipt) return undefined;
  return {
    product: r.product,
    date: Number(r.date),
    key: r.key,
    receipt: r.receipt,
    store: r.store === "google" ? "google" : "apple",
  };
}

// The founding backer's purchase, through the store's own sheet, which the store keeps for the person's account: as
// tip() says, and once it's done, what proves it. Its errors' codes are tip()'s.
export async function back(id: string): Promise<{ state: "done" | "pending" | "cancelled"; proof?: Proof }> {
  if (!native?.back) throw new Error("Tips work in the phone app");
  const r = await native.back(id);
  const state = r.state === "done" || r.state === "pending" ? r.state : "cancelled";
  return { state, proof: proof(r) };
}

// The founding backer's purchase the person's store account owns, if any, of these products. To restore, the App
// Store is asked first, which can ask the person to sign in.
export async function backed(ids: string[], restore = false): Promise<Proof | undefined> {
  if (!native?.backed) return undefined;
  return proof(await native.backed(ids, restore));
}

// The yearly tip the person's store account gives, if any, of these products, and whether it renews: it doesn't once
// it's cancelled, until its year is up
export async function yearly(ids: string[]): Promise<{ id: string; renews: boolean } | undefined> {
  if (!native?.yearly) return undefined;
  const r = await native.yearly(ids);
  return r.product ? { id: r.product, renews: r.renews !== "no" } : undefined;
}

// Directions and address search on the phone, by roads.c (Roads.swift, Roads.kt): roads.bin is built once from the
// region's road data, then answers questions. A new roads.bin, or none, is noticed at the next question.

export type LonLat = [number, number]; // as the map has them
export type RouteMode = "car" | "bike" | "foot";

// One instruction of a route, which roads.ts puts into words
export type RouteStep = {
  type: "depart" | "turn" | "continue" | "fork" | "ramp" | "exit" | "merge" | "roundabout" | "arrive";
  mod: "" | "straight" | "slight right" | "right" | "sharp right" | "uturn" | "sharp left" | "left" | "slight left";
  name: string; // the road it goes onto
  ref: string; // its number, like I 99
  dest: string; // where a ramp or an exit goes, as its signs say
  destRef: string;
  exit: string | number; // a roundabout's: which exit; otherwise a motorway exit's number
  cls: string; // the road's kind, as OpenStreetMap's highway tag has it
  dist: number; // metres, to the next instruction
  time: number; // seconds
  at: number; // where it is, in points
  bearing?: number; // where the first sets off to, in degrees from north
};

export type Route = {
  mode: RouteMode;
  dist: number; // metres
  time: number; // seconds
  from: LonLat; // on the road nearest each end
  to: LonLat;
  points: LonLat[];
  steps: RouteStep[];
};

// No road near the start (from) or the end (to), or no way between them (none)
export type NoRoute = { error: "from" | "to" | "none" };

// A place, point of interest, street or address
export type Found = {
  kind: "place" | "poi" | "street" | "address";
  name: string;
  cat: string; // a point of interest's tag, like amenity=pharmacy
  place: string; // a place's kind: city, town, village and the rest
  house: string;
  street: string;
  city: string;
  postcode: string;
  lat: number;
  lon: number;
  dist: number | null; // metres from where it was searched from
};

// roads.bin, built into dir from the road data in pbfs (OpenStreetMap's .osm.pbf: a place's, or several side by side),
// on a thread of its own: minutes for a big region. Its errors' codes: ERR_DAMAGED, ERR_UNREADABLE (a kind of data this
// version can't read), ERR_MEMORY, ERR_ROOM, ERR_STOPPED, ERR_BUSY (another is being built).
export function roadsBuild(pbfs: string[], dir: string): Promise<void> {
  if (!native?.roadsBuild) return Promise.reject(new Error("Directions work in the phone app"));
  return native.roadsBuild(pbfs.join("\n"), dir); // roads.c takes a path on each line
}

// How far the build is, 0 to 1, or undefined with none going
export function roadsBuilding(): number | undefined {
  const done = native?.roadsBuilding?.() ?? -1;
  return done < 0 ? undefined : done;
}

export function stopRoads() {
  native?.stopRoads?.();
}

// Lets go of roads.bin, so that deleting it frees its room at once
export function closeRoads(): Promise<void> {
  return native?.closeRoads?.() ?? Promise.resolve();
}

// The questions' errors' codes: ERR_NO_ROADS (no roads.bin there, or one this version doesn't read), ERR_MEMORY.
async function ask<T>(question: Promise<string> | undefined): Promise<T> {
  if (!question) throw new Error("Directions work in the phone app");
  return JSON.parse(await question) as T;
}

// The fastest way by car, by bike or on foot, with each turn. heading: which way the person is going, in degrees from
// north, so that a route found again on the way starts the way they face.
export function roadsRoute(file: string, from: LonLat, to: LonLat, mode: RouteMode, heading?: number) {
  const points = [from[1], from[0], to[1], to[0]];
  return ask<Route | NoRoute>(native?.roadsRoute?.(file, points, mode, heading ?? NaN));
}

// What matches the words, best first, and nearest first among equals when near says where from
export function roadsSearch(file: string, words: string, near?: LonLat, limit = 20) {
  return ask<Found[]>(native?.roadsSearch?.(file, words, near?.[1] ?? NaN, near?.[0] ?? NaN, limit));
}

// The nearest of a kind: the kit page's Nearest offers hospital, urgent_care (clinics and doctors too), pharmacy,
// police, fire_station, shelter, gas, grocery, hardware and drinking_water; vet and community_centre are the engine's too
export function roadsNearest(file: string, kind: string, near: LonLat, limit = 10) {
  return ask<Found[]>(native?.roadsNearest?.(file, kind, near[1], near[0], limit));
}

// Says the words in the phone's own voice, which needs no internet, with other apps' sound lowered while it does (and
// on iOS heard with the ring switch on silent): directions' turns, an answer read aloud. Words said before are cut
// short. true once they're said; false when they're cut short, or the phone has no voice for them.
export function speak(text: string, language = english()): Promise<boolean> {
  return native?.speak?.(text, language).catch(() => false) ?? Promise.resolve(false);
}

export function stopSpeaking() {
  void native?.stopSpeaking?.();
}

export const isSpeaking = (): boolean => native?.isSpeaking?.() ?? false;

// A fix from the phone's GPS: accuracy in metres, heading in degrees from north and speed in metres a second, each -1
// when the phone can't tell
export type PhoneFix = { lon: number; lat: number; accuracy: number; heading: number; speed: number };

export type Following = {
  note(title: string, text: string): void; // Android's notification: the next turn
  stop(): void;
};

// The phone's GPS while the person follows directions, which keeps coming with the screen off or another app open,
// until stop: iOS shows its blue pill meanwhile, and Android a notification with title and text, which note changes,
// and End, which calls ended. Undefined in builds before it, and on the web.
export function followGPS(
  mode: RouteMode,
  title: string,
  text: string,
  got: (fix: PhoneFix) => void,
  ended: () => void,
): Following | undefined {
  const kit = native;
  if (!kit?.follow) return undefined;
  const fixes = kit.addListener("onFix", got);
  const end = kit.addListener("onFollowEnd", ended);
  kit.follow(mode, title, text).catch(() => {});
  let on = true;
  return {
    note(t, x) {
      if (on) kit.followNote?.(t, x);
    },
    stop() {
      if (!on) return;
      on = false;
      fixes.remove();
      end.remove();
      Promise.resolve(kit.stopFollowing?.()).catch(() => {});
    },
  };
}

// English as the phone's country speaks it, since the app's words are English
function english(): string {
  const locale = Intl.DateTimeFormat().resolvedOptions().locale;
  return /^en-[A-Z]{2}\b/.exec(locale)?.[0] ?? "en-US";
}

// Talk to type, on the phone alone, which sends nothing anywhere: Apple's dictation model on iPhones from iOS 26
// (SpeechAnalyzer), Android's on-device recognizer from Android 12. "download" while the phone's language waits to be
// asked for (dictationDownload), which Apple or Google then downloads once, for every app; "none" with no talking to type
// in the phone's language, or before those versions. Never a recognizer on someone else's computer.
export type DictationState = "ready" | "download" | "downloading" | "none";

export async function dictationState(): Promise<DictationState> {
  try {
    const s = await native?.dictationState?.();
    return s === "ready" || s === "download" || s === "downloading" ? s : "none";
  } catch {
    return "none";
  }
}

// On paper, on the phone's own print screen: a page of HTML (src/kit/print.ts writes them). A book's page prints from
// its view (BookViewHandle.print).
export const canPrint = () => !!native?.print;

export function printHTML(html: string, name: string): Promise<void> {
  if (!native?.print) return Promise.reject(new Error("This phone can't print"));
  return native.print(html, name);
}

// Plain text on the phone's clipboard, as an answer's Copy puts it there
export const canCopy = () => !!native?.copy;

export function copyText(text: string) {
  void native?.copy?.(text);
}

// Asks for the phone's language: resolves once it's on the phone on an iPhone, and at once on Android, which downloads
// it by itself (dictationState says when it's there)
export function dictationDownload(): Promise<void> {
  if (!native?.dictationDownload) return Promise.reject(new Error("This phone can't"));
  return native.dictationDownload();
}

// Whether the app may use the microphone: the first time, the phone asks the person
export async function micAccess(): Promise<boolean> {
  return native?.micAccess ? native.micAccess() : false;
}

// Whether iOS lets the app use it, without asking (see KitFilesModule.swift): "ask" when it hasn't asked yet, and "off"
// when the person said no. src/kit/permissions.ts asks Android itself, and says why before either asks.
export function permission(need: "location" | "microphone" | "camera"): "granted" | "ask" | "off" {
  return native?.permission ? native.permission(need) : "granted";
}

// Listens until stop() or cancel(). onWords gets all the words so far, those it's sure of and its guess at the rest,
// again as each part comes; stop() resolves with all of them once the last are written, and cancel() drops them. onEnd
// hears if it stops by itself, with the words so far and why. `started` resolves once it listens. The errors' codes:
// ERR_DICTATION_NONE, ERR_DICTATION_DENIED (no microphone), ERR_DICTATION_FAILED.
export function dictate(
  onWords: (words: string) => void,
  onEnd: (words: string, code: string) => void,
): { started: Promise<void>; stop(): Promise<string>; cancel(): void } {
  const kit = native;
  if (!kit?.dictationStart) {
    const none = Object.assign(new Error("No talking to type on this phone"), { code: "ERR_DICTATION_NONE" });
    return { started: Promise.reject(none), stop: async () => "", cancel() {} };
  }
  let on = true;
  const listening = kit.addListener("onDictation", (e) => {
    if (!on) return;
    if (e.error) {
      end();
      onEnd(e.words, e.error);
    } else onWords(e.words);
  });
  const end = () => {
    on = false;
    listening.remove();
  };
  const started = kit.dictationStart().catch((e: unknown) => {
    end();
    throw e;
  });
  return {
    started,
    async stop() {
      await started.catch(() => {}); // it stops only once it has started
      if (!on) return "";
      try {
        return (await kit.dictationStop?.()) ?? "";
      } finally {
        end();
      }
    },
    cancel() {
      if (!on) return;
      end();
      started.then(
        () => kit.dictationCancel?.(),
        () => {},
      );
    },
  };
}
