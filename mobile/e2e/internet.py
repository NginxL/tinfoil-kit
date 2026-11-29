"""The internet the phone app reaches, in miniature, for its tests in CI.

Kiwix: every book the app asks for is published with its SHA-256, behind a redirect to a mirror the way
download.kiwix.org answers. Given a folder of the test books tests/make_zims.py makes, each is one of those (the
medical one for medical books, the collection of documents for knots); otherwise a small file.

Protomaps: given a folder from src/kit/protomaps.test.ts (E2E_MAP), its piece of the world map, answering range
requests as build.protomaps.com does, and the kit page's fonts and icons.

Geofabrik: the same folder's road data (roads.osm.pbf, a made-up town in Huntsville) for any place, whose -latest goes
on to the day's file, with its MD5 beside it, as download.geofabrik.de answers.

A kit at home, shared with the access code 48217736, which gives a phone that sends it a key of its own
(/_kit/join): its list of what a phone can copy (/data/files), one book and the book itself, and, given the piece of
the world map, a map of Alabama from the next day's world map, with the fonts and icons, as the kit's gate and notes
server answer. The app reaches it when the address is typed in. Like a kit's gate, it speaks TLS on the same port, with
a P-256 key of its own, made afresh with openssl (its pin is in the log), for the app to keep and hold it to.

The website's phone.json (site/public/phone.json), which says which words the tip jar shows, so no test reads the
real one. And /generate_204, the page Android asks to know it's online, in place of Google's (qa.py). Hugging Face,
where the AI a phone downloads comes from, has nothing here: no test downloads its 2.6 GB, and one that tries stops.

Another phone on the Wi-Fi, for the phone under test sharing like a kit at home (e2e/share*.js): Maestro's scripts run
on this computer, and can't speak TLS to a key of the phone's own, so they ask here, and this asks the phone, over TLS
to whatever key it shows, as another phone does the first time: /phone/data/files is its /data/files, 502 when it
doesn't answer, and /phone-pin its key's pin.

python3 mobile/e2e/internet.py [PORT [BOOKS [MAP]]], and build the app with
EXPO_PUBLIC_KIWIX_CATALOG=http://localhost:PORT/catalog/v2/entries
EXPO_PUBLIC_PROTOMAPS_BUILDS=http://localhost:PORT/protomaps/builds.json
EXPO_PUBLIC_PROTOMAPS_BUILD_BASE=http://localhost:PORT/protomaps
EXPO_PUBLIC_BASEMAPS_ASSETS=http://localhost:PORT/assets
EXPO_PUBLIC_PHONE_SETTINGS=http://localhost:PORT/phone.json
EXPO_PUBLIC_GEOFABRIK=http://localhost:PORT/geofabrik
EXPO_PUBLIC_HUGGING_FACE=http://localhost:PORT/huggingface

or, for an Android emulator, 10.0.2.2:PORT in place of localhost:PORT: the emulator's own way to the computer.
"""

import base64
import hashlib
import http.client
import json
import re
import socket
import ssl
import subprocess
import sys
import tempfile
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 19100
BOOKS = Path(sys.argv[2]) if len(sys.argv) > 2 else None
MAP = Path(sys.argv[3]) if len(sys.argv) > 3 else None


CODE = "48217736"
KEY = "tk_" + "a" * 43  # the key the kit gives a phone for its code
KIT_BOOK = "downloads/library/ready.gov_en_all_2026-04.zim"  # a book the guide's essentials don't have
KIT_MAP = "downloads/maps/tiles/basemap.pmtiles"
KIT_ASSETS = "downloads/maps/viewer/basemaps-assets/2026-11-01/basemaps-assets-main"
REGIONS = Path(__file__).resolve().parents[2] / "site" / "regions.json"
PHONE = Path(__file__).resolve().parents[2] / "site" / "public" / "phone.json"
SHARING = ("127.0.0.1", 8000)  # the phone under test sharing: the simulator's port, or the emulator's forwarded here


def world_map() -> Path | None:
    """The piece of the world map, named for its day"""
    return MAP / json.loads((MAP / "builds.json").read_text())[0]["key"] if MAP else None


def kit_map() -> dict | None:
    """The kit at home's map: Alabama's, from the day after the piece's world map, so it's newer than the phone's"""
    world = world_map()
    if not world:
        return None
    alabama = next(r for r in json.loads(REGIONS.read_text())["regions"] if r["id"] == "us/alabama")
    day = date(int(world.name[:4]), int(world.name[4:6]), int(world.name[6:8])) + timedelta(days=1)
    return {
        "id": "map",
        "title": "Map",
        "group": "Maps",
        "why": "Streets and places in Alabama.",
        "files": [{"path": KIT_MAP, "bytes": world.stat().st_size}],
        "areas": [alabama["bbox"]],
        "day": day.strftime("%Y%m%d"),
        "assets": KIT_ASSETS,
    }


def content(file: str) -> bytes:
    if BOOKS:
        if "medic" in file:
            return (BOOKS / "testmed_en_all_maxi_2026-01.zim").read_bytes()
        if "knots" in file:
            return (BOOKS / "testknots_en_2026-04.zim").read_bytes()
        return (BOOKS / "testsurvival_en_2026-05.zim").read_bytes()
    return (file.encode() + b"\n") * 4000  # a few hundred KB, so the app shows some progress


class Internet(BaseHTTPRequestHandler):
    def send(self, body: bytes, kind: str, status=200, location="", extra=()):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        if location:
            self.send_header("Location", location)
        for name, value in extra:
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    # A file, or the bytes a Range header asks for
    def send_file(self, file: Path, kind: str):
        body = file.read_bytes()
        m = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
        if not m:
            return self.send(body, kind, extra=[("Accept-Ranges", "bytes")])
        first = int(m.group(1))
        last = min(int(m.group(2) or len(body) - 1), len(body) - 1)
        if first > last:
            return self.send(b"", kind, 416, extra=[("Content-Range", f"bytes */{len(body)}")])
        return self.send(
            body[first : last + 1], kind, 206, extra=[("Content-Range", f"bytes {first}-{last}/{len(body)}")]
        )

    def do_GET(self):
        url = urlparse(self.path)
        base = f"http://{self.headers.get('Host', f'localhost:{PORT}')}"
        if url.path.startswith("/data/"):
            return self.kit(url.path)
        if url.path.startswith("/phone/") or url.path == "/phone-pin":
            return self.phone(self.path.removeprefix("/phone"))
        if url.path == "/phone.json":
            return self.send(PHONE.read_bytes(), "application/json")
        if url.path == "/generate_204":
            return self.send(b"", "text/plain", 204)
        if url.path == "/catalog/v2/entries":
            entries = ""
            for name in parse_qs(url.query).get("name", []):
                file = f"{name}_2026-01.zim"
                entries += f"""<entry><name>{name}</name>
  <link rel="http://opds-spec.org/acquisition/open-access" type="application/x-zim" href="{base}/zim/{file}.meta4" length="{len(content(file))}" />
</entry>"""
            feed = (
                f'<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">{entries}</feed>\n'
            )
            return self.send(feed.encode(), "application/atom+xml")
        m = re.fullmatch(r"/zim/([\w.-]+\.zim)(\.sha256)?", url.path)
        if m and m.group(2):
            return self.send(
                f"{hashlib.sha256(content(m.group(1))).hexdigest()}  {m.group(1)}\n".encode(), "text/plain"
            )
        if m:
            return self.send(b"", "text/plain", 302, f"{base}/mirror/{m.group(1)}")
        m = re.fullmatch(r"/mirror/([\w.-]+\.zim)", url.path)
        if m:
            return self.send(content(m.group(1)), "application/octet-stream")
        m = re.fullmatch(r"/geofabrik/([\w/-]+)-(latest|\d{6})\.osm\.pbf(\.md5)?", url.path)
        roads = MAP / "roads.osm.pbf" if MAP else None
        if m and roads and roads.is_file():
            if m.group(2) == "latest":
                day = f"{base}/geofabrik/{m.group(1)}-{date.today():%y%m%d}.osm.pbf"
                return self.send(b"", "text/plain", 302, day)
            if m.group(3):
                md5 = hashlib.md5(roads.read_bytes()).hexdigest()
                return self.send(f"{md5}  {Path(url.path).name[:-4]}\n".encode(), "text/plain")
            return self.send_file(roads, "application/octet-stream")
        m = re.fullmatch(r"/(protomaps|assets)/(.+)", unquote(url.path))
        if MAP and m and ".." not in m.group(2):
            file = MAP / m.group(2) if m.group(1) == "protomaps" else MAP / "assets" / m.group(2)
            if file.is_file():
                return self.send_file(
                    file, "application/json" if file.suffix == ".json" else "application/octet-stream"
                )
        self.send_error(404)

    do_HEAD = do_GET

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if urlparse(self.path).path != "/_kit/join":
            return self.send_error(404)
        try:
            code = json.loads(body).get("code")
        except ValueError:
            code = None
        if code != CODE:
            return self.send(b'{"error": "That code didn\'t work. Check it and try again."}', "application/json", 401)
        return self.send(json.dumps({"key": KEY}).encode(), "application/json")

    def kit(self, path: str):
        if self.headers.get("Authorization") not in (f"Bearer {CODE}", f"Bearer {KEY}"):
            return self.send(b'{"error": "this needs the kit\'s access code"}', "application/json", 401)
        book = content("survival")
        path = unquote(path)
        if path == "/data/files":
            files = [{"path": KIT_BOOK, "bytes": len(book), "sha256": hashlib.sha256(book).hexdigest()}]
            listing = {
                "name": "Kitchen Mac",
                "books": [{"id": "ready.gov_en_all", "title": "Ready.gov", "group": "", "why": "", "files": files}],
                "map": kit_map(),
            }
            return self.send(json.dumps(listing).encode(), "application/json")
        if path == f"/data/files/{KIT_BOOK}" and BOOKS:
            return self.send_file(BOOKS / "testsurvival_en_2026-05.zim", "application/octet-stream")
        world = world_map()
        if path == f"/data/files/{KIT_MAP}" and world:
            return self.send_file(world, "application/octet-stream")
        style = path.removeprefix(f"/data/files/{KIT_ASSETS}/")
        if MAP and style != path and ".." not in style and (MAP / "assets" / style).is_file():
            return self.send_file(MAP / "assets" / style, "application/octet-stream")
        return self.send(b'{"error": "Nothing here."}', "application/json", 404)

    def phone(self, path: str):
        """Asks the phone under test, as another phone would: the same request, with its code and range, over TLS to
        whatever key it shows. /phone-pin answers that key's pin instead."""
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE  # the phone's certificate is its own: its key is what says it's the phone
        conn = http.client.HTTPSConnection(*SHARING, timeout=10, context=context)
        headers = {name: self.headers[name] for name in ("Authorization", "Range") if self.headers.get(name)}
        try:
            conn.connect()
            if path == "-pin":
                return self.send(pin_of(conn.sock.getpeercert(binary_form=True)).encode(), "text/plain")
            conn.request(self.command, path, headers=headers)
            answer = conn.getresponse()
            body = answer.read()
        except (OSError, http.client.HTTPException, subprocess.CalledProcessError):
            return self.send(b'{"error": "The phone does not answer."}', "application/json", 502)
        finally:
            conn.close()
        kind = answer.getheader("Content-Type") or "application/octet-stream"
        extra = [("Content-Range", r)] if (r := answer.getheader("Content-Range")) else []
        return self.send(body, kind, answer.status, extra=extra)


def pin(spki: bytes) -> str:
    """A key's pin, as a QR code gives it: the SHA-256 of its SubjectPublicKeyInfo, in URL-safe base64 without
    padding"""
    return base64.urlsafe_b64encode(hashlib.sha256(spki).digest()).rstrip(b"=").decode()


def pin_of(certificate: bytes) -> str:
    """The pin of the key in a certificate, in DER"""
    pem = subprocess.run(
        ["openssl", "x509", "-inform", "DER", "-noout", "-pubkey"], input=certificate, check=True, capture_output=True
    )
    spki = subprocess.run(
        ["openssl", "pkey", "-pubin", "-outform", "DER"], input=pem.stdout, check=True, capture_output=True
    )
    return pin(spki.stdout)


def kit_tls() -> ssl.SSLContext:
    """The kit's own key, a P-256 key as a kit's is, in a certificate of its own, and the key's pin as a kit's QR code
    gives it"""
    folder = Path(tempfile.mkdtemp())
    key, cert = folder / "key.pem", folder / "cert.pem"
    subprocess.run(["openssl", "ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", key], check=True)
    subprocess.run(
        ["openssl", "req", "-new", "-x509", "-key", key, "-out", cert, "-days", "2", "-subj", "/CN=Tinfoil Kit"],
        check=True,
    )
    der = subprocess.run(["openssl", "pkey", "-in", key, "-pubout", "-outform", "DER"], check=True, capture_output=True)
    print(f"The kit at home's pin: {pin(der.stdout)}", flush=True)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    return context


class Server(ThreadingHTTPServer):
    """TLS for the app's requests to the kit, and plain HTTP for the rest, on one port, as a kit's gate does: a TLS
    connection starts with a handshake record (0x16)"""

    tls: ssl.SSLContext

    def finish_request(self, request, client_address):
        request.settimeout(10)
        try:
            first = request.recv(1, socket.MSG_PEEK)
            if first == b"\x16":
                request = self.tls.wrap_socket(request, server_side=True)
        except OSError:  # gone, or a handshake that failed: an SSLError is one
            return
        request.settimeout(None)
        try:
            super().finish_request(request, client_address)
        except OSError:  # the app went
            pass
        finally:
            if isinstance(request, ssl.SSLSocket):
                request.close()


if __name__ == "__main__":
    Server.tls = kit_tls()
    Server(("127.0.0.1", PORT), Internet).serve_forever()
