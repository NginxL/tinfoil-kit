// Xcode Cloud's results for the xcode cloud workflow (.github/workflows/xcode-cloud.yml), so a failed build can be read
// in CI's log rather than downloaded from App Store Connect by hand: the Xcode Cloud workflows' settings, which of a
// build's actions failed, their errors and warnings, and the lines of their logs that say why. The logs, as text, go in
// OUT for the run's artifact.
// usage: node mobile/store/xcode-cloud.ts OUT [--build N | --commit SHA | --start true]
// --build reports Xcode Cloud's build N, --commit the one Xcode Cloud starts for that commit if it starts one within a
// few minutes, --start true a build of main it starts now, as Start Build does in App Store Connect, and none of them
// the newest; a build that's still going is waited for, short of Apple's review for TestFlight's external testers. It
// exits 1 if the build failed, or is still going after two hours.
// The key comes from APPLE_STORE_CONNECT_KEY_ID, APPLE_STORE_CONNECT_ISSUER_ID and APPLE_STORE_CONNECT_PRIVATE_KEY (the
// .p8's text). Nothing here prints it, the tokens signed with it or the logs' download links, which anyone could use,
// and the logs lose anything that looks like a token before they're shown or kept.
import { execFileSync } from "node:child_process";
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { parseArgs } from "node:util";

const API = "https://api.appstoreconnect.apple.com";
const APP = "com.tinfoilkit.app";
const MINUTE = 60_000;
const START = 15; // minutes Xcode Cloud has to start a commit's build
const FINISH = 120; // and to finish one
const SHORT = 8000; // bytes of a log that's shown whole

// What gets hidden in the logs: Sentry's auth tokens (Xcode Cloud has one), web tokens, private keys, the secret part of
// signed links, and the value of anything set as a token, secret, password or key
const HIDE: [RegExp, string][] = [
  [/sntry[su]_[\w+/=.-]+/g, "[hidden]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "[hidden]"],
  [/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, "[hidden]"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[hidden]"],
  [/([?&](?:X-Amz-[\w-]+|Signature|Expires|Key-Pair-Id|Policy|sig|token)=)[^&\s"']+/gi, "$1[hidden]"],
  [/\b(\w*(?:TOKEN|SECRET|PASSWORD|PRIVATE_KEY|API_KEY)\w*\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi, "$1[hidden]"],
];

export function hide(text: string): string {
  return HIDE.reduce((t, [re, to]) => t.replace(re, to), text);
}

// A line that says something failed, in xcodebuild's, the compilers', npm's or a shell's words; not one that only
// mentions errors, as Swift's warnings and Objective-C's (NSError *error) do, nor CocoaPods' notices ([!])
const FAILING =
  /\berror:|\bfatal error\b|\*\* [A-Z ]+ FAILED \*\*|The following build commands failed|command not found|No such file or directory|npm ERR!|npm error|non-?zero exit|exit(?:ed with)? (?:code|status) [1-9]/i;

// The lines of a log that say what failed, each with a couple of lines either side, at most MAX of them
export function excerpt(text: string, max = 200, around = 2): string[] {
  const lines = text.trimEnd().split(/\r?\n/);
  const keep = new Set<number>();
  lines.forEach((line, i) => {
    if (FAILING.test(line))
      for (let j = Math.max(0, i - around); j <= Math.min(lines.length - 1, i + around); j++) keep.add(j);
  });
  const out: string[] = [];
  let last = -2;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (out.length >= max) {
      out.push("… and more, in the full log");
      break;
    }
    if (i > last + 1 && out.length) out.push("…");
    if (lines[i] !== lines[last] || i !== last + 1) out.push(clip(lines[i]));
    last = i;
  }
  return out;
}

const size = (bytes: number) => (bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
const clip = (line: string) => (line.length > 400 ? line.slice(0, 400) + " …" : line);

// The build of a commit, the newest if Xcode Cloud built it more than once
export function forCommit(runs: any[], sha: string) {
  return newestFirst(runs).find((r) => r.attributes.sourceCommit?.commitSha === sha);
}

export const newestFirst = (runs: any[]) => [...runs].sort((a, b) => b.attributes.number - a.attributes.number);

// When an Xcode Cloud workflow starts a build, in words
export function starts(w: any): string {
  const branches = (source: any) =>
    source?.isAllMatch
      ? "any branch"
      : (source?.patterns ?? []).map((p: any) => p.pattern + (p.isPrefix ? "*" : "")).join(", ");
  const said: string[] = [];
  const b = w.branchStartCondition;
  if (b) {
    let s = `a change to ${branches(b.source)}`;
    const matchers = b.filesAndFoldersRule?.matchers ?? [];
    if (matchers.length) {
      const where = matchers
        .map((m: any) => [m.directory, m.fileName, m.fileExtension && `*.${m.fileExtension}`].filter(Boolean).join("/"))
        .join(", ");
      s +=
        b.filesAndFoldersRule.mode === "DO_NOT_START_IF_ALL_FILES_MATCH"
          ? ` unless it's all in ${where}`
          : ` in ${where}`;
    }
    said.push(s + (b.autoCancel ? ", a newer one cancelling it" : ""));
  }
  const on = w.scheduledStartCondition;
  if (on) {
    const t = on.schedule ?? {};
    const days = t.days?.length
      ? ` on ${t.days.map((d: string) => d[0] + d.slice(1, 3).toLowerCase()).join(", ")}`
      : "";
    const two = (n: number) => String(n ?? 0).padStart(2, "0");
    const at = t.hour === undefined ? "" : ` at ${two(t.hour)}:${two(t.minute)}${t.timezone ? ` ${t.timezone}` : ""}`;
    said.push(
      `a schedule, ${(t.frequency ?? "").toLowerCase()}${days}${at}, of ${branches(on.source) || "its branch"}`,
    );
  }
  if (w.pullRequestStartCondition) said.push("a pull request");
  if (w.tagStartCondition) said.push("a tag");
  if (w.manualBranchStartCondition || w.manualTagStartCondition || w.manualPullRequestStartCondition)
    said.push("by hand");
  return said.join("; ") || "only by hand";
}

const minutes = (from?: string, to?: string) =>
  from ? `${Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / MINUTE)} min` : "not started";
const when = (at?: string) => (at ? at.replace("T", " ").slice(0, 16) + " UTC" : "not yet");
const status = (a: any) => a.completionStatus ?? a.executionProgress;

export function counts(c: any): string {
  c ??= {};
  const said = [
    [c.errors, "error"],
    [c.testFailures, "test failure"],
    [c.warnings, "warning"],
    [c.analyzerWarnings, "analyzer warning"],
  ]
    .filter(([n]) => n)
    .map(([n, what]) => `${n} ${what}${n === 1 ? "" : "s"}`);
  return said.join(", ") || "no issues";
}

const REASONS: Record<string, string> = {
  GIT_REF_CHANGE: "by a push",
  MANUAL: "by hand",
  MANUAL_REBUILD: "again by hand",
  PULL_REQUEST_OPEN: "by a pull request",
  PULL_REQUEST_UPDATE: "by a pull request",
  SCHEDULE: "by its schedule",
};

export function headline(run: any): string {
  const a = run.attributes;
  const commit = a.sourceCommit ?? {};
  const message = (commit.message ?? "").split("\n")[0];
  return (
    `Xcode Cloud build ${a.number}: ${status(a)} · commit ${(commit.commitSha ?? "").slice(0, 7)} "${message}" · ` +
    `started ${[REASONS[a.startReason] ?? a.startReason, when(a.startedDate)].filter(Boolean).join(" ")}, ` +
    `${minutes(a.startedDate, a.finishedDate)}`
  );
}

class Refused extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// App Store Connect's token: a JWT signed with the team key, good for 15 minutes, made afresh every 10
function tokens(keyId: string, issuer: string, key: KeyObject) {
  let token = "";
  let at = 0;
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return () => {
    if (Date.now() - at > 10 * MINUTE) {
      const iat = Math.floor(Date.now() / 1000);
      const body = `${part({ alg: "ES256", kid: keyId, typ: "JWT" })}.${part({ iss: issuer, iat, exp: iat + 900, aud: "appstoreconnect-v1" })}`;
      token = `${body}.${sign("sha256", Buffer.from(body), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
      at = Date.now();
    }
    return token;
  };
}

// A GET, tried again while the server is busy or failing; with a body, a POST, tried once, as it starts a build
type Api = (path: string, body?: object) => Promise<any>;

function client(token: () => string): Api {
  return async (path, body) => {
    const url = new URL(path, API);
    if (url.origin !== API) throw new Error(`${url.origin} isn't App Store Connect's: the token goes nowhere else`);
    const most = body ? 1 : 5;
    for (let tries = 1; ; tries++) {
      let res: Response;
      try {
        res = await fetch(url, {
          method: body ? "POST" : "GET",
          headers: { authorization: `Bearer ${token()}`, ...(body && { "content-type": "application/json" }) },
          body: body && JSON.stringify(body),
        });
      } catch (e) {
        if (tries >= most) throw e;
        await wait(MINUTE);
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && tries < most) {
        await wait(MINUTE);
        continue;
      }
      const text = await res.text();
      if (res.ok) return JSON.parse(text);
      let why = text.slice(0, 300);
      try {
        why = JSON.parse(text)
          .errors.map((e: any) => e.detail ?? e.title)
          .join(" ");
      } catch {}
      throw new Refused(res.status, `${body ? "POST" : "GET"} ${url.pathname}${url.search} → ${res.status}: ${why}`);
    }
  };
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

// Every page of a list
async function all(get: Api, path: string) {
  const data: any[] = [];
  const included: any[] = [];
  for (let next: string | undefined = path; next;) {
    const page = await get(next);
    data.push(...page.data);
    included.push(...(page.included ?? []));
    next = page.links?.next;
  }
  return { data, included };
}

// The first of these the API takes: the ones before ask for more than it may offer
async function first(get: Api, ...paths: string[]) {
  for (const [i, path] of paths.entries()) {
    try {
      return await all(get, path);
    } catch (e) {
      if (!(e instanceof Refused && e.status === 400) || i === paths.length - 1) throw e;
    }
  }
  throw new Error("no paths");
}

const linked = (included: any[], rel: any) =>
  rel?.data && included.find((x) => x.type === rel.data.type && x.id === rel.data.id);

async function product(get: Api) {
  const { data, included } = await first(get, "/v1/ciProducts?include=bundleId&limit=200", "/v1/ciProducts?limit=200");
  const ours =
    data.find((p) => linked(included, p.relationships?.bundleId)?.attributes?.identifier === APP) ??
    (data.length === 1 ? data[0] : undefined);
  if (!ours)
    throw new Error(
      `No Xcode Cloud product for ${APP} among ${data.map((p) => p.attributes.name).join(", ") || "none"}`,
    );
  return ours;
}

async function workflows(get: Api, productId: string) {
  const { data, included } = await first(
    get,
    `/v1/ciProducts/${productId}/workflows?include=xcodeVersion,macOsVersion&limit=200`,
    `/v1/ciProducts/${productId}/workflows?limit=200`,
  );
  for (const w of data) {
    const a = w.attributes;
    const xcode = linked(included, w.relationships?.xcodeVersion)?.attributes;
    const mac = linked(included, w.relationships?.macOsVersion)?.attributes;
    console.log(`Workflow "${a.name}"${a.isEnabled === false ? " (turned off)" : ""}:`);
    if (xcode || mac)
      console.log(
        `  ${xcode ? `${xcode.name} (${xcode.version})` : "Xcode unknown"} on ${mac ? `${mac.name} (${mac.version})` : "macOS unknown"}`,
      );
    console.log(`  starts on ${starts(a)}${a.clean ? ", building clean" : ""}`);
    for (const x of a.actions ?? [])
      console.log(
        `  then: ${x.name} (${[x.actionType, x.scheme && `scheme ${x.scheme}`, x.platform, x.buildDistributionAudience]
          .filter(Boolean)
          .join(", ")})`,
      );
    if (a.containerFilePath) console.log(`  from ${a.containerFilePath}`);
  }
  return data;
}

async function runs(get: Api, productId: string, every = false) {
  const path = `/v1/ciProducts/${productId}/buildRuns`;
  if (every) return newestFirst((await all(get, `${path}?limit=200`)).data);
  try {
    return (await get(`${path}?limit=50&sort=-number`)).data as any[];
  } catch (e) {
    if (!(e instanceof Refused && e.status === 400)) throw e;
    return newestFirst((await all(get, `${path}?limit=200`)).data);
  }
}

// The build to report: by its number, the one for a commit once Xcode Cloud starts it, or the newest
async function pick(get: Api, productId: string, build?: string, commit?: string) {
  if (build) {
    const run = (await runs(get, productId, true)).find((r) => String(r.attributes.number) === build);
    if (!run) throw new Error(`Xcode Cloud has no build ${build}`);
    return run;
  }
  if (!commit) return (await runs(get, productId))[0];
  for (const start = Date.now(); Date.now() - start < START * MINUTE; await wait(MINUTE)) {
    const run = forCommit(await runs(get, productId), commit);
    if (run) return run;
  }
  return undefined;
}

// What Start Build in App Store Connect starts: the workflow that builds main each night, or the only one, and main
// among its repository's branches
export function toStart(flows: any[]) {
  const on = flows.filter((w) => w.attributes.isEnabled !== false);
  const flow = on.find((w) => w.attributes.scheduledStartCondition) ?? (on.length === 1 ? on[0] : undefined);
  if (!flow)
    throw new Error(
      `No Xcode Cloud workflow to start among ${flows.map((w) => w.attributes.name).join(", ") || "none"}`,
    );
  return flow;
}

export function mainBranch(refs: any[]) {
  const main = refs.find((r) => r.attributes.canonicalName === "refs/heads/main" && !r.attributes.isDeleted);
  if (!main) throw new Error("Xcode Cloud's repository has no main branch");
  return main;
}

// Starts a build of main and returns it
async function startMain(get: Api, flows: any[]) {
  const flow = toStart(flows);
  const repo = (await get(`/v1/ciWorkflows/${flow.id}/repository`)).data;
  const main = mainBranch((await all(get, `/v1/scmRepositories/${repo.id}/gitReferences?limit=200`)).data);
  const { data: run } = await get("/v1/ciBuildRuns", {
    data: {
      type: "ciBuildRuns",
      relationships: {
        workflow: { data: { type: "ciWorkflows", id: flow.id } },
        sourceBranchOrTag: { data: { type: "scmGitReferences", id: main.id } },
      },
    },
  });
  console.log(
    `Started Xcode Cloud build ${run.attributes.number} of main, with the workflow "${flow.attributes.name}"`,
  );
  return run;
}

// Whether all a build still going waits on is TestFlight's external testing, which waits on Apple's review of the
// build: that can take a day, and has no logs to read
export function onlyReview(actions: any[]): boolean {
  return (
    actions.length > 0 &&
    actions.every((x) => x.executionProgress === "COMPLETE" || /^TestFlight External/.test(x.name ?? ""))
  );
}

// The build once it has ended, or once all it waits on is Apple's review. After FINISH minutes, as it stands, and stuck.
async function finished(get: Api, run: any): Promise<{ run: any; stuck: boolean }> {
  const start = Date.now();
  let said = 0;
  for (;;) {
    const n = run.attributes.number;
    if (run.attributes.executionProgress === "COMPLETE") return { run, stuck: false };
    const actions = (await all(get, `/v1/ciBuildRuns/${run.id}/actions?limit=200`)).data.map((x) => x.attributes);
    const going = actions.filter((x) => x.executionProgress !== "COMPLETE");
    if (onlyReview(actions)) {
      if (going.length) console.log(`Build ${n} waits only on Apple's review for TestFlight's external testers`);
      return { run, stuck: false };
    }
    if (Date.now() - start > FINISH * MINUTE) {
      console.log(`Build ${n} is still going after ${FINISH} minutes: this is how it stands`);
      return { run, stuck: true };
    }
    if (Date.now() - said >= 5 * MINUTE) {
      const which = going.map((x) => `${x.name} ${status(x).toLowerCase()}`).join(", ");
      console.log(`Build ${n} is ${status(run.attributes).toLowerCase()}${which ? ` (${which})` : ""}, waiting for it`);
      said = Date.now();
    }
    await wait(MINUTE);
    run = (await get(`/v1/ciBuildRuns/${run.id}`)).data;
  }
}

// Every file below DIR, leaving out any link, which a downloaded zip has no business holding
function files(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isSymbolicLink()) rmSync(path);
    else if (e.isDirectory()) out.push(...files(path));
    else if (e.isFile()) out.push(path);
  }
  return out;
}

// Downloads an action's log bundle into DIR and keeps its text files, with tokens hidden; returns them, largest first
async function logs(url: string, dir: string): Promise<string[]> {
  mkdirSync(dir, { recursive: true });
  const zip = join(dir, "logs.zip");
  const res = await fetch(url); // a signed link: App Store Connect's token isn't for it
  if (!res.ok) {
    console.log(`  its logs couldn't be downloaded (${res.status})`);
    return [];
  }
  writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  try {
    execFileSync("unzip", ["-q", "-o", zip, "-d", dir], { stdio: ["ignore", "ignore", "inherit"] });
  } catch {
    console.log("  its logs couldn't be unzipped");
  }
  rmSync(zip, { force: true });
  const kept: string[] = [];
  for (const path of files(dir)) {
    const bytes = readFileSync(path);
    if (bytes.subarray(0, 8000).includes(0)) {
      console.log(`  left out ${relative(dir, path)} (${bytes.length} bytes), which isn't text`);
      rmSync(path);
      continue;
    }
    writeFileSync(path, hide(bytes.toString("utf8")));
    kept.push(path);
  }
  return kept.sort((a, b) => statSync(b).size - statSync(a).size);
}

async function report(get: Api, run: any, out: string) {
  const a = run.attributes;
  const summary: string[] = [`### ${headline(run)}`, ""];
  console.log(headline(run));
  const kept: any = { build: a.number, status: status(a), commit: a.sourceCommit?.commitSha, actions: [] };
  const actions = (await all(get, `/v1/ciBuildRuns/${run.id}/actions?limit=200`)).data;
  for (const action of actions) {
    const x = action.attributes;
    const failed = ["FAILED", "ERRORED"].includes(x.completionStatus);
    const line = `${x.name} (${x.actionType}): ${status(x)}, ${minutes(x.startedDate, x.finishedDate)} · ${counts(x.issueCounts)}`;
    console.log(`::group::${line}`);
    summary.push(`- ${line}`);
    const issues = (await all(get, `/v1/ciBuildActions/${action.id}/issues?limit=200`)).data.map((i) => i.attributes);
    // Errors and test failures, and a failed action's warnings only when it has nothing worse to say
    const worse = issues.filter((i) => i.issueType !== "WARNING" && i.issueType !== "ANALYZER_WARNING");
    const shown = worse.length || !failed ? worse : issues.filter((i) => i.issueType === "WARNING").slice(0, 15);
    const said = shown.map((i) => {
      const at = i.fileSource?.path
        ? ` (${i.fileSource.path}${i.fileSource.lineNumber ? `:${i.fileSource.lineNumber}` : ""})`
        : "";
      return clip(hide(`${i.issueType.toLowerCase().replace("_", " ")}: ${i.message ?? ""}${at}`));
    });
    for (const s of said) console.log(`  ${s}`);
    if (said.length) summary.push("", "```", ...said.slice(0, 30), "```", "");
    const artifacts = (await all(get, `/v1/ciBuildActions/${action.id}/artifacts?limit=200`)).data.map(
      (f) => f.attributes,
    );
    for (const f of artifacts) console.log(`  made ${f.fileType}: ${f.fileName} (${size(f.fileSize)})`);
    const dir = join(
      out,
      `${String(actions.indexOf(action) + 1).padStart(2, "0")} ${x.name}`.replace(/[^\w .-]+/g, "-"),
    );
    const texts: string[] = [];
    for (const f of artifacts.filter((f) => f.fileType === "LOG_BUNDLE" && f.downloadUrl))
      texts.push(...(await logs(f.downloadUrl, dir)));
    if (texts.length)
      console.log(`  its logs: ${texts.map((t) => `${relative(dir, t)} (${size(statSync(t).size)})`).join(", ")}`);
    console.log("::endgroup::");
    // A short log at the top of the bundle is shown whole, such as the one where Xcode Cloud fetches the Swift
    // packages, which says with what command and whether it downloaded anything. The export's logs, a folder down, are
    // left to the artifact: their routine notices read like failures.
    const depth = (path: string) => relative(dir, path).split(sep).length;
    const top = Math.min(...texts.map(depth));
    const whole = (path: string) => depth(path) === top && statSync(path).size > 0 && statSync(path).size <= SHORT;
    for (const path of texts.filter(whole)) {
      console.log(`::group::${x.name}: ${relative(out, path)}`);
      for (const l of readFileSync(path, "utf8").trimEnd().split(/\r?\n/)) console.log(`  ${clip(l)}`);
      console.log("::endgroup::");
    }
    if (failed && texts.length) {
      for (const path of texts.filter((t) => !whole(t))) {
        const lines = excerpt(readFileSync(path, "utf8"));
        if (!lines.length) continue;
        console.log(`::group::${x.name}: what failed, in ${relative(out, path)}`);
        for (const l of lines) console.log(`  ${l}`);
        console.log("::endgroup::");
      }
      const main = texts[0];
      if (!whole(main)) {
        console.log(`::group::${x.name}: the last 30 lines of ${relative(out, main)}`);
        for (const l of readFileSync(main, "utf8").trimEnd().split(/\r?\n/).slice(-30)) console.log(`  ${clip(l)}`);
        console.log("::endgroup::");
      }
    }
    kept.actions.push({
      name: x.name,
      type: x.actionType,
      status: status(x),
      counts: x.issueCounts,
      issues,
      made: artifacts.map((f) => ({ type: f.fileType, name: f.fileName, size: f.fileSize })),
    });
  }
  writeFileSync(join(out, "build.json"), hide(JSON.stringify(kept, null, 1)));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join("\n") + "\n");
  // A build still going has failed once an action has
  const failed = kept.actions.some((x: any) => ["FAILED", "ERRORED"].includes(x.status));
  return failed && a.executionProgress !== "COMPLETE" ? "FAILED" : status(a);
}

// The team key, however its text was pasted: the .p8 as it came, with its lines run together or turned into \n, its
// middle alone, or the whole file in base64. Only its DER bytes matter.
export function key(text: string): KeyObject {
  let pem = text
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/\\n/g, "\n");
  if (!pem.includes("-----BEGIN")) {
    const file = Buffer.from(pem, "base64").toString("utf8");
    if (file.includes("-----BEGIN")) pem = file;
  }
  const body = pem.replace(/-----(BEGIN|END)[A-Z ]*-----/g, "").replace(/\s+/g, "");
  for (const type of ["pkcs8", "sec1"] as const)
    try {
      return createPrivateKey({ key: Buffer.from(body, "base64"), format: "der", type });
    } catch {}
  // What it looks like, which says nothing of the key itself
  const looks = `${pem.split("\n").length} lines, ${pem.includes("-----BEGIN") ? "with" : "without"} a BEGIN line, ${body.length} characters between`;
  throw new Error(
    `APPLE_STORE_CONNECT_PRIVATE_KEY can't be read (${looks}): it should be the .p8 file's text, from ` +
      "-----BEGIN PRIVATE KEY----- to -----END PRIVATE KEY-----, about 200 characters between",
  );
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { build: { type: "string" }, commit: { type: "string" }, start: { type: "string" } },
  });
  const [out] = positionals;
  if (!out) throw new Error("usage: node mobile/store/xcode-cloud.ts OUT [--build N | --commit SHA | --start true]");
  const keyId = process.env.APPLE_STORE_CONNECT_KEY_ID;
  const issuer = process.env.APPLE_STORE_CONNECT_ISSUER_ID;
  const pem = process.env.APPLE_STORE_CONNECT_PRIVATE_KEY;
  if (!keyId || !issuer || !pem) {
    console.log("No App Store Connect key here (APPLE_STORE_CONNECT_*), so there's nothing to read");
    return;
  }
  const get = client(tokens(keyId, issuer, key(pem)));
  mkdirSync(out, { recursive: true });
  const ours = await product(get);
  console.log(`Xcode Cloud's product: ${ours.attributes.name}`);
  const flows = await workflows(get, ours.id);
  if (values.commit && !flows.some((w) => w.attributes.isEnabled !== false && w.attributes.branchStartCondition)) {
    console.log(
      "Xcode Cloud doesn't build on a push (see when its workflows start, above): no build of this commit to read",
    );
    return;
  }
  let run =
    values.start === "true"
      ? await startMain(get, flows)
      : await pick(get, ours.id, values.build || undefined, values.commit || undefined);
  if (!run) {
    console.log(
      `Xcode Cloud started no build of ${values.commit} in ${START} minutes: see when its workflows start, above`,
    );
    return;
  }
  const done = await finished(get, run);
  const result = await report(get, done.run, out);
  if (result === "CANCELED" || result === "SKIPPED")
    console.log(`Build ${done.run.attributes.number} didn't run to the end`);
  // A build stuck in an action for hours fails this too, so someone looks
  if (result === "FAILED" || result === "ERRORED" || done.stuck) process.exitCode = 1;
}

if (process.argv[1]?.endsWith("xcode-cloud.ts"))
  main().catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
