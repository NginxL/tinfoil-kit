import { expect, test } from "@jest/globals";

import { plain, scrub } from "./sentry";

const phone = {
  device: { id: "0b6c8f1e-install-id", model: "Pixel 8", memory_size: 8e9 },
  app: { device_app_hash: "5f2b9c", app_version: "0.1.0", app_build: "42", app_name: "Tinfoil Kit" },
  os: { name: "Android", version: "16", kernel_version: "6.1" },
};

test("an error says what went wrong, with no ID and no web address past its host", () => {
  const event = scrub({
    user: { id: "0b6c8f1e-install-id" },
    contexts: structuredClone(phone),
    message: "Couldn't get https://download.kiwix.org/zim/wikipedia_en_medicine_mini_2026-10.zim",
    exception: { values: [{ type: "Error", value: "GET http://192.168.1.20:8000/?code=48217736 failed" }] },
    breadcrumbs: [{ category: "fetch", data: { method: "GET", status_code: 200 } }],
  });
  expect(event.user).toEqual({ id: "0" });
  expect(event.contexts?.device).toEqual({ model: "Pixel 8", memory_size: 8e9 });
  expect(event.contexts?.app).toEqual({ app_version: "0.1.0", app_build: "42", app_name: "Tinfoil Kit" });
  expect(event.message).toBe("Couldn't get https://download.kiwix.org");
  expect(event.exception?.values?.[0].value).toBe("GET http://192.168.1.20:8000 failed");
  expect(event.breadcrumbs).toHaveLength(1); // what led to it
});

test("feedback carries the words, the app's version and the phone's model and system, and nothing else", () => {
  const event = scrub({
    type: "feedback",
    contexts: { ...structuredClone(phone), feedback: { message: "The map is great", source: "app" } },
    breadcrumbs: [{ category: "navigation", message: "/book/wikipedia_en_medicine" }],
    extra: { something: 1 },
  });
  expect(event.contexts).toEqual({
    feedback: { message: "The map is great", source: "app" },
    os: { name: "Android", version: "16" },
    device: { model: "Pixel 8" },
    app: { app_version: "0.1.0", app_build: "42" },
  });
  expect(event.user).toEqual({ id: "0" });
  expect(event.breadcrumbs).toBeUndefined();
  expect(event.extra).toBeUndefined();
});

test("a breadcrumb keeps a web address's host only", () => {
  expect(
    plain({ category: "xhr", data: { method: "GET", url: "https://build.protomaps.com/20261120.pmtiles" } }),
  ).toEqual({ category: "xhr", data: { method: "GET", url: "https://build.protomaps.com" } });
  expect(plain({ message: "Opened http://192.168.1.20:8000/?code=48217736" }).message).toBe(
    "Opened http://192.168.1.20:8000",
  );
});
