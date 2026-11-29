// Starting over: Wipe all data in Settings, which leaves the app as a fresh install has it, and the testing menu's
// smaller ways
import { Directory, Paths } from "expo-file-system";

import { closeRoads, forgetPages } from "../../modules/kit-files";
import { MODEL } from "./catalog";
import { chats } from "./chats";
import { libraryPath, removeBook } from "./downloads";
import { mapsPath } from "./maps";
import { roadsPath } from "./roads";
import { store } from "./store";

// Everything in a folder, gone; the folder stays
function empty(path: string) {
  const dir = new Directory(path.startsWith("file:") ? path : `file://${path}`);
  if (!dir.exists) return;
  for (const entry of dir.list())
    try {
      entry.delete();
    } catch {} // in use: the rest still go
}

// Every book, and not the AI the phone downloaded, unless `ai`
export function removeBooks(ai = false) {
  for (const id of Object.keys(store.get().items)) if (ai || id !== MODEL.id) removeBook(id);
}

// The map, and directions for its place
export function removeMap() {
  store.forgetMap();
  empty(mapsPath());
  store.forgetRoads();
  void closeRoads()
    .catch(() => {})
    .then(() => empty(roadsPath()));
}

export function clearCaches() {
  empty(Paths.cache.uri);
}

// Every book, the map, every chat, every setting and what books' pages kept. The key this phone shares with stays, so phones that
// copied from it before still know it.
export function wipeAll() {
  removeBooks(true);
  empty(libraryPath());
  removeMap();
  chats.clear();
  clearCaches();
  void forgetPages().catch(() => {});
  store.startOver(false);
}
