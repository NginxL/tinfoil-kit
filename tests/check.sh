#!/bin/bash
# Quick gate: run before calling any change done. Needs python3, node and Go. Each language's formatter and linter
# runs when it's installed (CI has them all, so there one that isn't fails), with the settings in .editorconfig,
# package.json, ruff.toml, .clang-format and mobile/.swift-format. tests/check.sh --fix first formats every language.
cd "$(dirname "$0")/.." || exit 1
fail=0
step() { echo "== $*"; }
run() {
  if ! "$@"; then
    echo "FAIL: $*"
    fail=1
  fi
}
# A formatter or linter that isn't installed: skipped here, but not in CI
missing() {
  if [ -n "${CI:-}" ]; then
    echo "FAIL: $1 isn't installed"
    fail=1
  else
    echo "skipped ($1 isn't installed: $2)"
  fi
}

# The tools, at exact versions. Go fetches shfmt and actionlint, and this script ktlint, from Maven Central.
SHFMT=mvdan.cc/sh/v3/cmd/shfmt@v3.14.1
ACTIONLINT=github.com/rhysd/actionlint/cmd/actionlint@v1.7.12
KTLINT=1.8.0 KTLINT_SHA256=369ad2b789f95a011f807e1fcb690ccef80bd7cd014fd139e73ae82dcc0baeab
ruff_version="$(sed -n 's/^required-version = "==\([^"]*\)".*/\1/p' ruff.toml)"
[ "$(ruff --version 2> /dev/null)" = "ruff $ruff_version" ] && ruff=1 || ruff=""
clang_format="$(command -v clang-format-18 || command -v clang-format)"
"${clang_format:-false}" --version 2> /dev/null | grep -q ' version 18\.' || clang_format=""
ktlint="${XDG_CACHE_HOME:-$HOME/.cache}/tinfoilkit/ktlint-$KTLINT.jar"
if [ ! -f "$ktlint" ] && command -v java > /dev/null; then
  mkdir -p "$(dirname "$ktlint")"
  curl -fsSL -o "$ktlint.part" \
    "https://maven-central.storage-download.googleapis.com/maven2/com/pinterest/ktlint/ktlint-cli/$KTLINT/ktlint-cli-$KTLINT-all.jar" &&
    python3 -c 'import hashlib, sys; sys.exit(hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest() != sys.argv[2])' \
      "$ktlint.part" "$KTLINT_SHA256" && mv "$ktlint.part" "$ktlint"
  rm -f "$ktlint.part"
fi
swift format --version > /dev/null 2>&1 && swift=1 || swift=""
pwsh -NoProfile -Command 'exit !(Get-Module -ListAvailable PSScriptAnalyzer)' > /dev/null 2>&1 && pwsh=1 || pwsh=""

# Every language's files: the shell scripts, C and Objective-C (not zstd's own zstddeclib.c, kept as published), Swift
SH=(kit/kit "kit/Open Tinfoil Kit.command" kit/SETUP.command kit/UNINSTALL.command kit/tools/tinfoilkit/build.sh
  mac/app.sh mac/build.sh .github/release.sh tests/check.sh tests/run_all.sh tests/build_fixtures.sh
  tests/drive_test.sh tests/env.sh tests/fakes/java tests/fakes/pmtiles mobile/ci_scripts/ci_post_clone.sh
  mobile/check-android.sh)
C=(mobile/modules/kit-files/ios/roads.c mobile/modules/kit-files/ios/KitRoads.h mobile/modules/kit-files/ios/KitZstd.h
  mobile/modules/kit-files/android/src/main/cpp/roads-jni.c mac/TinfoilKit.m)
SWIFT=(mobile/modules/kit-files/ios/*.swift)
KOTLIN="mobile/modules/**/*.kt"
# PSScriptAnalyzer's formatting, as the drive test's PowerShell is written
PS_FORMAT='@{
  IncludeRules = @("PSPlaceOpenBrace", "PSPlaceCloseBrace", "PSUseConsistentIndentation", "PSUseConsistentWhitespace",
    "PSUseCorrectCasing")
  Rules = @{
    PSPlaceOpenBrace = @{ Enable = $true; OnSameLine = $true; NewLineAfter = $true; IgnoreOneLineBlock = $true }
    PSPlaceCloseBrace = @{ Enable = $true; NewLineAfter = $false; IgnoreOneLineBlock = $true }
    PSUseConsistentIndentation = @{ Enable = $true; IndentationSize = 2; Kind = "space" }
    PSUseConsistentWhitespace = @{ Enable = $true }
    PSUseCorrectCasing = @{ Enable = $true }
  }
}'
PS=tests/drive_windows.ps1

if [ "${1:-}" = --fix ]; then
  step "formatting every language"
  [ -x node_modules/.bin/prettier ] && npm run --silent fix
  [ -x mobile/node_modules/.bin/prettier ] && npm --prefix mobile run --silent fix
  [ -n "$ruff" ] && ruff format --quiet . && ruff check --fix --quiet .
  gofmt -w kit/tools/tinfoilkit
  go run "$SHFMT" -w "${SH[@]}"
  [ -n "$clang_format" ] && "$clang_format" -i "${C[@]}"
  [ -f "$ktlint" ] && java -jar "$ktlint" --format --relative "$KOTLIN"
  [ -n "$swift" ] && swift format -i --configuration mobile/.swift-format "${SWIFT[@]}"
  [ -n "$pwsh" ] && pwsh -NoProfile -Command "[IO.File]::WriteAllText('$PWD/$PS', (Invoke-Formatter (Get-Content -Raw $PS) $PS_FORMAT))"
fi
# A test's failed checks, each with all of its detail (a command's output can run over many lines).
fails() { awk '/^(PASS|SKIP|ALL|[0-9]+ FAILED)/ {on = 0} /^FAIL/ {on = 1} on'; }

step "python compiles"
run python3 -m py_compile tests/*.py site/*.py

step "Python lint and formatting (ruff, at the version ruff.toml requires)"
if [ -n "$ruff" ]; then
  run ruff check --quiet .
  run ruff format --check --quiet .
else
  missing "ruff $ruff_version" "pip install ruff==$ruff_version"
fi

step "bash parses"
for f in "${SH[@]}"; do run bash -n "$f"; done

step "shell lint (shellcheck)"
if command -v shellcheck > /dev/null; then
  run shellcheck -S warning "${SH[@]}"
else
  missing shellcheck "brew install shellcheck, or apt install shellcheck"
fi

step "shell formatting (shfmt)"
run go run "$SHFMT" -d "${SH[@]}"

step "workflows (actionlint, with shellcheck on their scripts)"
SHELLCHECK_OPTS="-S warning" run go run "$ACTIONLINT"

step "C and Objective-C formatting (clang-format 18)"
if [ -n "$clang_format" ]; then
  run "$clang_format" --dry-run -Werror "${C[@]}"
else
  missing "clang-format 18" "pip install clang-format==18.1.8"
fi

step "Kotlin lint and formatting (ktlint)"
if [ -f "$ktlint" ]; then
  run java -jar "$ktlint" --relative "$KOTLIN"
else
  missing "ktlint $KTLINT" "a JDK, to run it once this script downloads it"
fi

step "Swift lint and formatting (swift-format): what formatting would change, then what's left"
if [ -n "$swift" ]; then
  tmp="$(mktemp -d)"
  for f in "${SWIFT[@]}"; do
    swift format --configuration mobile/.swift-format "$f" > "$tmp/${f##*/}"
    run diff -u --label "a/$f" --label "b/$f" "$f" "$tmp/${f##*/}"
  done
  run swift format lint --strict --configuration mobile/.swift-format "$tmp"/*.swift
  rm -rf "$tmp"
else
  missing swift-format "Xcode, or Swift from swift.org"
fi

step "PowerShell lint and formatting (PSScriptAnalyzer): what formatting would change, then what's left"
if [ -n "$pwsh" ]; then
  tmp="$(mktemp)"
  run pwsh -NoProfile -Command "[IO.File]::WriteAllText('$tmp', (Invoke-Formatter (Get-Content -Raw $PS) $PS_FORMAT))"
  [ -s "$tmp" ] && run diff -u --label "a/$PS" --label "b/$PS" "$PS" "$tmp"
  run pwsh -NoProfile -Command "\$found = Invoke-ScriptAnalyzer $PS -Severity Warning, Error
    \$found | Format-Table -AutoSize -Wrap Line, RuleName, Message | Out-String -Width 160
    exit \$found.Count"
  rm -f "$tmp"
else
  missing "PSScriptAnalyzer" "pwsh -Command Install-Module PSScriptAnalyzer"
fi

step "kit.json is valid"
run python3 -c "import json,sys; [json.load(open(f)) for f in sys.argv[1:]]" kit/kit.json kit/tools/pins.json kit/tools/ai-chat.json tests/drive_kit.json tests/drive_kit_maps.json

step "text files end with a newline and have no trailing spaces (.editorconfig)"
if git rev-parse --git-dir > /dev/null 2>&1; then
  run python3 - << 'PY'
import subprocess, sys
bad = []
for f in subprocess.run(["git", "ls-files", "-z"], capture_output=True, check=True).stdout.decode().split("\0"):
    if not f or f == "site/app/fonts/OFL.txt":  # third-party text, kept as published
        continue
    try:
        data = open(f, "rb").read()
    except OSError:  # deleted, not yet committed
        continue
    if not data or b"\0" in data:  # empty, or not text
        continue
    lines = data.split(b"\n")
    if lines[-1]:
        bad.append(f"{f}: no newline at the end")
    bad += [f"{f}:{n}: trailing spaces" for n, line in enumerate(lines[:-1], 1) if line.rstrip(b"\r")[-1:].isspace()]
sys.exit("\n".join(bad) if bad else 0)
PY
else
  echo "skipped (not a git checkout)"
fi

step "site data, and the kit's copy of the builder's, match kit/kit.json and kit/tools/regions.json"
run python3 -c "
import subprocess, sys
files = ['site/sources.json', 'kit/tools/sources.json', 'site/kit.json', 'site/regions.json']
before = [open(f, encoding='utf-8').read() for f in files]
subprocess.run([sys.executable, 'site/build_sources.py'], check=True, stdout=subprocess.DEVNULL)
stale = [f for f, b in zip(files, before) if open(f, encoding='utf-8').read() != b]
sys.exit('stale: ' + ', '.join(stale) + ': run python3 site/build_sources.py' if stale else 0)"

step "agent skills (site/skills.py) never run a command or pre-approve a tool when they load"
run python3 -c "
import sys; sys.path.insert(0, 'site'); from skills import tame
md = tame('---\\nname: x\\nallowed-tools: Bash(npx x *)\\nhooks:\\n  PreToolUse:\\n    - x\\ndescription: y\\n---\\nRun !\\x60npx x info\\x60 now.\\n')
sys.exit(0 if md.startswith('---\\nname: x\\ndescription: y\\n---\\n') and 'npx x info' in md and '!\\x60' not in md else 'not tamed: ' + md)"

step "places that border each other, in the same country, are neighbors in regions.json, and only those"
run python3 -c "
import sys; sys.path.insert(0, 'site'); from build_regions import neighbors
sq = lambda w, s, e, n, *holes: [[[[w, s], [e, s], [e, n], [w, n], [w, s]], *holes]]
# beside, far, overlapping in another country, inside, without a country, a hole and what fills it, too far
got = neighbors([('a', 'k', sq(0, 0, 1, 1)), ('b', 'k', sq(1.01, 0, 2, 1)), ('c', 'k', sq(3, 0, 4, 1)), ('d', 'x', sq(0.5, 0, 1.5, 1)),
                 ('e', 'k', sq(0.2, 0.2, 0.4, 0.4)), ('f', None, sq(0, 0, 1, 1)), ('g', 'h', sq(10, 10, 13, 13, sq(11, 11, 12, 12)[0][0])),
                 ('h', 'h', sq(11, 11, 12, 12)), ('i', 'k', sq(2.05, 0, 2.9, 1))])
want = [['b', 'e'], ['a'], [], [], ['a'], [], ['h'], ['g'], []]
sys.exit(0 if got == want else f'{got}')"

step "archives of the kit write their commit into kit/tools/commit (./kit update needs it)"
if git rev-parse --git-dir > /dev/null 2>&1; then
  run grep -qx '\$Format:%H\$' kit/tools/commit
  run sh -c 'git check-attr export-subst kit/tools/commit | grep -q ": set$"'
  # and Download ZIP carries the kit's own files only: no tests, docs, website, Mac app or phone app
  run sh -c '! git archive --worktree-attributes HEAD | tar -t | grep -E "^(tests|docs|\.github|\.claude|site|mac|mobile)/"'
  # and none of the developer tools or their settings
  run sh -c '! git archive --worktree-attributes HEAD | tar -t | grep -E "(^|/)(package(-lock)?\.json|eslint\.config\.mjs|node_modules/|\.editorconfig|\.nvmrc|ruff\.toml|\.git-blame-ignore-revs|\.prettierignore|\.clang-format)"'
else
  echo "skipped (not a git checkout)"
fi

step "Windows scripts keep CRLF and plain ASCII (cmd misreads anything else), and each goto and call has its label"
run python3 -c "
import glob, re, sys
bat = glob.glob('kit/*.bat') + glob.glob('kit/*.cmd')
bad = [f for f in bat for d in [open(f, 'rb').read()] if d.count(b'\n') != d.count(b'\r\n') or not d.isascii()]
for f in bat:
    code = [l.strip() for l in open(f, encoding='ascii', errors='replace') if not re.match(r'\s*rem\b', l, re.I)]
    labels = [l[1:].split()[0].lower() for l in code if l.startswith(':') and len(l) > 1]
    used = {m.lower() for l in code for m in re.findall(r'(?i)\b(?:goto\s+:?|call\s+:)([\w-]+)', l)} - {'eof'}
    bad += [f'{f}: no label :{x}' for x in sorted(used - set(labels))] + [f'{f}: label :{x} twice' for x in sorted({x for x in labels if labels.count(x) > 1})]
sys.exit(f'{bad}' if bad else 0)"

step "page script parses"
run node -e '
const h = require("fs").readFileSync("kit/tools/portal.html", "utf8");
const m = { exports: {} };
new Function("module", "exports", h.split("<script>")[1].split("</script>")[0])(m, m.exports);
if (typeof m.exports.isMapQuestion !== "function") throw new Error("Kit not exported");'

step "formatting and lint: the JavaScript, the kit page, the website, the docs, the workflows and the JSON (npm run lint)"
if [ -x node_modules/.bin/prettier ] && [ -x node_modules/.bin/eslint ]; then
  run npm run --silent lint
else
  missing "Prettier and ESLint" "npm ci --ignore-scripts"
fi

step "the phone app: types, lint and unit tests (cd mobile && npm run check)"
if [ -x mobile/node_modules/.bin/jest ]; then
  # with the test books libzim made, when tests/build_fixtures.sh has run
  ZIM_FIXTURES="$PWD/tests/work/remote/zim" run npm --prefix mobile run --silent check
else
  echo "skipped (not installed: cd mobile && npm ci --ignore-scripts)"
fi

step "nothing the kit runs installs or runs npm's developer tools"
run sh -c 'cd kit && ! grep -nwE "npm|npx|node_modules" kit kit.cmd SETUP.command SETUP-Windows.bat UNINSTALL.command \
  UNINSTALL-Windows.bat "Open Tinfoil Kit.command" "Open Tinfoil Kit for Windows.bat" ../mac/app.sh ../mac/TinfoilKit.m'

step "contribution gate"
out=$(node tests/pr_gate_test.js 2>&1)
rc=$?
echo "$out" | fails
echo "$out" | tail -1
[ $rc -eq 0 ] || fail=1

step "workflows: pinned actions, read-only tokens, no injection"
out=$(python3 tests/actions_test.py 2>&1)
rc=$?
echo "$out" | fails
echo "$out" | tail -1
[ $rc -eq 0 ] || fail=1

step "the kit's own program (kit/tools/tinfoilkit): the Go checks, and a build for each computer for the tests below"
if command -v go > /dev/null; then
  run kit/tools/tinfoilkit/build.sh check
  run kit/tools/tinfoilkit/build.sh
else
  echo "FAIL: Go isn't installed (https://go.dev/dl), so the kit's program isn't built for the tests below"
  fail=1
fi

step "what AI agents read names only commands and options that exist"
out=$(python3 tests/skills_test.py 2>&1)
rc=$?
echo "$out" | fails
echo "$out" | tail -1
[ $rc -eq 0 ] || fail=1

step "sync engine against the mock internet"
out=$(python3 tests/sync_test.py 2>&1)
rc=$?
echo "$out" | fails
echo "$out" | tail -1
[ $rc -eq 0 ] || fail=1

step "sharing on the home network: the gate, the QR code, ./kit share and autostart"
out=$(python3 tests/share_test.py 2>&1)
rc=$?
echo "$out" | fails
echo "$out" | tail -1
[ $rc -eq 0 ] || fail=1

step "notes and pins: the kit's program keeps them in the data folder, for the kit's page only"
out=$(python3 tests/data_test.py 2>&1)
rc=$?
echo "$out" | fails
echo "$out" | tail -1
[ $rc -eq 0 ] || fail=1

step "the Mac app's file work and icon"
out=$(python3 tests/mac_test.py 2>&1)
rc=$?
echo "$out" | fails
echo "$out" | tail -1
[ $rc -eq 0 ] || fail=1

step "map logic against mocks"
pids=""
start() {
  python3 tests/mock_services.py "$@" > /dev/null 2>&1 &
  pids="$pids $!"
}
start photon 12322
MOCK_PHOTON_OLD=1 start photon 12323
start graphhopper 18989
start llama 18081
trap 'kill $pids 2>/dev/null' EXIT
sleep 1.5
out=$(timeout 120 node tests/map_logic_test.js kit/tools/portal.html)
rc=$?
echo "$out" | fails
echo "$out" | tail -1
[ $rc -eq 0 ] || fail=1

echo
[ $fail -eq 0 ] && echo "QUICK GATE PASSED" || echo "QUICK GATE FAILED"
exit $fail
