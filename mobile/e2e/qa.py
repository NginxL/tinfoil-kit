"""The phone app's test in CI (.github/workflows/mobile.yml), around Maestro and tests/drive.py.

On each phone's runner, `run` films the test (drive.py record). Maestro runs its parts in config.yaml's order, and a
part that fails runs once more on a fresh install: a slow simulator or an emulator that drops off doesn't fail the run,
while a part that fails twice does, and the summary names the parts that needed a second try. A recording that broke
while the test passed is made again, test and all. Then the report job checks each video against the screens the test
took (each must be on screen in the video when it was taken), compares those screens with the last run's, and writes
the run page's summary.

    python3 mobile/e2e/qa.py run PLATFORM APP        PLATFORM iphone or android; APP the app, to install afresh
    python3 mobile/e2e/qa.py maestro PLATFORM APP --test-output-dir DIR      what run films; DIR/results.json
    python3 mobile/e2e/qa.py report SCREENS VIDEOS BASELINE OUT              OUT/report.json, BASELINE updated
    python3 mobile/e2e/qa.py summary OUT             the summary, in markdown: exits 1 when a video is broken
    python3 mobile/e2e/qa.py show SCREENS "NAME ..."   those screens, and each failed part's, in the log for agents
    python3 mobile/e2e/qa.py ipad APP                 the app on an iPad, upright and on its side: screens in e2e-ipad
"""

import base64
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

E2E = Path(__file__).resolve().parent
ROOT = E2E.parents[1]
sys.path.insert(0, str(ROOT / "tests"))
import drive  # noqa: E402

APP_ID = "com.tinfoilkit.app"
PHONES = {"iphone": "iPhone", "android": "Android"}
# The stand-in internet (internet.py, on the runner) as each phone reaches it: the flows type it in as the kit at home
INTERNET = {"iphone": "localhost:19100", "android": "10.0.2.2:19100"}
OUTPUT = Path("e2e-output")
PARTS = {
    "first-run": "The first run",
    "map": "The map",
    "directions": "Directions",
    "library": "Getting a book",
    "kit-at-home": "Kit at home",
    "ask": "Ask",
    "ask-ai": "The phone's AI",
    "reading": "Reading a book",
    "collection": "A collection of documents",
    "hard-cases": "Hard cases",
    "share": "Share with a phone",
    "tips": "The tip jar",
    "feedback": "Send feedback",
    "testing": "The testing menu",
}
SHOT = re.compile(r"[a-z0-9][a-z0-9-]*\.png")  # the test's own screens, not Maestro's of a failure
MOVING = {"share", "share-stopped"}  # a new code on screen each run: not compared with the last run's
MOVES = "permission-"  # nor these, whose drawings move on the iPhone
SAME = 10  # % a video's frame can be off the screen taken then, and still be that screen
CLOSER = 1  # % nearer another screen a frame must be to be that one instead
CHANGED = 0.5  # % of a screen that changes before it's flagged as looking different from the last run's
WIDE = 300  # the width screens are compared and shown at, and kept at (400) for the next run
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
STEADY = 60  # seconds the emulator's Wi-Fi must stay up after joining before a run
# When nothing more starts (QA_UNTIL, which mobile.yml sets from its job's time), so the job ends in time with its video
UNTIL = float(os.environ.get("QA_UNTIL") or "inf")
offline = False  # the emulator's Wi-Fi wasn't online after the last try: tried once, not 3 times, till it is
downs = 0  # the times it wasn't, for the run's summary


def sh(*cmd, timeout=None, check=False):
    print("$ " + " ".join(cmd), flush=True)
    return subprocess.run(cmd, timeout=timeout, check=check)


def parts():
    """The parts, in the order config.yaml runs them"""
    order = (E2E / "config.yaml").read_text(encoding="utf-8").split("flowsOrder:", 1)[1]
    return re.findall(r"^\s+- ([\w-]+)\s*$", order, re.M)


def ready(platform, hold=0):
    """The emulator answering, on Wi-Fi alone that Android counts as online, with its ports joined to the runner's. It
    has dropped off adb for a moment, and off its Wi-Fi within a minute of joining it, leaving Android on its pretend
    mobile data, where every download waits for Wi-Fi: so its mobile data goes off, and Wi-Fi that joins again must stay
    up for STEADY seconds (HOLD seconds when it didn't need to, for the first run, soon after the emulator first joined
    it)."""
    global offline, downs
    if platform != "android":
        return
    try:
        sh("adb", "wait-for-device", timeout=180)
    except subprocess.TimeoutExpired:
        print("(the emulator hasn't come back to adb in 3 minutes)", flush=True)
    for _ in range(30):
        if subprocess.run(["adb", "shell", "echo", "ok"], capture_output=True, text=True).stdout.strip() == "ok":
            break
        time.sleep(2)
    sh("adb", "shell", "svc", "data", "disable")
    # Animations off, as for any Android UI test. While something moves, each look Maestro takes at the screen waits
    # seconds for it to be still, so a tap takes 20 s. The app then shows its gauges still and fades its slides, as it
    # does for anyone who asks their phone for less motion; the iPhone's test sees them move.
    for scale in ("window_animation_scale", "transition_animation_scale", "animator_duration_scale"):
        sh("adb", "shell", "settings", "put", "global", scale, "0")
    # Android counts a network as online once a page of Google's answers over it, and the app, as on any phone, holds
    # its downloads until then. An emulator that can't reach Google shows its Wi-Fi with "!" and keeps every book
    # "Paused", though the stand-in internet is right there: so Android asks the stand-in.
    check = f"http://{INTERNET[platform]}/generate_204"
    sh("adb", "shell", "settings", "put", "global", "captive_portal_use_https", "0")
    sh("adb", "shell", "settings", "put", "global", "captive_portal_http_url", check)

    def down():
        """Why the emulator's Wi-Fi isn't online, or nothing when it is"""
        status = subprocess.run(["adb", "shell", "cmd", "wifi", "status"], capture_output=True, text=True).stdout
        if "connected to" not in status:
            return (status.strip().splitlines() or ["no answer"])[0]
        # The Wi-Fi network's capabilities, as dumpsys prints each network: VALIDATED once Android counts it online
        nets = subprocess.run(["adb", "shell", "dumpsys", "connectivity"], capture_output=True, text=True).stdout
        found = re.findall(r"nc\{\[ Transports: WIFI[^\]]*", nets)
        if found and not any("VALIDATED" in caps for caps in found):
            return f"Android doesn't count it online: {found[0]}"
        return ""

    def wifi():
        return not down()

    for _ in range(1 if offline else 3):
        if not wifi():
            print("(the emulator is off its Wi-Fi: on again)", flush=True)
            sh("adb", "shell", "svc", "wifi", "disable")
            sh("adb", "shell", "svc", "wifi", "enable")
            for _ in range(60):
                if wifi():
                    break
                time.sleep(2)
            hold = STEADY
        since = time.time()
        while wifi() and time.time() - since < hold:
            time.sleep(3)
        if wifi():
            break
    why = down()
    offline = bool(why)
    if offline:
        downs += 1
        # Whether the stand-in internet answers Android's question here, on the runner, where the simulator asks it
        try:
            answer = urllib.request.urlopen(f"http://{INTERNET['iphone']}/generate_204", timeout=5).status
        except OSError as error:
            answer = error
        print(f"(its Wi-Fi still isn't online: {why}. The stand-in internet's answer here: {answer})", flush=True)
    join(sh)


def join(run):
    """The runner's localhost:8000 is the emulator's (the phone, shared, for share.js). The emulator reaches the stand-in
    internet on the runner at 10.0.2.2 on its own network (INTERNET), not through adb: the drops came as books and maps
    went through adb's one connection to the emulator, with adbd failing to flush its sockets."""
    run("adb", "forward", "tcp:8000", "tcp:8000")


def rejoin(stop):
    """While Maestro runs on the emulator: when it drops off adb for a moment, adb forgets the forwarded port, and the
    other phone in share.js couldn't reach this one. So it's forwarded again."""
    while not stop.wait(3):
        listed = subprocess.run(["adb", "forward", "--list"], capture_output=True, text=True)
        if listed.returncode == 0 and "tcp:8000" not in listed.stdout:
            print("(the emulator dropped off adb: its port forwarded again)", flush=True)
            join(lambda *cmd: subprocess.run(cmd, capture_output=True))


def steady(seconds=20, most=120):
    """Once the emulator has dropped off adb: until it has answered for SECONDS in a row, MOST seconds at most"""
    since, end = time.time(), time.time() + most
    while time.time() < end and time.time() - since < seconds:
        if subprocess.run(["adb", "get-state"], capture_output=True, text=True).stdout.strip() != "device":
            since = time.time()
        time.sleep(2)


def runner():
    """The runner's processors and memory: the emulator has dropped off adb all through some runs and never in others,
    on the same image and app"""
    try:
        cpu = re.search(r"model name\s*:\s*(.+)", Path("/proc/cpuinfo").read_text(encoding="utf-8"))
        mem = int(re.search(r"MemTotal:\s+(\d+)", Path("/proc/meminfo").read_text(encoding="utf-8"))[1]) // 2**20
    except (OSError, TypeError):
        return "not known"
    return f"{os.cpu_count()} processors, {cpu[1].strip() if cpu else 'model not named'}, {mem} GB"


def why_dropped():
    """What Maestro, adbd and the emulator said around a drop, in the log, to find what sets it off"""
    sh("adb", "devices", "-l")
    # How busy the runner is: its load, and over a second, its memory, swapping and the time its host took back (st)
    sh("uptime")
    sh("vmstat", "-w", "1", "2")
    logs = sorted(Path.home().glob(".maestro/tests/*/maestro.log"), key=lambda p: p.stat().st_mtime)
    if logs:
        lines = logs[-1].read_text(encoding="utf-8", errors="replace").splitlines()
        at = next((i for i, line in enumerate(lines) if "device offline" in line), len(lines))
        print("== Maestro's log, up to the drop")
        print("\n".join(line[:300] for line in lines[max(0, at - 40) : at + 2]))
    adbd = subprocess.run(["adb", "logcat", "-d", "-s", "adbd"], capture_output=True, text=True).stdout.splitlines()
    print("== adbd's log")
    print("\n".join(adbd[-20:]))
    emulator = Path(os.environ.get("RUNNER_TEMP", "/nowhere")) / "emulator.log"
    if emulator.exists():
        print("== The emulator's log")
        print("\n".join(emulator.read_text(encoding="utf-8", errors="replace").splitlines()[-20:]), flush=True)


def install(platform, app):
    """The app afresh: everything the old one kept goes with it. All of it, not streamed in as it's used (adb's
    incremental install)."""
    for _ in range(3):
        if platform == "iphone":
            sh("xcrun", "simctl", "uninstall", "booted", APP_ID)
            code = sh("xcrun", "simctl", "install", "booted", app).returncode
        else:
            ready(platform)
            sh("adb", "uninstall", APP_ID)
            code = sh("adb", "install", "--no-incremental", app).returncode
        if not code:
            return
        time.sleep(10)


# adb lost the emulator, or Maestro lost its server on it
DROPS = re.compile(r"device offline|Device server died|device '[^']*' not found")


def dropped(out, result, name=None):
    """Whether the emulator dropped off adb in the run that left OUT, in part NAME's steps or any part's: no step of the
    test can help that"""
    said = [result.get("error", "")]
    found = out.rglob(f"commands-({name}).json" if name else "commands*.json")
    said += [r.read_text(encoding="utf-8", errors="replace") for r in found]
    return any(DROPS.search(text) for text in said)


def junit(report):
    """Each part's result from Maestro's JUnit report, or None when it wrote none: it didn't get to run them"""
    try:
        tree = ET.parse(report).getroot()
    except (OSError, ET.ParseError):
        return None
    cases = {}
    for case in tree.iter("testcase"):
        name = re.sub(r"\.ya?ml$", "", case.get("name") or case.get("id") or "")
        bad = next((x for x in case if x.tag in ("failure", "error")), None)
        failed = bad is not None or (case.get("status") or "").upper() in ("ERROR", "FAILED", "FAILURE")
        said = ((bad.text or bad.get("message") or "") if bad is not None else "").strip()
        cases[name] = {"ok": not failed, "error": said.splitlines()[0][:300] if said else "failed" if failed else ""}
    return cases


def suite(platform, target, out):
    """Maestro on TARGET, the parts or one of them, its reports and screens in OUT"""
    out.mkdir(parents=True, exist_ok=True)
    report = out / "report.xml"
    stop = threading.Event()
    if platform == "android":
        threading.Thread(target=rejoin, args=(stop,), daemon=True).start()
    try:
        flags = ["-e", f"INTERNET={INTERNET[platform]}", "--format", "junit", "--output", str(report)]
        sh("maestro", "test", *flags, "--test-output-dir", str(out), str(target))
    finally:
        stop.set()
    return junit(report)


def shot_times(out):
    """When the test took each screen, from Maestro's reports of each part's steps: {name: [start, end]}, in seconds.
    A part tried again took its screens again, later."""
    shots = {}
    for report in sorted(out.rglob("commands*.json"), key=lambda p: p.stat().st_mtime):
        try:
            steps = json.loads(report.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        for step in steps if isinstance(steps, list) else []:
            command, meta = step.get("command") or {}, step.get("metadata") or {}
            shot = command.get("takeScreenshotCommand")
            if isinstance(shot, dict) and meta.get("status") == "COMPLETED" and meta.get("timestamp"):
                start = meta["timestamp"] / 1000
                shots[Path(str(shot.get("path", ""))).name] = [start, start + (meta.get("duration") or 0) / 1000]
    return shots


def maestro(platform, app, out):
    """The parts, then each that failed once more on a fresh install. The lines starting === are the video's captions.
    Returns 1 when a part failed again."""
    if platform == "android":
        sh("adb", "version")
        print(f"(this runner: {runner()})", flush=True)
    ready(platform, STEADY)
    cases = suite(platform, E2E, out / "all")
    if cases is None:
        print("=== Maestro didn't get to run the test: again, on a fresh install", flush=True)
        install(platform, app)
        ready(platform)
        cases = suite(platform, E2E, out / "all-again") or {}
    if any(dropped(out, case) for case in cases.values() if not case["ok"]):
        why_dropped()
    results = []
    for name in parts():
        case = cases.get(name) or {"ok": False, "error": "it didn't run"}
        results.append({"name": name, "ok": case["ok"], "error": case["error"], "again": None})
    for part in results:
        if part["ok"]:
            continue
        if time.time() > UNTIL:
            part["late"] = True  # no time left in the job to try it again
            continue
        # Once more; and again when the emulator dropped off adb, which isn't the part's fault, three times at most. It
        # stops once it has failed twice on its own: its first run counts, unless a drop cut that short too.
        own = 0 if dropped(out / "all", part, part["name"]) else 1
        for n in (1, 2, 3):
            if n > 1 and time.time() > UNTIL:
                break
            print(f"=== Again on a fresh install: {PARTS.get(part['name'], part['name'])}", flush=True)
            install(platform, app)
            ready(platform)
            where = out / (f"again-{part['name']}" if n == 1 else f"again{n}-{part['name']}")  # later ones sort last
            again = (suite(platform, E2E / f"{part['name']}.yaml", where) or {}).get(part["name"])
            again = again or {"ok": False, "error": "it didn't run"}
            if again["ok"]:
                break
            if not dropped(where, again):
                own += 1
                if own == 2:
                    break
                print("(a drop cut its first run short: once more)", flush=True)
                continue
            print("(the emulator dropped off adb)", flush=True)
            why_dropped()
            steady()
        part["again"] = again
    shots = shot_times(out)
    data = {"parts": results, "shots": shots, "offline": downs}
    (out / "results.json").write_text(json.dumps(data, indent=1), encoding="utf-8")
    return 1 if any(not p["ok"] and not (p["again"] or {}).get("ok") for p in results) else 0


def mp4_seconds(path):
    """A video's length from its moov box (MP4 and QuickTime alike), or None without one: its recorder didn't finish
    it. The Mac runner has no ffprobe."""
    try:
        with open(path, "rb") as f:
            size, at = os.fstat(f.fileno()).st_size, 0
            while at + 8 <= size:
                f.seek(at)
                n, kind = struct.unpack(">I4s", f.read(8))
                head = 8
                if n == 1:
                    n, head = struct.unpack(">Q", f.read(8))[0], 16
                elif n == 0:
                    n = size - at
                if n < head:
                    return None
                if kind == b"moov":
                    body = f.read(min(n - head, 1 << 20))
                    i = body.find(b"mvhd")
                    if i < 4:
                        return None
                    scale, length = (
                        struct.unpack(">IQ", body[i + 24 : i + 36])
                        if body[i + 4] == 1
                        else struct.unpack(">II", body[i + 16 : i + 24])
                    )
                    return length / scale if scale else None
                at += n
    except (OSError, struct.error, IndexError):
        return None
    return None


def recording_problem(platform):
    """What's wrong with the phone's recording, if anything: missing, unfinished, or stopped well before the test"""
    video = drive.VIDEO
    try:
        rows = [line.split("\t", 1) for line in (video / f"{platform}.steps").read_text().splitlines() if "\t" in line]
        began, ended = float(rows[0][0]), float(rows[-1][0])
    except (OSError, ValueError, IndexError):
        return "it has no record of when the test's steps ran"
    files = [video / "iphone.mov"] if platform == "iphone" else sorted(video.glob("android-[0-9]*.mp4"))
    if not files or not all(f.exists() for f in files):
        return "there's no recording"
    lengths = [mp4_seconds(f) for f in files]
    unfinished = [f.name for f, n in zip(files, lengths) if n is None]
    if platform == "android" and len(unfinished) < len(files):  # one cut off by a drop: the video goes on without it
        files, lengths = zip(*[(f, n) for f, n in zip(files, lengths) if n is not None])
    elif unfinished:
        return f"{', '.join(unfinished)} isn't a finished video"
    end = began + lengths[0]
    if platform == "android":  # each part's recording, from when it began
        starts = dict(line.split("\t") for line in (video / "android.starts").read_text().splitlines() if "\t" in line)
        end = float(starts.get(files[-1].stem.rsplit("-", 1)[1], began)) + lengths[-1]
    # The recorders write a frame only when the screen changes: the last can come a little before the end
    if ended - end > 120:
        return f"it stops {drive.clock(ended - end)} before the test did"
    return ""


def forget_recording(platform):
    for f in drive.VIDEO.glob(f"{platform}*"):
        if f.is_file():
            f.unlink()
    if platform == "android":  # the parts left on the emulator, which the next recording would copy off with its own
        sh("adb", "shell", "rm -f /sdcard/film-*.mp4")


def run(platform, app):
    """The test, filmed; once more, from a fresh install, if the test passed and its recording broke, when there's
    time for it"""
    for attempt in (1, 2):
        shutil.rmtree(OUTPUT, ignore_errors=True)
        if attempt == 2:
            forget_recording(platform)
            install(platform, app)
        test = [sys.executable, __file__, "maestro", platform, app, "--test-output-dir", str(OUTPUT)]
        began = time.time()
        code = sh(sys.executable, str(ROOT / "tests" / "drive.py"), "record", platform, "--", *test).returncode
        problem = recording_problem(platform)
        if not problem or code or attempt == 2:
            break
        log = drive.VIDEO / f"{platform}.recorder.log"
        said = log.read_text(encoding="utf-8", errors="replace")[-800:].strip() if log.exists() else ""
        slow = time.time() + (time.time() - began) > UNTIL  # a test as long again wouldn't end in time
        then = "it took too long to run again in time" if slow else "it runs again, to film it"
        print(f"(the recording broke: {problem}. The test passed: {then})", flush=True)
        print(f"(the recorder's last words: {said or 'none'})", flush=True)
        if slow:
            break
    results = OUTPUT / "results.json"
    data = json.loads(results.read_text(encoding="utf-8")) if results.exists() else {"parts": [], "shots": {}}
    data.update(recording=problem, filmed_again=attempt == 2)
    OUTPUT.mkdir(exist_ok=True)
    results.write_text(json.dumps(data, indent=1), encoding="utf-8")
    return code


def ipad(app):
    """The app on an iPad simulator, the biggest there is, in light and then dark (ipad/screens.yaml): screens for a
    person to look at, in e2e-ipad, which the report job prints. Not filmed, compared or counted in the test's result."""
    devices = json.loads(
        subprocess.run(["xcrun", "simctl", "list", "devices", "available", "-j"], capture_output=True, text=True).stdout
    )
    ipads = [
        d
        for r in sorted(devices["devices"], reverse=True)
        if "iOS" in r
        for d in devices["devices"][r]
        if d["name"].startswith("iPad")
    ]
    if not ipads:
        print("(no iPad simulator here)", flush=True)
        return 0
    udid = next((d["udid"] for d in ipads if d["name"].startswith("iPad Pro 13")), ipads[0]["udid"])
    sh("xcrun", "simctl", "shutdown", "all")  # the iPhone, so that "booted" and Maestro mean the iPad
    sh("xcrun", "simctl", "boot", udid)
    sh("xcrun", "simctl", "bootstatus", udid, "-b", timeout=600)
    install("iphone", app)
    out = Path("e2e-ipad")
    shutil.rmtree(out, ignore_errors=True)
    # Just booted, on a runner the iPhone's test has kept busy, the iPad took over Maestro's 2 minutes to start its
    # driver, and once lost it as the app started: more time, and each look once more when it fails
    os.environ["MAESTRO_DRIVER_STARTUP_TIMEOUT"] = "300000"

    def look_at(look):
        sh("xcrun", "simctl", "ui", udid, "appearance", look)
        flags = ["-e", f"INTERNET={INTERNET['iphone']}", "-e", f"LOOK={look}", "--test-output-dir", str(out / look)]
        return sh("maestro", "test", *flags, str(E2E / "ipad" / "screens.yaml"), timeout=1800).returncode == 0

    # Both looks before either again, so a light one tried twice doesn't leave the dark one no time. A later try's
    # screens sort after the first's, so they're the ones shown.
    for look in [look for look in ("light", "dark") if not look_at(look)]:
        look_at(look)
    return 0


# The report job's checks


def load(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def pngs(folder):
    """The PNGs under FOLDER, a part's later tries after its first, and whether Maestro filed the test's own screens
    in takeScreenshot folders, as it does with --test-output-dir, apart from its own of a failure"""
    found = sorted(folder.rglob("*.png"), key=lambda p: ("again" in p.relative_to(folder).as_posix(), str(p)))
    return found, any("takeScreenshot" in p.parts for p in found)


def screens(folder):
    """Each screen the test took, by name. A part tried again took its screens again: those win."""
    found, filed = pngs(folder)
    return {
        png.stem: png
        for png in found
        if SHOT.fullmatch(png.name) and (not filed or "takeScreenshot" in png.relative_to(folder).parts)
    }


def size_of(png):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0"]
        + [str(png)],
        capture_output=True,
        text=True,
    ).stdout.split(",")
    try:
        return int(out[0]), int(out[1])
    except (ValueError, IndexError):
        return 0, 0


def frame_off(seen, shot, width, rows, top):
    """How far a video's frame is off a screen, in %, both gray, between the status bar (or, in a video's first
    seconds, its title) and the captions"""
    if len(seen) != width * rows or len(shot) != width * rows:
        return 100.0
    first, last = width * int(rows * top), width * int(rows * 0.82)
    return round(sum(abs(a - b) for a, b in zip(seen[first:last], shot[first:last])) * 100 / (255 * (last - first)), 1)


def check_video(platform, videos, shots, times):
    """What's wrong with the phone's video, if anything: none made, not as long as its recording, or not showing the
    screens the test took when it took them. Two screens of lists differ by only a few %, so a frame is the screen
    taken then only if no other screen the test took is clearly nearer it."""
    mp4, problem = videos / f"{platform}.mp4", videos / f"{platform}.problem"
    if problem.exists():
        return {"problems": [problem.read_text(encoding="utf-8").strip()]}
    if not mp4.exists():
        return {"problems": ["no video was made"] if shots else []}
    timing = load(videos / f"{platform}.timing")
    if not timing:
        return {"problems": ["the video maker didn't say where the video begins"]}
    problems, length = [], drive.ffprobe_seconds(mp4)
    # A long iPhone video can come out seconds longer than its frames, with every screen on time: the screens' times
    # below show whether that matters. Seconds shorter, it lost its end, which they can't show.
    over = length - timing["length"]
    if over < -max(2, timing["length"] / 500) or over > max(10, timing["length"] / 50):
        problems.append(f"it's {drive.clock(length)} long, where its recording makes {drive.clock(timing['length'])}")
    width, rows = 48, 104
    grays = {name: drive.gray(png, None, width, rows) for name, png in shots.items()}
    checked, off = 0, []
    for name, (start, end) in sorted(times.items(), key=lambda kv: kv[1][0]):
        t = start - timing["began"] - timing["cut"]
        if name not in grays or t < 0 or t > length - 0.2:
            continue
        top = 0.22 if t < 8.5 else 0.06  # the video's title is at its top for its first 8 seconds
        frames = [
            drive.gray(mp4, min(max(m, 0), length - 0.05), width, rows)
            for m in (t - 0.5, t, t + (end - start) / 2, t + end - start, t + end - start + 0.5)
        ]
        own, seen = min(((frame_off(f, grays[name], width, rows, top), f) for f in frames), key=lambda x: x[0])
        other, nearer = min(
            ((frame_off(seen, g, width, rows, top), k) for k, g in grays.items() if k != name), default=(100.0, "")
        )
        checked += 1
        if own > SAME:
            off.append(f"{name} at {drive.clock(t)}, {own}% off")
        elif other + CLOSER < own:
            off.append(f"{name} at {drive.clock(t)}, nearer {nearer} ({other}% off, to its {own}%)")
    print(f"{platform}: {checked - len(off)} of the {checked} screens are on screen in the video when they were taken")
    if off:
        print("  not: " + "; ".join(off))
    if checked and len(off) > max(2, checked // 4):
        problems.append(f"{len(off)} of the {checked} screens the test took aren't in the video when they were taken")
    return {"problems": problems, "checked": checked, "off": off}


def changed_share(old, new):
    """How much of a screen changed since the last run, in % of it below the status bar; None if its size did"""
    (ow, oh), (nw, nh) = size_of(old), size_of(new)
    if not (ow and oh and nw and nh) or abs(oh / ow - nh / nw) > 0.02:
        return None
    rows = round(WIDE * nh / nw)
    a, b = drive.gray(old, None, WIDE, rows), drive.gray(new, None, WIDE, rows)
    first = WIDE * int(rows * 0.06)
    if len(a) != len(b) or len(a) <= first:
        return None
    changed = sum(abs(x - y) > 40 for x, y in zip(a[first:], b[first:]))
    return round(changed * 100 / (len(a) - first), 2)


def sheet(rows, path):
    """The screens that changed, each before, after and what changed (where they differ, on white), one under another"""
    work = path.parent / f"{path.stem}-rows"
    work.mkdir(parents=True, exist_ok=True)
    made = []
    for i, (name, old, new) in enumerate(rows[:12]):
        w, h = size_of(new)
        if not (w and h):  # a screenshot that can't be read can't be drawn; it's still listed as changed
            continue
        tall = round(WIDE * h / w / 2) * 2
        label = (
            f",pad=iw:ih+30:0:30:white,drawtext=fontfile={FONT}:text='{name}\\:  before, after, what changed'"
            ":x=10:y=8:fontsize=16:fontcolor=black"
            if Path(FONT).exists()
            else ""
        )
        graph = (
            f"[0]scale={WIDE}:{tall},format=rgb24[a];[1]scale={WIDE}:{tall},format=rgb24,split[b][c];"
            f"[a]split[d][e];[e][c]blend=all_mode=difference,negate[f];[d][b][f]hstack=3{label}"
        )
        out = work / f"{i:02d}.png"
        sh("ffmpeg", "-v", "error", "-y", "-i", str(old), "-i", str(new), "-filter_complex", graph, str(out))
        if out.exists():
            made.append(out)
    if len(made) > 1:
        inputs = [x for m in made for x in ("-i", str(m))]
        sh("ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", f"vstack=inputs={len(made)}", str(path))
    elif made:
        shutil.copy(made[0], path)
    shutil.rmtree(work, ignore_errors=True)
    return path.name if path.exists() else ""


def report(folder, videos, baseline, out):
    """Each phone's results, video checks and screens compared with the last run's, in OUT/report.json; this run's
    screens then go into BASELINE, for the next run"""
    out.mkdir(parents=True, exist_ok=True)
    data = {}
    for platform in PHONES:
        here = folder / f"{platform}-screens"
        results, shots = load(here / "results.json"), screens(here)
        entry = {"ran": bool(results.get("parts")), "parts": results.get("parts", [])}
        entry.update(recording=results.get("recording", ""), filmed_again=results.get("filmed_again", False))
        entry["offline"] = results.get("offline", 0)
        entry["video"] = check_video(platform, videos, shots, results.get("shots", {}))
        before = baseline / platform
        changed, new = [], []
        for name, png in sorted(shots.items()):
            old = before / f"{name}.png"
            if name in MOVING or name.startswith(MOVES):
                continue
            if not old.exists():
                new.append(name)
                continue
            share = changed_share(old, png)
            if share is None or share >= CHANGED:
                changed.append({"name": name, "share": share, "old": old, "new": png})
        print(f"{platform}: {len(shots)} screens, {len(changed)} look different from the last run's, {len(new)} new")
        entry["changes"] = [{"name": c["name"], "share": c["share"]} for c in changed]
        entry["new"] = new
        entry["compared"] = before.is_dir()
        rows = [(c["name"], c["old"], c["new"]) for c in changed]
        entry["sheet"] = sheet(rows, out / f"{platform}-changes.png") if rows else ""
        before.mkdir(parents=True, exist_ok=True)
        for name, png in shots.items():
            sh("ffmpeg", "-v", "error", "-y", "-i", str(png), "-vf", "scale=400:-2", str(before / f"{name}.png"))
        data[platform] = entry
    (out / "report.json").write_text(json.dumps(data, indent=1), encoding="utf-8")


def failed_screens(folder):
    """The screen each part showed when it last failed, by part: Maestro's own screenshot, in the part's folder but
    outside takeScreenshot, where the test's own go"""
    (every, filed), names, found = pngs(folder), set(parts()), {}
    for png in every:
        where = png.relative_to(folder).parts[:-1]
        if "takeScreenshot" in where or (not filed and SHOT.fullmatch(png.name)):
            continue
        # Each part's folder is named for it, with -2 and so on after it when the name is taken
        part = next((d for d in (re.sub(r"-\d+$", "", d) for d in reversed(where)) if d in names), None)
        if part:
            found[part] = png
    return found


def show(folder, names):
    """The named screens of each phone in the log, then the screen of each part that failed, when it last failed, as
    PNGs at about 2x: each in base64 on the one line after "== screenshot PLATFORM/NAME.png" (failed-PART.png for a
    part's failure). An agent in a cloud session can read a job's log, its last 5,000 lines, but can't download its
    artifacts."""
    with tempfile.TemporaryDirectory() as work:
        small = Path(work) / "small.png"

        def put(name, png):
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(png), "-vf", "scale='min(800,iw)':-2", str(small)])
            if small.exists():
                print(f"== screenshot {name}.png\n{base64.b64encode(small.read_bytes()).decode()}\n== end", flush=True)
                small.unlink()

        for platform in PHONES:
            here = folder / f"{platform}-screens"
            shots = screens(here)
            for name in names:
                if name in shots:
                    put(f"{platform}/{name}", shots[name])
                else:
                    print(f"(no {platform} screen named {name})")
            failed = {p["name"] for p in load(here / "results.json").get("parts", []) if not p.get("ok")}
            for part, png in failed_screens(here).items():
                if part in failed:
                    put(f"{platform}/failed-{part}", png)
        for name, png in sorted(screens(folder / "ipad-screens").items()):
            put(f"ipad/{name}", png)


def link(text, url):
    return f"[{text}]({url})" if url else text


def few(names):
    return ", ".join(names[:8]) + (", …" if len(names) > 8 else "")


def summary(out):
    """The run page's summary, from OUT/report.json, with the links the workflow passes in its environment"""
    data = load(out / "report.json")
    env = os.environ.get
    rows = {"Test": [], "Video": [], "Screens": [], "Build to try": []}
    builds = {"iphone": "tinfoil-kit-iphone-simulator.zip", "android": "tinfoil-kit-android.apk"}
    notes, broken, passed = [], [], True
    for platform, phone in PHONES.items():
        e = data.get(platform) or {}
        key = platform.upper()
        results = e.get("parts", [])
        failed = [p for p in results if not p["ok"] and not (p.get("again") or {}).get("ok")]
        again = [p for p in results if not p["ok"] and (p.get("again") or {}).get("ok")]
        if not e.get("ran"):
            passed = False
            rows["Test"].append("Didn't run: see its job")
        elif failed:
            passed = False
            rows["Test"].append(f"**Failed**: {', '.join(PARTS.get(p['name'], p['name']) for p in failed)}")
        else:
            rows["Test"].append(
                f"Passed: all {len(results)} parts" + (f", {len(again)} on a second try" if again else "")
            )
        for p in failed:
            second = (p.get("again") or {}).get("error") or ""
            if p.get("late"):
                then = " There was no time left to try it again."
            else:
                then = f" Again on a fresh install: {second}" if second and second != p["error"] else " The same again."
            notes.append(f"- {phone}, {PARTS.get(p['name'], p['name'])}: {p['error']}{then}")
        if e.get("offline"):
            notes.append(f"- {phone}'s Wi-Fi wasn't online {e['offline']} times the test checked, so downloads waited.")
        for p in again:
            notes.append(
                f"- {phone}, {PARTS.get(p['name'], p['name'])}, passed on a second try. The first: {p['error']}"
            )
        video = e.get("video") or {}
        mp4 = Path("tests/work/video") / f"{platform}.mp4"
        length = f", {drive.clock(drive.ffprobe_seconds(mp4))}" if mp4.exists() else ""
        rows["Video"].append(link(f"{platform}.mp4", env(f"{key}_VIDEO")) + length if env(f"{key}_VIDEO") else "None")
        for problem in video.get("problems", []) + ([f"its recording: {e['recording']}"] if e.get("recording") else []):
            broken.append(f"- {phone}'s video: {problem}.")
        if e.get("filmed_again"):
            notes.append(f"- {phone}'s first recording broke, so the test ran again to film it.")
        changes, new = [c["name"] for c in e.get("changes", [])], e.get("new", [])
        if not e.get("ran"):
            cell = ""
        elif not e.get("compared"):
            cell = "Nothing to compare with yet: the next run compares with these"
        else:
            cell = (
                f"{len(changes)} look different from the last run's ({few(changes)}): "
                + link("before and after", env(f"{key}_CHANGES"))
                if changes
                else "The same as the last run's"
            ) + (f"; {len(new)} new ({few(new)})" if new else "")
        rows["Screens"].append(cell)
        rows["Build to try"].append(link(builds[platform], env(f"{key}_BUILD")) if env(f"{key}_BUILD") else "None")
    passed = passed and not broken
    lines = [
        f"## Phone app test: {'passed' if passed else 'failed'}",
        "",
        "| | iPhone | Android |",
        "| --- | --- | --- |",
    ]
    lines += [f"| {name} | {' | '.join(cells)} |" for name, cells in rows.items()]
    lines.append("")
    if broken:
        lines += ["Broken videos, which fail the run:", "", *broken, ""]
    if notes:
        lines += [*notes, ""]
    lines += [
        "The videos show each phone's screen while the test ran, captioned with what it was doing; they play in "
        "QuickTime or a browser. The books are short test books, the kit at home a stand-in the test serves, the map "
        "a real piece of Protomaps' world map, and the directions a made-up town's roads.",
        "",
        "To try a build, which uses the real internet: unzip the iPhone one and drag TinfoilKit.app onto a simulator "
        "on a Mac; open the Android one on a phone to install it. For the testing menu, tap the numbers on the card "
        "atop Settings seven times.",
        "",
    ]
    for platform, phone in PHONES.items():
        chapters = Path("tests/work/video") / f"{platform}.chapters"
        if chapters.exists() and chapters.read_text(encoding="utf-8").strip():
            text = chapters.read_text(encoding="utf-8").rstrip()
            lines += [f"<details><summary>The {phone} video's chapters</summary>", "", "```", text, "```", "</details>"]
            lines.append("")
    print("\n".join(lines))
    return 1 if broken else 0


if __name__ == "__main__":
    args = sys.argv[1:]
    if args[:1] == ["run"] and len(args) == 3 and args[1] in PHONES:
        sys.exit(run(args[1], args[2]))
    if args[:1] == ["maestro"] and len(args) == 5 and args[1] in PHONES and args[3] == "--test-output-dir":
        sys.exit(maestro(args[1], args[2], Path(args[4])))
    if args[:1] == ["report"] and len(args) == 5:
        report(*map(Path, args[1:]))
        sys.exit(0)
    if args[:1] == ["summary"] and len(args) == 2:
        sys.exit(summary(Path(args[1])))
    if args[:1] == ["ipad"] and len(args) == 2:
        sys.exit(ipad(args[1]))
    if args[:1] == ["show"] and len(args) == 3:
        show(Path(args[1]), args[2].split())
        sys.exit(0)
    sys.exit(__doc__)
