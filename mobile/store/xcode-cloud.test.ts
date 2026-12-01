import { generateKeyPairSync } from "node:crypto";

import { expect, test } from "@jest/globals";

import {
  counts,
  excerpt,
  forCommit,
  headline,
  hide,
  key,
  mainBranch,
  onlyReview,
  starts,
  toStart,
} from "./xcode-cloud";

test("the logs lose anything that looks like a token", () => {
  const log = [
    "sentry-cli upload --auth-token sntrys_eyJpYXQiOjE3MDAwMDAwMDB9_abcDEF123+/=",
    "Authorization: Bearer eyJhbGciOiJFUzI1NiJ9.eyJpc3MiOiJ4eXoifQ.c2lnbmF0dXJlX2hlcmU",
    "-----BEGIN PRIVATE KEY-----\nMIGTAgEAMBMGByqGSM49\n-----END PRIVATE KEY-----",
    "GET https://x.s3.amazonaws.com/logs.zip?X-Amz-Signature=abc123&X-Amz-Expires=600&name=logs",
    'SENTRY_AUTH_TOKEN="hunter2" and API_KEY=abc',
    "push with ghp_abcdefghijklmnopqrstuvwxyz0123",
  ].join("\n");
  const shown = hide(log);
  for (const secret of ["sntrys_", "eyJhbGci", "MIGTAgEA", "abc123", "hunter2", "API_KEY=abc", "ghp_"])
    expect(shown).not.toContain(secret);
  expect(shown).toContain("X-Amz-Signature=[hidden]&X-Amz-Expires=[hidden]&name=logs");
  expect(shown).toContain("SENTRY_AUTH_TOKEN=[hidden]");
  expect(hide("Compiling Dictation.swift")).toBe("Compiling Dictation.swift");
});

test("a log's excerpt keeps what failed, with the lines around it", () => {
  const log = [
    ...Array.from({ length: 50 }, (_, i) => `step ${i}`),
    "CompileSwift normal arm64 Dictation.swift",
    "Dictation.swift:12:8: error: cannot find 'SpeechAnalyzer' in scope",
    "        let analyzer = SpeechAnalyzer(modules: [transcriber])",
    ...Array.from({ length: 50 }, (_, i) => `more ${i}`),
    "** ARCHIVE FAILED **",
    "Treating warnings as errors: no, -Werror isn't set, and 0 errors were found",
  ].join("\n");
  expect(excerpt(log)).toEqual([
    "step 49",
    "CompileSwift normal arm64 Dictation.swift",
    "Dictation.swift:12:8: error: cannot find 'SpeechAnalyzer' in scope",
    "        let analyzer = SpeechAnalyzer(modules: [transcriber])",
    "more 0",
    "…",
    "more 48",
    "more 49",
    "** ARCHIVE FAILED **",
    "Treating warnings as errors: no, -Werror isn't set, and 0 errors were found",
  ]);
  expect(excerpt("all well\nnothing failed here")).toEqual([]);
  for (const noise of [
    "Treating warnings as errors: no, -Werror isn't set, and 0 errors were found",
    "Roads.swift:41:10: warning: instance method 'lock' is unavailable; this is an error in the Swift 6 language mode",
    "17 |     NSError *error,",
  ])
    expect(excerpt(noise)).toEqual([]);
  expect(excerpt("Script-99BF.sh: line 2: node: command not found\n/bin/sh: : No such file or directory")).toHaveLength(
    2,
  );
  expect(excerpt(Array(500).fill("error: again").join("\n"))).toEqual(["error: again"]);
  expect(excerpt(Array.from({ length: 500 }, (_, i) => `error: ${i}`).join("\n"), 10)).toHaveLength(11);
});

test("a commit's build is the newest Xcode Cloud made of it", () => {
  const run = (number: number, commitSha: string) => ({ attributes: { number, sourceCommit: { commitSha } } });
  const runs = [run(5, "aaa"), run(7, "bbb"), run(6, "bbb")];
  expect(forCommit(runs, "bbb")?.attributes.number).toBe(7);
  expect(forCommit(runs, "ccc")).toBeUndefined();
});

test("a build started by hand is main's, with the workflow that builds it each night", () => {
  const flow = (id: string, attributes: object) => ({ id, attributes: { name: id, ...attributes } });
  const nightly = flow("nightly", { scheduledStartCondition: {} });
  expect(toStart([flow("tests", {}), nightly]).id).toBe("nightly");
  expect(toStart([flow("only", {})]).id).toBe("only");
  expect(() => toStart([flow("a", {}), flow("b", {})])).toThrow("No Xcode Cloud workflow to start among a, b");
  expect(() => toStart([{ ...nightly, attributes: { ...nightly.attributes, isEnabled: false } }])).toThrow();
  const ref = (id: string, canonicalName: string, isDeleted = false) => ({
    id,
    attributes: { canonicalName, isDeleted },
  });
  const refs = [ref("old", "refs/heads/main", true), ref("tag", "refs/tags/main"), ref("main", "refs/heads/main")];
  expect(mainBranch(refs).id).toBe("main");
  expect(() => mainBranch(refs.slice(0, 2))).toThrow("no main branch");
});

test("a build in TestFlight that waits only on Apple's review is read, not waited for", () => {
  const action = (name: string, executionProgress: string) => ({ name, executionProgress });
  const archive = action("Archive - iOS", "COMPLETE");
  const internal = action("TestFlight Internal Testing - iOS", "COMPLETE");
  const external = action("TestFlight External Testing - iOS", "RUNNING");
  expect(onlyReview([archive, internal, external])).toBe(true);
  expect(onlyReview([archive, internal])).toBe(true);
  expect(onlyReview([action("Archive - iOS", "RUNNING"), external])).toBe(false);
  expect(onlyReview([archive, action("TestFlight Internal Testing - iOS", "RUNNING"), external])).toBe(false);
  expect(onlyReview([])).toBe(false);
});

test("a build and its workflow, in words", () => {
  expect(
    starts({
      branchStartCondition: {
        source: { isAllMatch: false, patterns: [{ pattern: "main", isPrefix: false }] },
        filesAndFoldersRule: { mode: "START_IF_ANY_FILE_MATCHES", matchers: [{ directory: "mobile" }] },
        autoCancel: true,
      },
    }),
  ).toBe("a change to main in mobile, a newer one cancelling it");
  expect(
    starts({
      scheduledStartCondition: {
        source: { patterns: [{ pattern: "main" }] },
        schedule: {
          frequency: "WEEKLY",
          days: ["MONDAY", "THURSDAY"],
          hour: 2,
          minute: 5,
          timezone: "America/New_York",
        },
      },
      manualBranchStartCondition: { source: { isAllMatch: true } },
    }),
  ).toBe("a schedule, weekly on Mon, Thu at 02:05 America/New_York, of main; by hand");
  expect(starts({})).toBe("only by hand");
  expect(counts({ errors: 1, warnings: 40, testFailures: 0 })).toBe("1 error, 40 warnings");
  expect(counts(null)).toBe("no issues");
  const run = {
    attributes: {
      number: 6,
      completionStatus: "FAILED",
      sourceCommit: { commitSha: "1a2b3c4d5e6f", message: "Phone app: talk to type\n\nMore words" },
      startReason: "MANUAL",
      startedDate: "2026-11-30T03:01:00.000Z",
      finishedDate: "2026-11-30T03:15:00.000Z",
    },
  };
  expect(headline(run)).toBe(
    'Xcode Cloud build 6: FAILED · commit 1a2b3c4 "Phone app: talk to type" · started by hand 2026-11-30 03:01 UTC, 14 min',
  );
});

test("the team key reads however it was pasted", () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const middle = pem.split("\n").slice(1, -2).join("");
  for (const pasted of [
    pem,
    pem.replace(/\n/g, " "),
    pem.replace(/\n/g, "\\n"),
    pem.replace(/\n/g, "\r\n"),
    `"${pem.trim()}"`,
    middle,
    Buffer.from(pem).toString("base64"),
  ])
    expect(key(pasted).asymmetricKeyType).toBe("ec");
  expect(() => key("KEY123ABC")).toThrow(/1 lines, without a BEGIN line, 9 characters between/);
  try {
    key(`-----BEGIN PRIVATE KEY-----\n${middle.slice(0, 50)}\n-----END PRIVATE KEY-----`);
  } catch (e) {
    expect((e as Error).message).not.toContain(middle.slice(0, 50));
  }
});
