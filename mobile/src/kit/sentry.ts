// Crash reports, errors and feedback go to Sentry (sentry.io, in the US), the one thing the app sends of its own. None
// of it says who or where someone is: no ID, no IP address, no web addresses, nothing from the books, questions or map
// but an answer someone reports. Crash reports can be turned off in Settings, and feedback and reports go only when
// someone sends them. A founding backer's card is the one thing that names someone, as its screen says: the name they'd
// like shown, and the store's receipt, which from Apple names their country (backers.ts). While all is well, nothing
// goes at all: no sessions, no usage, no performance. The IDs Sentry's own phone code adds to a native crash report,
// out of this file's reach, Sentry's project settings remove as they arrive (AGENTS.md, The phone app).
import * as Sentry from "@sentry/react-native";
import { AppState } from "react-native";

import { store } from "./store";

// Empty in the test builds, which send nothing (mobile.yml)
const DSN =
  process.env.EXPO_PUBLIC_SENTRY_DSN ??
  "https://2794031dbaccf881b3b828787dac92f4@o984320.ingest.us.sentry.io/4512515959947264";

// The same for every phone, so Sentry's phone code doesn't make up an ID of its own, as Android's does
const NOBODY = { id: "0" };

const reporting = () => store.get().crashReports !== false;

// A web address down to its host: its path and query can name a book, a place or a kit's code
const host = (text: string) => text.replace(/\b(https?:\/\/[^/\s?#'"]+)[^\s'"<>)]*/g, "$1");

export function plain(crumb: Sentry.Breadcrumb): Sentry.Breadcrumb {
  if (typeof crumb.data?.url === "string") crumb.data = { ...crumb.data, url: host(crumb.data.url) };
  if (crumb.message) crumb.message = host(crumb.message);
  return crumb;
}

export function scrub(event: Sentry.Event): Sentry.Event {
  event.user = NOBODY;
  const { device, app, os, feedback } = event.contexts ?? {};
  delete device?.id; // Android's install ID
  delete app?.device_app_hash; // iOS's: the phone's vendor ID, hashed
  if (event.message) event.message = host(event.message);
  for (const e of event.exception?.values ?? []) if (e.value) e.value = host(e.value);
  // Feedback carries the words, the app's version and the phone's model and system, as its screen says: not what the
  // person was doing
  if (event.type === "feedback") {
    event.contexts = {
      feedback,
      os: { name: os?.name, version: os?.version },
      device: { model: device?.model },
      app: { app_version: app?.app_version, app_build: app?.app_build },
    };
    delete event.breadcrumbs;
    delete event.extra;
  }
  return event;
}

// Once, when the app opens. Turning crash reports off or on takes effect at once for the app's own errors, and for
// crashes in the phone's code from its next start.
export function startSentry() {
  if (!DSN || __DEV__) return;
  const on = reporting();
  Sentry.init({
    dsn: DSN,
    sendDefaultPii: false,
    sendClientReports: false,
    enableAutoSessionTracking: false,
    enableNativeCrashHandling: on,
    enableAppHangTracking: on,
    enableWatchdogTerminationTracking: on,
    enableNetworkBreadcrumbs: false, // the iPhone's own, with whole web addresses
    integrations: [Sentry.breadcrumbsIntegration({ console: false })],
    beforeBreadcrumb: plain,
    beforeSend: (event) => (reporting() ? event : null), // errors and crashes; feedback doesn't pass here
    onReady: () => Sentry.setUser(NOBODY), // into the phone's code's own record too, now it's started
  });
  Sentry.getGlobalScope().addEventProcessor(scrub);
}

// An error the app caught and carried on from, which still shouldn't happen
export function report(e: unknown) {
  console.error(e); // in the phone's log too
  Sentry.captureException(e);
}

// The app's JavaScript held up so long that a tap on the screen goes unanswered. Sentry's own hang watch only watches
// the phone's main thread, and misses this one. A timer that should tick every half second says how long the thread
// was held, and a hold of 2 s or more while the app is on screen goes to Sentry, once a minute at most.
const TICK = 500; // ms
export const STALL = 2000;
const QUIET = 60_000;

export function stallWatch(report: (ms: number) => void, now = Date.now) {
  let last = now();
  let on = true;
  let told = -Infinity;
  return {
    tick() {
      const at = now();
      const held = at - last;
      last = at;
      if (on && held >= STALL && at - told >= QUIET) {
        told = at;
        report(held);
      }
    },
    // The app away and back: the time away doesn't count
    shown(shown: boolean) {
      on = shown;
      last = now();
    },
  };
}

// Where the app is, as its routes name it ("(tabs)/map/places", "download/[id]"): the one clue to what held it
let screen = "";

export function onScreen(where: string) {
  screen = where;
}

// One issue in Sentry for every hold, each with how long it was and the screen it was on
export function watchStalls() {
  const w = stallWatch((ms) =>
    Sentry.captureMessage("The app stopped answering", {
      level: "warning",
      tags: { kind: "stall", screen },
      extra: { ms },
    }),
  );
  w.shown(AppState.currentState === "active");
  AppState.addEventListener("change", (now) => w.shown(now === "active"));
  setInterval(w.tick, TICK);
}

export type Attachment = { filename: string; data: string | Uint8Array; contentType?: string };

// What someone wrote or said in Send feedback (its box takes 4,000 characters), or sent from another form, with a name
// to show, tags to find it by and files, if it has them. It goes even with crash reports off, since the person chose to
// send it, and the phone keeps it until it's online.
export function sendFeedback(
  message: string,
  o: { name?: string; tags?: Record<string, string>; attachments?: Attachment[] } = {},
) {
  Sentry.captureFeedback(
    { message: message.slice(0, 4000), source: "app", name: o.name, tags: o.tags },
    { attachments: o.attachments },
  );
}

// The testing menu's: whether anything goes to Sentry from this build, an error to see arrive, and a crash in the
// phone's own code
export const sentryOn = () => Boolean(Sentry.getClient());
export const testError = () => Sentry.captureException(new Error("A test error, from the testing menu"));
export const testCrash = () => Sentry.nativeCrash();
