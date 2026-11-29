"""Build small but real ZIM files (with full-text index) to test the kit and the phone app."""

import json
import random
import struct
import zlib

from libzim.reader import Archive
from libzim.search import Query, Searcher
from libzim.writer import Creator, Hint, Item, StringProvider

ARTICLES = {
    "testmed_en_all_maxi": (
        "Test Medical Library",
        {
            "Fever": (
                "Fever",
                """<p>A <b>fever</b> is a body temperature above the normal range, usually 38 &deg;C (100.4 &deg;F) or higher.</p>
<h2>When to seek urgent help</h2><ul><li>A baby younger than 3 months with a temperature of 38 &deg;C or more.</li>
<li>A stiff neck, confusion, a rash that does not fade when pressed, or difficulty breathing.</li><li>A fever above 40 &deg;C (104 &deg;F).</li></ul>
<h2>Treatment</h2><p>Give plenty of fluids to prevent dehydration. Paracetamol (acetaminophen) or ibuprofen can reduce discomfort; follow the dose on the package by weight.
Do not give aspirin to children. Remove extra clothing and keep the room comfortably cool.</p>""",
            ),
            "Dehydration": (
                "Dehydration",
                """<p><b>Dehydration</b> is a lack of total body water. Signs include thirst, dark urine, dizziness and dry mouth.</p>
<p>Oral rehydration solution can be made from 1 litre of clean water, 6 level teaspoons of sugar and half a level teaspoon of salt.
Give small frequent sips. Severe dehydration with confusion or no urine for 8 hours needs urgent care.</p>""",
            ),
            "Tourniquet": (
                "Tourniquet",
                """<p>A <b>tourniquet</b> stops severe limb bleeding when direct pressure fails. Place it 5 to 7 cm (2 to 3 inches) above the wound,
not on a joint, and tighten until the bleeding stops. Note the time it was applied.</p>""",
            ),
            # As the books nautilus makes (zimgit-*) do: their list of documents in the page's own database, with a file
            "Storage": (
                "Storage",
                """<p id="kept">Checking that this page can keep its list.</p>
<script>
function say(text) { document.getElementById("kept").textContent = text; }
function fail() { say("This page can't keep its list."); }
try {
  var open = indexedDB.open("check", 1);
  open.onupgradeneeded = function () { open.result.createObjectStore("files"); };
  open.onerror = fail;
  open.onsuccess = function () {
    try {
      var tx = open.result.transaction("files", "readwrite");
      tx.objectStore("files").put(new Blob(["x"]), "x");
      tx.oncomplete = function () { say("This page keeps its list."); };
      tx.onabort = fail;
    } catch (e) { fail(); }
  };
} catch (e) { fail(); }
</script>""",
            ),
        },
    ),
    "testsurvival_en": (
        "Test Survival Guide",
        {
            "Water_purification": (
                "Water purification",
                """<p><b>Water purification</b> makes water safe to drink.</p>
<h2>Boiling</h2><p>Bring water to a rolling boil for 1 minute (3 minutes above 2,000 metres / 6,500 feet), then let it cool.</p>
<h2>Bleach</h2><p>Use unscented household bleach with 6 to 8.25% sodium hypochlorite: 8 drops (about 1/2 teaspoon per 2 gallons) per gallon of clear water.
Stir and wait 30 minutes. The water should have a slight chlorine smell. Double the amount if the water is cloudy or very cold.</p>""",
            ),
            "Fire_starting": (
                "Fire starting",
                """<p>To start a <b>fire</b>, gather tinder, kindling and fuel wood. Dry grass, birch bark and cotton with petroleum jelly make good tinder.</p>""",
            ),
        },
    ),
}


class Page(Item):
    def __init__(self, path, title, html):
        super().__init__()
        self.path, self.title, self.html = path, title, html

    def get_path(self):
        return self.path

    def get_title(self):
        return self.title

    def get_mimetype(self):
        return "text/html"

    def get_contentprovider(self):
        return StringProvider(self.html)

    def get_hints(self):
        return {Hint.FRONT_ARTICLE: True}


class File(Item):
    """A file the pages use, such as a collection's documents and its list of them: not a page of its own"""

    def __init__(self, path, mimetype, data, title=""):
        super().__init__()
        self.path, self.mimetype, self.data, self.title = path, mimetype, data, title

    def get_path(self):
        return self.path

    def get_title(self):
        return self.title

    def get_mimetype(self):
        return self.mimetype

    def get_contentprovider(self):
        return StringProvider(self.data)

    def get_hints(self):
        # documents stored as they are, as Kiwix's books keep PDFs, so they can be read straight from the file
        return {Hint.FRONT_ARTICLE: False, Hint.COMPRESS: self.mimetype.startswith("text/")}


def pdf(title, lines):
    """A one-page PDF with a heading and a few lines, as small as a real one can be"""

    def text(s):
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    moves = "".join(f" 0 {-34 if i == 0 else -20} Td ({text(t)}) Tj" for i, t in enumerate(lines))
    stream = f"BT /F1 24 Tf 72 700 Td ({text(title)}) Tj /F1 13 Tf{moves} ET".encode("latin-1")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> "
        b"/Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
    ]
    out, offsets = b"%PDF-1.4\n", []
    for i, o in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1) + b"".join(
        b"%010d 00000 n \n" % o for o in offsets
    )
    return out + b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref)


# As nautilus makes most of the try-it books (zimgit-*): a home page that a script fills in from its list of documents,
# database.js, as Python writes a list, and the documents under files/
KNOTS = [
    ("Bowline", "A fixed loop at the end of a rope that won't slip or jam.", "Camp Leaders' Handbook", ["bowline.pdf"]),
    ("Clove hitch", "Ties a rope to a post or a tree in seconds.", "Forest Ranger's Guide", ["clove-hitch.pdf"]),
    (
        "Taut-line hitch",
        "A loop you can slide to tighten tent lines and tarps.",
        "Outdoor Skills Program",
        ["taut-line-hitch.pdf", "taut-line-hitch-es.pdf"],
    ),
    ("Sheet bend", "Joins two ropes of different thickness.", "Mountain Rescue Field Guide", ["sheet-bend.pdf"]),
]


def build_collection():
    fname = "testknots_en_2026-04.zim"
    with Creator(fname).config_indexing(True, "eng") as c:
        c.set_mainpath("home")
        for k, v in {
            "Name": "testknots_en",
            "Title": "Test Knots",
            "Language": "eng",
            "Creator": "test",
            "Publisher": "test",
            "Date": "2026-04-01",
            "Description": "Guides to tying knots, for camping and rescue",
        }.items():
            c.add_metadata(k, v)
        illustrate(c, "testknots_en")
        c.add_item(
            Page(
                "home",
                "Test Knots",
                '<html><head><title>Test Knots</title><script src="database.js"></script></head>'
                "<body><h1>Test Knots</h1><p>Loading…</p></body></html>",
            )
        )
        docs = [{"_id": f"{i:05}", "ti": t, "dsc": d, "aut": a, "fp": f} for i, (t, d, a, f) in enumerate(KNOTS)]
        c.add_item(File("database.js", "text/javascript", f"var DATABASE = {docs!r};\n"))
        for title, about, by, files in KNOTS:
            for f in files:
                c.add_item(File(f"files/{f}", "application/pdf", pdf(title, [about, by]), f))
    print("built", fname)


# Each book's own picture, as real ones have: white on a colour, sharp at twice the size too
PICTURES = {
    "testmed_en_all_maxi": ("cross", (0xC8, 0x3A, 0x32)),
    "testsurvival_en": ("tent", (0x2E, 0x6B, 0x3A)),
    "testknots_en": ("ring", (0x1F, 0x5F, 0x8B)),
    "testwords_en": ("lines", (0x6A, 0x4C, 0x93)),
}


def inside(glyph, x, y):
    if glyph == "cross":
        return (abs(x - 0.5) < 0.1 and abs(y - 0.5) < 0.29) or (abs(y - 0.5) < 0.1 and abs(x - 0.5) < 0.29)
    if glyph == "tent":  # a tent with its door open
        tent = 0.24 < y < 0.76 and abs(x - 0.5) < (y - 0.24) * 0.6
        return tent and not (y > 0.5 and abs(x - 0.5) < (y - 0.5) * 0.4)
    if glyph == "ring":
        return 0.17 < ((x - 0.5) ** 2 + (y - 0.5) ** 2) ** 0.5 < 0.29
    return any(abs(y - r) < 0.045 and 0.26 < x < end for r, end in ((0.34, 0.74), (0.5, 0.74), (0.66, 0.6)))


def picture(name, px):
    glyph, colour = PICTURES[name]
    n = 4  # samples a side in each pixel, for smooth edges
    rows = []
    for j in range(px):
        row = bytearray(b"\x00")
        for i in range(px):
            back = ink = 0
            for sj in range(n):
                for si in range(n):
                    x, y = (i + (si + 0.5) / n) / px, (j + (sj + 0.5) / n) / px
                    dx, dy = max(0.16 - x, 0, x - 0.84), max(0.16 - y, 0, y - 0.84)
                    if dx * dx + dy * dy < 0.16**2:
                        back += 1
                        ink += inside(glyph, x, y)
            if not back:
                row += b"\x00\x00\x00\x00"
                continue
            mix = [round(c + (255 - c) * ink / back) for c in colour]
            row += bytes([*mix, round(255 * back / n / n)])
        rows.append(bytes(row))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", px, px, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(b"".join(rows)))
        + chunk(b"IEND", b"")
    )


def illustrate(c, name):
    c.add_illustration(picture(name, 48), 48)
    c.add_illustration(picture(name, 96), 48, 48, 2.0)


def build(prefix, date, extra=""):
    title, pages = ARTICLES[prefix]
    fname = f"{prefix}_{date}.zim"
    with Creator(fname).config_indexing(True, "eng") as c:
        c.set_mainpath(list(pages)[0])
        for k, v in {
            "Name": prefix,
            "Title": title,
            "Language": "eng",
            "Creator": "test",
            "Publisher": "test",
            "Date": f"{date}-01",
            "Description": f"{title} for testing{extra}",
        }.items():
            c.add_metadata(k, v)
        illustrate(c, prefix)
        for path, (t, body) in pages.items():
            c.add_item(
                Page(path, t, f"<html><head><title>{t}</title></head><body><h1>{t}</h1>{body}{extra}</body></html>")
            )
    print("built", fname)


ROOTS = (
    "water fire bleach boil cook heat cold rain snow wind storm flood river well pump filter cloth bandage wound burn "
    "bone splint fever cough sleep food grain bean rice salt sugar milk seed plant garden tool knife rope knot shelter "
    "tent stove fuel wood radio battery light candle lamp map road bridge trail walk climb swim fish hunt trap horse "
    "sheep goat farm field fence house roof wall door window glass metal iron copper wire nail hammer paint soap wash"
).split()
SUFFIXES = ["", "s", "ed", "ing", "er", "ers", "ly", "ness", "ation", "ations", "ful", "less", "able", "ment", "ize"]


def build_words():
    """Thousands of pages of words, so the full-text index has B-trees of more than one block and words in more pages
    than a chunk of its lists holds. The phone app checks its own reader of the index against libzim's search, whose
    answers to a few searches go beside the book."""
    rng = random.Random(1)
    words = [r + s for r in ROOTS for s in SUFFIXES]
    rng.shuffle(words)
    weights = [1 / (i + 1) for i in range(len(words))]  # a few words in most pages, most in a few
    fname = "testwords_en_2026-03.zim"
    with Creator(fname).config_indexing(True, "eng") as c:
        c.set_mainpath("Test_words")
        for k, v in {
            "Name": "testwords_en",
            "Title": "Test words",
            "Language": "eng",
            "Creator": "test",
            "Publisher": "test",
            "Date": "2026-03-01",
            "Description": "Pages of words for testing",
        }.items():
            c.add_metadata(k, v)
        illustrate(c, "testwords_en")
        pages = [("Test_words", "Test words", "Pages of words, for testing search.")]
        for i in range(2500):
            title = " ".join(rng.choices(words, weights, k=rng.randint(1, 3))).capitalize()
            pages.append((f"Page_{i}", title, " ".join(rng.choices(words, weights, k=rng.randint(20, 300)))))
        # paths too long for one item of the index, one that compresses well and one that doesn't
        pages.append(("Long_" + "water_" * 400, "Long", "lamplighter " * 3))
        pages.append(
            ("Mixed_" + "".join(rng.choice("abcdefghijklmnopqrstuvwxyz") for _ in range(3000)), "Mixed", "lamplighter")
        )
        for path, title, body in pages:
            c.add_item(
                Page(
                    path,
                    title,
                    f"<html><head><title>{title}</title></head><body><h1>{title}</h1><p>{body}</p></body></html>",
                )
            )
    searcher = Searcher(Archive(fname))
    queries = [words[0], words[2], words[30], words[300], f"{words[0]} {words[1]}", f"{words[3]} {words[40]}"]
    queries += [f"{words[5]} {words[60]} {words[200]}", "lamplighters", "nowhere"]
    answers = {q: [r.path for r in searcher.search(Query().set_query(q)).get_results(0, 20)] for q in queries}
    with open("testwords_en_2026-03.json", "w") as f:
        json.dump(answers, f, indent=1)
    print("built", fname)


if __name__ == "__main__":
    build("testmed_en_all_maxi", "2026-01")
    build("testsurvival_en", "2026-02")
    build("testsurvival_en", "2026-05", extra="<p>Updated edition.</p>")
    build_collection()
    build_words()
