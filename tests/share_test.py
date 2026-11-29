"""Home network sharing test: the gate in front of the kit's servers (the kit's own program's), ./kit share and
./kit autostart, and the launcher with sharing on. Stand-in servers play the library and the AI. The QR code, the
access codes and Windows' Startup entry are checked in the program's own tests (tools/tinfoilkit/kit_test.go).
Needs python3 and the program (tools/tinfoilkit/build.sh builds it), so it runs in the quick gate and in cloud sessions.
usage: python3 tests/share_test.py
"""

import base64
import hashlib
import hmac
import http.client
import http.server
import json
import os
import platform
import re
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

TESTS = Path(__file__).resolve().parent
ROOT = TESTS.parent
PLAT = {("Linux", "x86_64"): "linux-x64", ("Darwin", "arm64"): "macos-arm64"}.get(
    (platform.system(), platform.machine())
)
PROGRAM = ROOT / "kit" / "tools" / f"tinfoilkit-{PLAT}"  # the kit's own program for this computer
if not PLAT or not PROGRAM.exists():
    sys.exit("The tests need the kit's program for this computer: tools/tinfoilkit/build.sh builds it")
TRIES = 10  # wrong codes the gate takes from one address before that address waits (tries in gate.go)
fails = 0


def check(name, ok, detail=""):
    global fails
    print(("PASS  " if ok else "FAIL  ") + name + (f": {detail}" if detail and not ok else ""))
    fails += 0 if ok else 1


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def listening(port):
    """Waits up to 10 seconds for something to listen on port."""
    end = time.time() + 10
    while time.time() < end:
        try:
            socket.create_connection(("127.0.0.1", port), timeout=1).close()
            return True
        except OSError:
            time.sleep(0.1)
    return False


def der(data, at):
    """The DER element at index at: its tag, and where its contents start and it ends."""
    tag, size, start = data[at], data[at + 1], at + 2
    if size & 0x80:
        size, start = int.from_bytes(data[start : start + (size & 0x7F)], "big"), start + (size & 0x7F)
    return tag, start, start + size


def tls_key(port, body=None, headers=None):
    """Asks the gate on port over TLS, as the phone app does, trusting whatever key it shows. Gives the fingerprint of
    that key (the SHA-256 of the certificate's SubjectPublicKeyInfo, as the QR code's pin= has it), the status and
    the answer."""
    tls = ssl.create_default_context()
    tls.check_hostname, tls.verify_mode = False, ssl.CERT_NONE
    c = http.client.HTTPSConnection("127.0.0.1", port, timeout=20, context=tls)
    c.request("POST" if body else "GET", "/_kit/join" if body else "/ai/v1/models", body=body, headers=headers or {})
    r = c.getresponse()
    answer = r.read()
    cert = c.sock.getpeercert(binary_form=True)
    c.close()
    _, at, end = der(cert, der(cert, 0)[1])  # the part of the certificate its signature covers
    fields = []
    while at < end:
        fields.append((at, der(cert, at)))
        at = fields[-1][1][2]
    if fields[0][1][0] == 0xA0:  # its version
        fields = fields[1:]
    at, (_, _, end) = fields[5]  # after the serial number, signature, issuer, dates and subject
    pin = base64.urlsafe_b64encode(hashlib.sha256(cert[at:end]).digest()).rstrip(b"=").decode()
    return pin, r.status, answer


def save_access(kit, access):
    """Gives the kit an access code, where ./kit share keeps it."""
    f = kit / "data" / ".kit" / "share.json"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(access))
    return f


def pretty(code):
    """An access code as the kit shows it: digits in fours."""
    return " ".join(code[i : i + 4] for i in range(0, len(code), 4)) if code.isdigit() else code


def banner_port(kit, port):
    """The gate's port in what ./kit share and the launcher print, looking for the gate from port up."""
    p = subprocess.run(
        [str(PROGRAM), "banner", "--root", str(kit), "--port", str(port)],
        capture_output=True,
        text=True,
        env={**os.environ, "KIT_LAN_IP": "192.168.1.20"},
        timeout=30,
    )
    m = re.search(r"http://192\.168\.1\.20:(\d+)", p.stdout)
    return int(m.group(1)) if m else 0


# ----------------------------------------------------------------------------- the gate
class Upstream(http.server.BaseHTTPRequestHandler):
    """Plays the library (the kit page at /) and the AI (/v1/..., an answer streamed in two parts)."""

    protocol_version = "HTTP/1.1"
    seen = []

    def do_GET(self):
        Upstream.seen.append((self.server.server_address[1], self.command, self.path, dict(self.headers)))
        if self.path.startswith("/v1/chat/completions") or self.command == "POST":
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            for part in (b"data: one\n\n", b"data: two\n\n"):
                self.wfile.write(b"%x\r\n%s\r\n" % (len(part), part))
                self.wfile.flush()
                time.sleep(1)
            self.wfile.write(b"0\r\n\r\n")
            return
        if self.path.split("?")[0] == "/":
            body = b"<!doctype html><html><head><title>Tinfoil Kit</title></head><body>the kit page</body></html>"
            ctype = "text/html"
        elif self.path.startswith(("/v1/models", "/props")):
            body, ctype = b'{"data": [{"id": "Tiny"}]}', "application/json"
        else:
            body, ctype = f"path {self.path}".encode(), "text/plain"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("ETag", '"v1"')
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    do_POST = do_HEAD = do_GET

    def log_message(self, *a):
        pass


def start(server):
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


work = Path(tempfile.mkdtemp(prefix="share-test-"))
running = []  # what this test starts, each in its own process group, so it can stop each with what that started
try:
    kit = work / "kit"
    (kit / "data" / ".kit").mkdir(parents=True)
    lib = start(http.server.ThreadingHTTPServer(("127.0.0.1", 0), Upstream))
    ai = start(http.server.ThreadingHTTPServer(("127.0.0.1", 0), Upstream))
    lib_port, ai_port, dead, nport, gport = (
        lib.server_address[1],
        ai.server_address[1],
        free_port(),
        free_port(),
        free_port(),
    )
    running.append(
        subprocess.Popen(
            [str(PROGRAM), "data", "--data", str(kit / "data"), "--port", str(nport), "--library", str(lib_port)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
    )
    save_access(kit, {"code": "48217736", "key": "ab" * 32})
    gate = subprocess.Popen(
        [
            str(PROGRAM),
            "gate",
            "--root",
            str(kit),
            "--port",
            str(gport),
            "--library",
            str(lib_port),
            "--ai",
            str(ai_port),
            "--data",
            str(nport),
            "--tiles",
            str(lib_port),
            "--routing",
            str(dead),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        env={**os.environ, "KIT_LAN_IP": "192.168.1.20"},  # this computer's address on the home network
        start_new_session=True,
    )
    running.append(gate)
    check("the gate and the notes server start", listening(nport) and listening(gport))

    def req(method, path, body=None, headers=None, read=True):
        c = http.client.HTTPConnection("127.0.0.1", gport, timeout=20)
        c.request(method, path, body=body, headers=headers or {})
        r = c.getresponse()
        data = r.read() if read else None
        if read:
            c.close()
        return r, data, c

    r, data, _ = req("GET", "/", headers={"Accept": "text/html"})
    check(
        "gate: without the code, the kit page is the access code page",
        r.status == 401 and b"Access code" in data and b"the kit page" not in data,
        f"{r.status}",
    )
    r, data, _ = req("GET", "/ai/v1/models")
    check("gate: without the code, the AI says the code is needed", r.status == 401 and b"access code" in data)
    r, data, _ = req("GET", "/catalog/v2/entries", headers={"Accept": "text/html"})
    check(
        "gate: a deep link comes back to itself after the code",
        r.status == 401 and b'value="/catalog/v2/entries"' in data,
    )

    form = {"Content-Type": "application/x-www-form-urlencoded"}
    r, data, _ = req("POST", "/_kit/login", b"code=11112222&next=/", form)
    check(
        "gate: a wrong code is turned away",
        r.status == 401 and b"didn&#x27;t work" in data,
        f"{r.status} {data[-400:]}",
    )
    r, data, _ = req("POST", "/_kit/login", b"code=11112222&pad=" + b"x" * 70000, form)
    check("gate: more than a form's worth before the code is turned away", r.status == 413, f"{r.status}")
    r, data, _ = req("POST", "/_kit/login", b"code=48217736&next=/%09/evil.example/", form)
    check(
        "gate: a tab can't turn where a device goes next into another website",
        r.status == 303 and r.getheader("Location") == "/",
        f"{r.status} {r.getheader('Location')!r}",
    )
    r, data, _ = req("POST", "/_kit/login", b"code=4821+7736&next=//evil.example/", form)
    cookie = (r.getheader("Set-Cookie") or "").split(";")[0]
    check(
        "gate: the right code (typed with a space) lets the device in, and never sends it elsewhere",
        r.status == 303
        and r.getheader("Location") == "/"
        and cookie.startswith("tinfoilkit=")
        and "HttpOnly" in r.getheader("Set-Cookie")
        and "SameSite=Lax" in r.getheader("Set-Cookie"),
        f"{r.status} {r.getheader('Location')} {r.getheader('Set-Cookie')}",
    )
    signed = {"Cookie": "other=1; " + cookie, "Accept-Encoding": "gzip", "If-None-Match": '"v1"'}
    devices = json.loads((kit / "data" / ".kit" / "share.json").read_text()).get("devices", [])
    check(
        "gate: the device gets a key of its own, which share.json keeps only as its SHA-256",
        cookie.startswith("tinfoilkit=tk_")
        and len(devices) == 2  # with the one that came in just before
        and devices[-1]["name"] == "A browser"
        and devices[-1]["key"] == hashlib.sha256(cookie.split("=", 1)[1].encode()).hexdigest()
        and cookie.split("=", 1)[1] not in (kit / "data" / ".kit" / "share.json").read_text(),
        f"{cookie} {devices}",
    )
    legacy = hmac.new(bytes.fromhex("ab" * 32), b"48217736", hashlib.sha256).hexdigest()
    r, data, _ = req(
        "GET", "/", headers={"Cookie": "tinfoilkit=" + legacy, "User-Agent": "Mozilla/5.0 (iPhone) Safari/604.1"}
    )
    upgraded = (r.getheader("Set-Cookie") or "").split(";")[0]
    check(
        "gate: a device with the cookie from before stays in, and gets a key of its own with the kit page",
        r.status == 200 and upgraded.startswith("tinfoilkit=tk_") and upgraded != cookie,
        f"{r.status} {upgraded}",
    )
    r, data, _ = req(
        "POST",
        "/_kit/join",
        json.dumps({"code": "48217736", "name": "Pat's iPhone"}),
        {"Content-Type": "application/json"},
    )
    app = json.loads(data or b"{}").get("key", "")
    r2, data2, _ = req("GET", "/ai/v1/models", headers={"Authorization": "Bearer " + app})
    names = [d["name"] for d in json.loads((kit / "data" / ".kit" / "share.json").read_text())["devices"]]
    check(
        "gate: the phone app joins with the code and its name, and sends its key",
        r.status == 200 and app.startswith("tk_") and r2.status == 200 and names[-1] == "Pat's iPhone",
        f"{r.status} {data} {r2.status} {names}",
    )
    r, data, _ = req("GET", "/ai/v1/models", headers={"Authorization": "Bearer tk_" + "x" * 43})
    check("gate: a key the kit doesn't know is turned away", r.status == 401, str(r.status))
    kit_key, status, answer = tls_key(
        gport, json.dumps({"code": "48217736", "name": "Sam's Android"}), {"Content-Type": "application/json"}
    )
    key = json.loads(answer or b"{}").get("key", "")
    kit_key2, status2, answer2 = tls_key(gport, headers={"Authorization": "Bearer " + key})
    check(
        "gate: the phone app joins and asks over TLS on the same port, and the kit keeps its key in share.json",
        status == 200
        and key.startswith("tk_")
        and status2 == 200
        and b"Tiny" in answer2
        and len(kit_key) == 43
        and kit_key2 == kit_key
        and json.loads((kit / "data" / ".kit" / "share.json").read_text()).get("tls"),
        f"{status} {answer} {status2} {kit_key} {kit_key2}",
    )

    Upstream.seen.clear()
    r, data, _ = req("GET", "/?model=Tiny", headers=signed)
    gate_info = data.split(b"window.KIT_GATE = ")[1].split(b";</script>")[0] if b"KIT_GATE" in data else b"{}"
    info = json.loads(gate_info)
    check(
        "gate: the kit page comes through, told it's shared, with the address, the code, and that it can't edit",
        r.status == 200
        and data.startswith(b"<!doctype html><html><head><script>window.KIT_GATE")
        and b"the kit page" in data
        and info == {"address": f"http://192.168.1.20:{gport}", "code": "4821 7736", "edits": False},
        data[:120],
    )
    up = Upstream.seen[-1][3] if Upstream.seen else {}
    lower = {k.lower(): v for k, v in up.items()}
    check(
        "gate: the library gets a fresh page, and never the cookie",
        r.getheader("Cache-Control") == "no-store"
        and r.getheader("ETag") is None
        and "cookie" not in lower
        and "if-none-match" not in lower
        and "accept-encoding" not in lower
        and lower.get("host") == f"127.0.0.1:{lib_port}",
        str(up),
    )
    r, data, _ = req("GET", "/", headers={"Host": "evil.example.com:8000", "Accept": "text/html"})
    check(
        "gate: a name a website elsewhere could point here is turned away (DNS rebinding)",
        r.status == 403 and b"doesn't answer to that name" in data,
        f"{r.status} {data}",
    )
    r, data, _ = req("GET", "/ai/v1/models", headers={**signed, "Host": "kit.example.com"})
    check("gate: ...even with the cookie", r.status == 403)
    hosts = ("192.168.1.20:8000", "homeserver.local:8000", "homeserver:8000", "localhost:8000", "kit.lan", "[::1]:8000")
    codes = [req("GET", "/ai/v1/models", headers={**signed, "Host": h})[0].status for h in hosts]
    check("gate: an address, a bare name and a .local or .lan name all work", codes == [200] * len(hosts), str(codes))
    shown = []
    for h in ("192.168.1.31:8000", "homeserver.local:8000"):
        page = req("GET", "/", headers={**signed, "Host": h})[1]
        shown.append(json.loads(page.split(b"window.KIT_GATE = ")[1].split(b";</script>")[0])["address"])
    check(
        "gate: the page passes on the address a device used, or for a name, the address every phone can open",
        shown == ["http://192.168.1.31:8000", f"http://192.168.1.20:{gport}"],
        str(shown),
    )
    r, data, _ = req("HEAD", "/catalog", headers=signed)
    check("gate: HEAD has headers and no body", r.status == 200 and data == b"" and r.getheader("Content-Length"))

    r, data, _ = req("GET", "/ai/v1/models", headers=signed)
    check(
        "gate: /ai/ goes to the AI",
        r.status == 200
        and b"Tiny" in data
        and Upstream.seen[-1][0] == ai_port
        and Upstream.seen[-1][2] == "/v1/models",
        str(Upstream.seen[-1][:3]),
    )
    check(
        "gate: the servers' own permission for other websites is dropped",
        r.getheader("Access-Control-Allow-Origin") is None,
    )
    r, data, _ = req("GET", "/props", headers=signed)
    check(
        "gate: the AI chat page's API at the root goes to the AI too",
        r.status == 200 and Upstream.seen[-1][0] == ai_port,
    )
    n = len(Upstream.seen)
    answers = [
        req(m, p, b"{}" if m == "POST" else None, signed)[:2]
        for m, p in (
            ("GET", "/ai/tools"),
            ("POST", "/ai/tools"),
            ("GET", "/ai//%74ools/"),
            ("GET", "/v1/../tools"),
            ("GET", "/ai/cors-proxy?url=http://192.168.1.1/"),
        )
    ]
    check(
        "gate: llama-server's tools and web proxy stay off for the network, however they're spelled",
        all(r.status == 403 and b"feature_disabled" in d for r, d in answers) and len(Upstream.seen) == n,
        str([(r.status, d[:40]) for r, d in answers]),
    )
    # A browser sends its next request on the same connection: what the gate didn't read mustn't become part of it.
    c = http.client.HTTPConnection("127.0.0.1", gport, timeout=20)
    seq = []
    for path, hdrs in (
        ("/ai/tools", signed),
        ("/ai/v1/models", signed),
        ("/ai/v1/chat/completions", {}),
        ("/ai/v1/models", signed),
    ):
        c.request(
            "POST" if "models" not in path else "GET",
            path,
            body=b'{"messages": []}' if "models" not in path else None,
            headers=hdrs,
        )
        r = c.getresponse()
        r.read()
        seq.append(r.status)
    c.close()
    check(
        "gate: a request answered without reading its body doesn't spoil the next one on the connection",
        seq == [403, 200, 401, 200],
        str(seq),
    )
    r, data, _ = req("GET", "/ai", headers=signed)
    check("gate: /ai becomes /ai/", r.status == 303 and r.getheader("Location") == "/ai/")
    r, data, _ = req("GET", "/tiles/basemap/1/0/0.mvt?x=1", headers=signed)
    check("gate: /tiles/ goes to the map tiles", data == b"path /basemap/1/0/0.mvt?x=1", data)
    r, data, _ = req("GET", "/geocoder/api?q=x", headers=signed)
    check("gate: a server the kit doesn't have says so", r.status == 502 and b"isn't part of this kit" in data)
    r, data, _ = req("GET", "/routing/health", headers=signed)
    check("gate: a server that isn't up yet says so", r.status == 502 and b"isn't running yet" in data)
    (kit / "data" / "notes.txt").unlink(missing_ok=True)
    phone = {**signed, "Content-Type": "application/json", "Origin": f"http://192.168.1.20:{gport}"}
    note = json.dumps({"text": "Written on a phone", "version": ""}).encode()
    pin = json.dumps({"name": "Meeting place", "lat": 40.7, "lon": -74}).encode()
    r, data, _ = req("PUT", "/data/notes", note, phone)
    r2, data2, _ = req("PUT", "/data/places/pins/meet", pin, phone)
    r3, data3, _ = req("DELETE", "/data/places/pins/meet", headers=phone)
    r4, data4, _ = req("GET", "/data/places", headers=signed)
    check(
        "gate: a phone reads the notes and pins, and can't change them",
        [r.status, r2.status, r3.status, r4.status] == [403, 403, 403, 200]
        and b"let family edit" in data
        and not (kit / "data" / "notes.txt").exists()
        and json.loads(data4) == {"home": None, "pins": []},
        f"{r.status} {data} {r2.status} {r3.status} {data4}",
    )
    c = http.client.HTTPConnection("127.0.0.1", nport, timeout=20)
    c.request("PUT", "/notes", note, {"Content-Type": "application/json", "tinfoilkit-gate": "1"})
    r = c.getresponse()
    check("gate: ...and the notes server turns away a save the gate passed on, too", r.status == 403, str(r.status))
    c.close()
    (kit / "data" / "kit.json").write_text('{"settings": {"share_edits": true}}')
    r, data, _ = req("PUT", "/data/notes", note, phone)
    r2, data2, _ = req("PUT", "/data/places/pins/meet", pin, phone)
    r3, data3, _ = req("GET", "/", headers=signed)
    check(
        "gate: once the computer lets family edit, /data/ keeps a phone's notes and pins in the kit's data folder",
        r.status == 200
        and r2.status == 200
        and (kit / "data" / "notes.txt").read_text(encoding="utf-8") == "Written on a phone"
        and [p["name"] for p in json.loads(data2)["pins"]] == ["Meeting place"]
        and b'"edits": true' in data3,
        f"{r.status} {data} {r2.status} {data2}",
    )
    (kit / "data" / "kit.json").unlink()
    r, data, _ = req("GET", "/data/notes")
    check("gate: and only with the access code", r.status == 401, str(r.status))
    r, data, _ = req("GET", "/_kit/qr.svg", headers=signed)
    check(
        "gate: the QR code for the page",
        r.status == 200 and data.startswith(b"<svg") and r.getheader("Content-Type") == "image/svg+xml",
    )

    t0 = time.time()
    r, _, conn = req(
        "POST",
        "/ai/v1/chat/completions",
        b'{"stream": true}',
        {**signed, "Content-Type": "application/json"},
        read=False,
    )
    first = r.read1(100) if hasattr(r, "read1") else r.read(11)
    t_first = time.time() - t0
    rest = r.read()
    conn.close()
    check(
        "gate: the AI's answer streams through as it's written",
        first.startswith(b"data: one") and t_first < 0.8 and b"data: two" in first + rest,
        f"first part after {t_first:.1f}s",
    )

    r, data, _ = req("GET", f"/?code=48217736&pin={kit_key}&model=Tiny")
    check(
        "gate: the QR code's link lets the device in and tidies the address, the kit key's fingerprint too",
        r.status == 303
        and r.getheader("Location") == "/?model=Tiny"
        and "tinfoilkit=" in (r.getheader("Set-Cookie") or ""),
    )
    r, data, _ = req("GET", "/?code=11112222")
    check("gate: an old QR code says so", r.status == 401 and b"out of date" in data)
    r, data, _ = req("GET", "/ai/v1/models", headers={"Authorization": "Bearer 48217736"})
    check("gate: programs can use the access code as their API key", r.status == 200 and b"Tiny" in data)
    r, data, _ = req("GET", "/ai/v1/models", headers={"Authorization": "Bearer nope"})
    check("gate: a wrong API key is turned away", r.status == 401)

    f = save_access(kit, {"code": "55556666", "key": "cd" * 32})
    os.utime(f, (time.time() + 5, time.time() + 5))  # a new mtime, even on a coarse clock
    r, data, _ = req("GET", "/ai/v1/models", headers=signed)
    check("gate: a new access code signs every device out", r.status == 401)
    r, data, _ = req("POST", "/_kit/login", b"code=55556666", form)
    check("gate: the new code works", r.status == 303)

    f = save_access(kit, {"code": "55556666", "key": "cd" * 32, "wrong": 100})
    os.utime(f, (time.time() + 10, time.time() + 10))
    r, data, _ = req("POST", "/_kit/login", b"code=55556666", form)
    r2, data2, _ = req("GET", "/ai/v1/models", headers={"Authorization": "Bearer 55556666"})
    check(
        "gate: after 100 wrong codes in a row from anywhere, not even the right one works until the computer lets "
        "new devices in",
        r.status == 429 and b"stopped taking access codes" in data and r2.status == 429 and b'"locked": true' in data2,
        f"{r.status} {r2.status} {data2}",
    )
    f = save_access(kit, {"code": "55556666", "key": "cd" * 32})
    os.utime(f, (time.time() + 15, time.time() + 15))

    for _ in range(TRIES):
        req("POST", "/_kit/login", b"code=00000000", form)
    r, data, _ = req("POST", "/_kit/login", b"code=55556666", form)
    check(
        f"gate: after {TRIES} wrong codes, a device waits, even with the right one",
        r.status == 429 and b"Too many tries" in data,
    )

    check("./kit share finds the port the gate answers on, from share_port up", banner_port(kit, gport - 3) == gport)
    gate.terminate()
    gate.wait(timeout=10)
    check("...and that it's gone when the kit stops", banner_port(kit, gport - 3) == gport - 3)

    # ------------------------------------------------------------------------- ./kit share and ./kit autostart
    k2 = work / "kit2"  # its code in app/, as a release has it
    (k2 / "app" / "tools").mkdir(parents=True)
    for f in ("kit", "kit.json", "Open Tinfoil Kit.command"):
        shutil.copy(ROOT / "kit" / f, k2 / "app" / f)
    shutil.copy(PROGRAM, k2 / "app" / "tools")
    kit_line = ["bash", str(k2 / "app" / "kit")]
    mine = k2 / "data" / "kit.json"  # the person's kit.json, a copy of app/kit.json at first
    fake_bin = work / "bin"
    fake_bin.mkdir()
    calls = work / "calls.txt"
    for name in ("systemctl", "loginctl", "launchctl", "sudo"):  # record what would be asked of the system
        (fake_bin / name).write_text(
            f'#!/bin/sh\necho "{name} $*" >> "{calls}"\n'
            + ('[ "$*" = "show-user $(id -un) --property=Linger" ] && echo Linger=no\n' if name == "loginctl" else "")
            + "exit 0\n"
        )
        (fake_bin / name).chmod(0o755)
    env = {
        **os.environ,
        "PATH": f"{fake_bin}:{os.environ['PATH']}",
        "XDG_CONFIG_HOME": str(work / "config"),
        "KIT_LAN_IP": "192.168.1.20",
    }

    def kit_cmd(*args):
        p = subprocess.run([*kit_line, *args], capture_output=True, text=True, env=env, timeout=60)
        return p.returncode, p.stdout + p.stderr

    nets = work / "networks.txt"  # the networks this computer is on, as KIT_NETWORK tells the kit's program

    def kit_at(where, *args):  # ./kit on the network called where
        nets.write_text(f"192.168.1.20 {where}\n")
        p = subprocess.run(
            [*kit_line, *args], capture_output=True, text=True, env={**env, "KIT_NETWORK": str(nets)}, timeout=60
        )
        return p.returncode, p.stdout + p.stderr

    def networks():
        return json.loads((k2 / "data" / ".kit" / "share.json").read_text()).get("networks", [])

    before = (k2 / "app" / "kit.json").read_text()
    rc, out = kit_cmd("share")
    check("./kit share: off at first", rc == 0 and "Sharing is off" in out, out)
    rc, out = kit_cmd("share", "on", "--code", "2468-1357", "--qr")
    after = mine.read_text()
    changed = [(a, b) for a, b in zip(before.splitlines(), after.splitlines()) if a != b]
    check(
        "./kit share on: turns the setting on, and changes nothing else in kit.json",
        rc == 0 and changed == [('    "share_on_network": false,', '    "share_on_network": true,')],
        str(changed),
    )
    check(
        "./kit share on: shows the access code and the QR code",
        "Access code: 2468 1357" in out and "\033[30;47m" in out and "home network" in out,
        out,
    )
    check(
        "./kit share on: the access code lives in data/.kit, not kit.json, and app/kit.json is as it was",
        json.loads((k2 / "data" / ".kit" / "share.json").read_text())["code"] == "24681357"
        and "2468" not in after
        and (k2 / "app" / "kit.json").read_text() == before,
    )
    p = subprocess.run(
        " ".join(f'"{w}"' for w in kit_line) + " share --qr | head -1",
        shell=True,
        capture_output=True,
        text=True,
        env=env,
        timeout=60,
    )
    check(
        "./kit share | head -1: no traceback when the reader stops early",
        "Traceback" not in p.stderr and "panic" not in p.stderr and "goroutine" not in p.stderr,
        p.stderr,
    )
    rc, out = kit_cmd("share", "new-code")
    new = json.loads((k2 / "data" / ".kit" / "share.json").read_text())["code"]
    check(
        "./kit share new-code: a new random 8-digit code",
        rc == 0 and new != "24681357" and len(new) == 8 and pretty(new) in out,
        out,
    )
    rc, out = kit_cmd("share", "on", "--code", "123")
    check("./kit share: refuses a code that's too short", rc != 0 and "6 to 64" in out)
    before = mine.read_text()
    rc, out = kit_cmd("share", "edits", "on")
    changed = [(a, b) for a, b in zip(before.splitlines(), mine.read_text().splitlines()) if a != b]
    check(
        "./kit share edits on: family may change the notes and pins, and nothing else in kit.json changes",
        rc == 0 and changed == [('    "share_edits": false,', '    "share_edits": true,')] and "can change" in out,
        f"{changed} {out}",
    )
    rc, out = kit_cmd("share")
    check("./kit share: says family can change the notes and pins", "can change the notes and pins" in out, out)
    rc, out = kit_cmd("share", "edits")
    check("./kit share edits: asks for on or off", rc != 0 and "share edits on" in out, out)
    rc, out = kit_cmd("share", "edits", "off")
    check(
        "./kit share edits off", rc == 0 and '"share_edits": false' in mine.read_text() and "only this computer" in out
    )
    acc = json.loads((k2 / "data" / ".kit" / "share.json").read_text())
    when = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    acc["devices"] = [
        {"id": "a1b2c3", "name": "Safari on iPhone", "key": "0" * 64, "added": when, "seen": when},
        {"id": "d4e5f6", "name": "Chrome on Windows", "key": "1" * 64, "added": when, "seen": when},
    ]
    save_access(k2, acc)
    rc, out = kit_cmd("share")
    check(
        "./kit share: lists the phones and laptops that are in, with their IDs",
        rc == 0
        and re.search(r"a1b2c3 +Safari on iPhone +added today, last seen today", out)
        and "share remove ID" in out,
        out,
    )
    rc, out = kit_cmd("share", "remove", "a1b2c3")
    after = json.loads((k2 / "data" / ".kit" / "share.json").read_text())
    check(
        "./kit share remove ID: signs that one out, with a new code; the other stays in",
        rc == 0
        and "Removed Safari on iPhone" in out
        and [d["id"] for d in after["devices"]] == ["d4e5f6"]
        and after["code"] != acc["code"]
        and pretty(after["code"]) in out,
        out,
    )
    rc, out = kit_cmd("share", "remove", "nope")
    check(
        "./kit share remove: says when no device has that ID", rc != 0 and "No phone or laptop has the ID" in out, out
    )
    rc, out = kit_cmd("share", "remove")
    check("./kit share remove: asks for the ID", rc != 0 and "share remove ID" in out, out)
    save_access(k2, {**after, "wrong": 100})
    rc, out = kit_cmd("share")
    check("./kit share: says when the kit stopped taking codes", "stopped taking access codes" in out, out)
    rc, out = kit_cmd("share", "let-in")
    check(
        "./kit share let-in: codes work again",
        rc == 0
        and "can type the access code again" in out
        and json.loads((k2 / "data" / ".kit" / "share.json").read_text()).get("wrong", 0) == 0,
        out,
    )
    rc, out = kit_cmd("share", "new-code")
    check(
        "./kit share new-code: signs every device out",
        rc == 0 and not json.loads((k2 / "data" / ".kit" / "share.json").read_text()).get("devices"),
        out,
    )
    rc, out = kit_at("home", "share", "on")
    check(
        "./kit share on, when it's on already: remembers the network this computer is on",
        rc == 0 and "already on" in out and len(networks()) == 1,
        out,
    )
    rc, out = kit_at("cafe", "share")
    check(
        "./kit share, on another network: sharing is paused there, and shows no address or code",
        rc == 0 and "Sharing is paused" in out and "192.168.1.20" not in out and "Access code" not in out,
        out,
    )
    rc, out = kit_at("cafe", "share", "on")
    check(
        "./kit share on, there: shares on that network too",
        rc == 0 and "on for this network too" in out and "open http://192.168.1.20" in out and len(networks()) == 2,
        out,
    )
    rc, out = kit_at("home", "share")
    check("./kit share: ...and still at home", "open http://192.168.1.20" in out and "paused" not in out, out)
    kit_at("cafe", "share", "off")
    rc, out = kit_at("cafe", "share", "on")
    rc2, out2 = kit_at("home", "share")
    check(
        "./kit share on, after off: on the network this computer is on only",
        rc == 0 and len(networks()) == 1 and "Sharing is paused" in out2,
        out + out2,
    )
    rc, out = kit_cmd("share", "off")
    check("./kit share off", rc == 0 and '"share_on_network": false' in mine.read_text())

    if sys.platform.startswith("linux"):
        unit = work / "config" / "systemd" / "user" / "tinfoil-kit.service"
        rc, out = kit_cmd("autostart", "on")
        text = unit.read_text() if unit.exists() else ""
        log = calls.read_text() if calls.exists() else ""
        check(
            "./kit autostart on: a systemd user service that runs the launcher, started now and at boot",
            rc == 0
            and f'ExecStart=/bin/bash "{k2}/app/Open Tinfoil Kit.command" --no-browser' in text
            and "Restart=always" in text
            and "systemctl --user enable tinfoil-kit.service" in log
            and "systemctl --user restart tinfoil-kit.service" in log
            and "loginctl enable-linger" in log,
            out + log,
        )
        check("./kit autostart on: says when sharing is off", "Sharing is off" in out, out)
        rc, out = kit_cmd("autostart")
        check("./kit autostart: says it's on", rc == 0 and "starts when this computer starts" in out, out)
        calls.unlink()
        rc, out = kit_cmd("share", "on")
        check(
            "./kit share on: restarts the kit the computer started",
            "try-restart tinfoil-kit.service" in calls.read_text() and "restarted" in out,
            out,
        )
        calls.unlink()
        rc, out = kit_cmd("share", "on")
        check(
            "./kit share on, when it's on already: leaves the running kit be",
            rc == 0 and "already on" in out and not calls.exists(),
            out,
        )
        kit_at("home", "share", "on")
        rc, out = kit_at("cafe", "share")
        check(
            "./kit share: a home server (./kit autostart on) shares on whatever network it's on",
            "open http://192.168.1.20" in out and "paused" not in out,
            out,
        )
        other = unit.read_text().replace(str(k2), str(work / "elsewhere"))
        unit.write_text(other)
        rc, out = kit_cmd("autostart", "off")
        check(
            "./kit autostart off: leaves another kit's service alone",
            rc == 0 and unit.exists() and "another kit" in out,
            out,
        )
        unit.write_text(text)
        rc, out = kit_cmd("autostart", "off")
        check(
            "./kit autostart off: stops and removes the service",
            rc == 0 and not unit.exists() and "disable --now tinfoil-kit.service" in calls.read_text(),
            out,
        )

    # ------------------------------------------------------------------------- the launcher with sharing on
    fake = work / "fake-kiwix-serve"
    args_seen = work / "kiwix-args.txt"
    fake.write_text(f"""#!{sys.executable}
import http.server, sys
if "--port" not in sys.argv:
    sys.exit(0)
open({str(args_seen)!r}, "w").write(" ".join(sys.argv[1:]))
class Page(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = b"<!doctype html><html><head><title>Tinfoil Kit</title></head><body>library</body></html>"
        self.send_response(200); self.send_header("Content-Type", "text/html")
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a):
        pass
http.server.HTTPServer(("127.0.0.1", int(sys.argv[sys.argv.index("--port") + 1])), Page).serve_forever()
""")
    fake.chmod(0o755)
    (k2 / "downloads" / "library").mkdir(parents=True)
    (k2 / "downloads" / "library" / "book.zim").touch()
    lport, sport, dport = free_port(), free_port(), free_port()
    cfg = json.loads(mine.read_text())
    cfg["settings"].update(
        library_port=lport, ai_port=free_port(), data_port=dport, share_port=sport, share_on_network=True
    )
    mine.write_text(json.dumps(cfg, indent=2))
    save_access(k2, {"code": "13572468", "key": "ef" * 32})
    p = subprocess.Popen(
        ["bash", str(k2 / "app" / "Open Tinfoil Kit.command"), "--no-browser", "--no-maps"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        stdin=subprocess.DEVNULL,
        env={**env, "KIT_KIWIX_TOOLS_BIN": str(fake), "KIT_NETWORK": str(nets)},
        start_new_session=True,
    )
    nets.write_text("192.168.1.20 home\n127.0.0.1 home\n")  # this test reaches the gate at 127.0.0.1
    running.append(p)
    lines = []
    threading.Thread(target=lambda: [lines.append(x) for x in p.stdout], daemon=True).start()
    end = time.time() + 60
    while time.time() < end and not any("Keep this window open" in x for x in lines):
        time.sleep(0.2)
    out = "".join(lines)
    check(
        "launcher, sharing on: prints the home network address and the access code",
        f"On your home network: open http://192.168.1.20:{sport}" in out and "Access code: 1357 2468" in out,
        out,
    )
    check(
        "launcher, sharing on: a kit from before remembers the network it first shares on",
        len(networks()) == 1,
        str(networks()),
    )
    check(
        "launcher, sharing on: the library still listens on 127.0.0.1 only",
        args_seen.exists() and "--address 127.0.0.1" in args_seen.read_text(),
        args_seen.read_text() if args_seen.exists() else "",
    )
    gport = sport  # where req() asks
    r, data, _ = req("GET", "/?code=13572468")
    r2, data2, _ = req("GET", "/", headers={"Cookie": (r.getheader("Set-Cookie") or "").split(";")[0]})
    check(
        "launcher, sharing on: the gate asks for the code, then serves the library",
        r.status == 303 and r2.status == 200 and b"library" in data2 and b"KIT_GATE" in data2,
        data2[:200],
    )
    r3, data3, _ = req("GET", "/data/notes", headers={"Cookie": (r.getheader("Set-Cookie") or "").split(";")[0]})
    check(
        "launcher: starts the notes and pins server, which the page finds at its address and the gate at /data/",
        r3.status == 200 and json.loads(data3) == {"text": "", "version": ""} and f"&data={dport}" in out,
        f"{r3.status} {data3}",
    )

    def ask_notes(path, origin):
        c = http.client.HTTPConnection("127.0.0.1", dport, timeout=20)
        c.request("GET", path, headers={"Origin": origin})
        r = c.getresponse()
        body = r.read()
        c.close()
        return r.status, json.loads(body or b"{}")

    status, share = ask_notes("/share", f"http://127.0.0.1:{lport}")
    check(
        "launcher, sharing on: the kit page on this computer learns the address, the code and the QR code, for Share",
        status == 200
        and share.get("shared") is True
        and share.get("address") == f"http://192.168.1.20:{sport}"
        and share.get("code") == "1357 2468"
        and share.get("qr", "").startswith("<svg"),
        f"{status} {str(share)[:300]}",
    )
    check("launcher, sharing on: ...and no other web page does", ask_notes("/share", "http://evil.example")[0] == 403)
    check(
        "launcher, sharing on: ...and who's in, and that codes work",
        [d.get("name") for d in share.get("devices", [])] == ["A browser"] and share.get("locked") is False,
        str(share.get("devices")),
    )

    # ------------------------------------------------------------------------- turning sharing on and off as it runs
    page = f"http://127.0.0.1:{lport}"
    signed_in = {"Cookie": (r.getheader("Set-Cookie") or "").split(";")[0]}

    def put_share(body, origin=page):
        c = http.client.HTTPConnection("127.0.0.1", dport, timeout=60)
        c.request("PUT", "/share", json.dumps(body), {"Content-Type": "application/json", "Origin": origin})
        r = c.getresponse()
        answer = r.read()
        c.close()
        return r.status, json.loads(answer or b"{}")

    def gate_up():
        with socket.socket() as s:
            return s.connect_ex(("127.0.0.1", sport)) == 0

    def window_says(text, since):
        end = time.time() + 10
        while time.time() < end and text not in "".join(lines[since:]):
            time.sleep(0.1)
        return text in "".join(lines[since:])

    def setting():
        return json.loads(mine.read_text())["settings"]["share_on_network"]

    check("launcher: the kit page on this computer may turn sharing on and off", share.get("canChange") is True)
    r4, data4, _ = req("PUT", "/data/share", b'{"on": false}', {**signed_in, "Content-Type": "application/json"})
    check(
        "launcher: a device signed in through the gate can't change sharing",
        r4.status == 403 and gate_up() and setting() is True,
        f"{r4.status} {data4}",
    )
    check("launcher: ...nor can another web page", put_share({"on": False}, "http://evil.example")[0] == 403)
    kit_key = tls_key(sport)[0]
    seen = len(lines)
    status, answer = put_share({"on": False})
    check(
        "launcher: the kit page turns sharing off: the gate stops, the window and kit.json say so",
        status == 200
        and not answer.get("shared")
        and not gate_up()
        and window_says("Sharing is off now", seen)
        and setting() is False,
        f"{status} {answer}",
    )
    seen = len(lines)
    status, answer = put_share({"on": True})
    check(
        "launcher: ...and on again, at the same address and code",
        status == 200
        and answer.get("address") == f"http://192.168.1.20:{sport}"
        and answer.get("code") == "1357 2468"
        and gate_up()
        and window_says("Access code: 1357 2468", seen)
        and setting() is True,
        f"{status} {answer}",
    )
    r5, _, _ = req("GET", "/data/notes", headers=signed_in)
    check("launcher: devices signed in before stay signed in", r5.status == 200, str(r5.status))
    check("launcher: ...and phones that know the kit's key find the same one", tls_key(sport)[0] == kit_key)

    def phone_saves():
        body = json.dumps({"text": "From a phone", "version": ""}).encode()
        return req("PUT", "/data/notes", body, {**signed_in, "Content-Type": "application/json"})[0].status

    before = phone_saves()
    status, answer = put_share({"edits": True})
    check(
        "launcher: Let family edit notes and pins: a phone saves notes once it's ticked, not before",
        before == 403
        and status == 200
        and answer.get("edits") is True
        and json.loads(mine.read_text())["settings"]["share_edits"] is True
        and phone_saves() == 200,
        f"{before} {status} {answer}",
    )
    status, answer = put_share({"edits": False})
    check(
        "launcher: ...and not once it's unticked",
        status == 200 and answer.get("edits") is False and phone_saves() == 403,
        f"{status} {answer}",
    )
    r7, _, _ = req(
        "GET", "/?code=13572468", headers={"User-Agent": "Mozilla/5.0 (Linux; Android 15) Chrome/131.0 Mobile"}
    )
    second = {"Cookie": (r7.getheader("Set-Cookie") or "").split(";")[0]}
    listed = ask_notes("/share", page)[1].get("devices", [])
    gone = next((d for d in listed if d["name"] == "Chrome on Android"), {})
    status, answer = put_share({"remove": gone.get("id", "")})
    r8, _, _ = req("GET", "/data/notes", headers=second)
    r9, _, _ = req("GET", "/data/notes", headers=signed_in)
    check(
        "launcher: Remove signs one device out with a new code, and the others stay in",
        status == 200
        and answer.get("note", "").startswith("Removed Chrome on Android")
        and answer.get("code") != "1357 2468"
        and [d["name"] for d in answer.get("devices", [])] == ["A browser"]
        and r8.status == 401
        and r9.status == 200,
        f"{status} {answer} {r8.status} {r9.status}",
    )
    acc = json.loads((k2 / "data" / ".kit" / "share.json").read_text())
    save_access(k2, {**acc, "wrong": 100})
    locked_before = ask_notes("/share", page)[1].get("locked")
    status, answer = put_share({"letIn": True})
    check(
        "launcher: after 100 wrong codes, the page says so, and Let new devices in lets them type the code again",
        locked_before is True and status == 200 and answer.get("locked") is False and "again" in answer.get("note", ""),
        f"{locked_before} {status} {answer}",
    )
    status, answer = put_share({"newCode": True})
    code = json.loads((k2 / "data" / ".kit" / "share.json").read_text())["code"]
    r6, _, _ = req("GET", "/data/notes", headers=signed_in)
    check(
        "launcher: New code: a new code, and every device signed out",
        status == 200
        and answer.get("code") == pretty(code)
        and code != "13572468"
        and r6.status == 401
        and answer.get("devices") == [],
        f"{status} {answer} {r6.status}",
    )

    def gate_answers():
        try:
            req("GET", "/", headers={"Accept": "text/html"})
            return True
        except (http.client.HTTPException, OSError):
            return False

    seen = len(lines)
    nets.write_text("192.168.1.20 cafe\n127.0.0.1 cafe\n")
    paused = window_says("Sharing is paused", seen)
    status, answer = ask_notes("/share", page)
    check(
        "launcher, at a café: sharing pauses, the window and the kit page say so, and the gate turns connections away",
        paused and status == 200 and answer.get("paused") is True and not answer.get("address") and not gate_answers(),
        f"{status} {answer} {''.join(lines[seen:])}",
    )
    seen = len(lines)
    status, answer = put_share({"on": True})
    check(
        "launcher: Share on this network too: the gate answers there, and the window says so",
        status == 200
        and answer.get("paused") is False
        and answer.get("address") == f"http://192.168.1.20:{sport}"
        and gate_answers()
        and window_says("Sharing is on again", seen),
        f"{status} {answer}",
    )
    nets.write_text("192.168.1.20 home\n127.0.0.1 home\n")
    check("launcher: ...and at home still", ask_notes("/share", page)[1].get("paused") is False)
    seen = len(lines)
    rc, out = kit_cmd("share", "off")
    check(
        "launcher: ./kit share off stops the running kit's sharing",
        rc == 0
        and "The running kit stopped sharing." in out
        and not gate_up()
        and window_says("Sharing is off now", seen),
        out,
    )
    rc, out = kit_cmd("share", "on")
    check(
        "launcher: ./kit share on starts it again",
        rc == 0 and "The running kit started sharing." in out and gate_up() and setting() is True,
        out,
    )
    os.killpg(p.pid, 15)
    try:
        p.wait(timeout=15)
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, 9)
    time.sleep(0.5)
    with socket.socket() as s, socket.socket() as s2:
        stopped = s.connect_ex(("127.0.0.1", sport)) != 0 and s2.connect_ex(("127.0.0.1", dport)) != 0
    check("launcher: closing it stops the gate and the notes server too", stopped)

finally:
    for p in running:
        if p.poll() is None:
            os.killpg(p.pid, 9)
    shutil.rmtree(work, ignore_errors=True)

print("\nALL PASSED" if not fails else f"\n{fails} FAILED")
sys.exit(1 if fails else 0)
