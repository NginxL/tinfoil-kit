// roads.c: directions and address search on the phone, from the region's road data: the OpenStreetMap extract
// (.osm.pbf) that Geofabrik publishes, the file the kit's GraphHopper reads, or several side by side (a state and the
// states beside it), whose roads join where they meet.
//
// roads_build reads them once, after they download, and writes roads.bin: every road and path as a graph, a grid to
// find the nearest one, and an index of the words in places, points of interest, streets and addresses. The rest answer
// from roads.bin, mapped into memory, in JSON that the app puts into words: roads_route, the fastest way by car, by
// bike or on foot (A* over directed edges, so that turn restrictions hold) with each turn; roads_search; and
// roads_nearest.
//
// The extract is downloaded, so untrusted: every length and index in it is checked before it's used.

#define _GNU_SOURCE  // pread, mkstemp and posix_fallocate, whatever the C standard asked for
#include "KitRoads.h"

#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#include <zlib.h>

#define NONE UINT32_MAX
#define PI 3.14159265358979323846
#define M_PER_DEG 111195.0  // metres in a degree of latitude, and of longitude at the equator
#define BIG (64 << 20)      // extracts bigger than this keep their biggest arrays in scratch files
#define FILES 16            // extracts read together, at most

// ------------------------------------------------------------------------------------------------ arrays

// An array that grows: on the heap, or for the biggest ones in a scratch file mapped into memory, which the phone
// can page out rather than stop the app for using too much
typedef struct {
  char *p;
  size_t n, cap, size;
  int fd;
} vec;

#define VA(v, T) ((T *)(v).p)

static void vinit(vec *v, size_t size, const char *scratch) {
  memset(v, 0, sizeof *v);
  v->size = size;
  v->fd = -1;
  if (scratch) {
    char path[1100];
    snprintf(path, sizeof path, "%s/.roads-XXXXXX", scratch);
    v->fd = mkstemp(path);
    if (v->fd >= 0) unlink(path);
  }
}

// Room on the disk for a scratch file to grow to, taken now, so that writing to it in memory can't fail later
static int room(int fd, size_t from, size_t to) {
#ifdef __APPLE__
  fstore_t s = {F_ALLOCATEALL, F_PEOFPOSMODE, 0, (off_t)(to - from), 0};
  if (fcntl(fd, F_PREALLOCATE, &s) == -1) return 0;
#else
  if (posix_fallocate(fd, (off_t)from, (off_t)(to - from))) return 0;
#endif
  return !ftruncate(fd, (off_t)to);
}

static int vgrow(vec *v, size_t want) {
  if (want <= v->cap) return 1;
  size_t cap = v->cap ? v->cap : 64;
  while (cap < want) cap *= 2;
  if (cap > SIZE_MAX / 4 / v->size) return 0;
  if (v->fd >= 0) {
    size_t was = v->cap * v->size;
    if (v->p) munmap(v->p, was);
    v->p = NULL;
    v->cap = 0;
    if (!room(v->fd, was, cap * v->size)) return 0;
    void *m = mmap(NULL, cap * v->size, PROT_READ | PROT_WRITE, MAP_SHARED, v->fd, 0);
    if (m == MAP_FAILED) return 0;
    v->p = m;
  } else {
    void *m = realloc(v->p, cap * v->size);
    if (!m) return 0;
    v->p = m;
  }
  v->cap = cap;
  return 1;
}

static void *vpush(vec *v) {
  if (v->n == v->cap && !vgrow(v, v->n + 1)) return NULL;
  return v->p + v->size * v->n++;
}

static void vfree(vec *v) {
  if (v->fd >= 0) {
    if (v->p) munmap(v->p, v->cap * v->size);
    close(v->fd);
  } else
    free(v->p);
  v->p = NULL;
  v->n = v->cap = 0;
  v->fd = -1;
}

// ------------------------------------------------------------------------------------------------ strings

typedef struct {
  const char *s;
  uint32_t n;
} str;

static int is(str v, const char *lit) {
  size_t n = strlen(lit);
  return v.n == n && !memcmp(v.s, lit, n);
}

// Whether v is one of a list of words, one space apart
static int isany(str v, const char *list) {
  for (const char *p = list;;) {
    const char *q = strchr(p, ' ');
    size_t n = q ? (size_t)(q - p) : strlen(p);
    if (n && v.n == n && !memcmp(v.s, p, n)) return 1;
    if (!q) return 0;
    p = q + 1;
  }
}

// Whether w is anywhere in v
static int has(str v, const char *w) {
  size_t n = strlen(w);
  for (size_t i = 0; i + n <= v.n; i++)
    if (!memcmp(v.s + i, w, n)) return 1;
  return 0;
}

static uint32_t fnv(const void *p, size_t n) {
  uint32_t h = 2166136261u;
  for (const uint8_t *s = p; n--; s++) h = (h ^ *s) * 16777619u;
  return h;
}

// Strings, each kept once: an offset into one run of them, each ending in 0. Offset 0 is the empty string.
typedef struct {
  vec bytes;
  uint32_t *slot, nslot, count;
} pool;

static int pinit(pool *p) {
  memset(p, 0, sizeof *p);
  vinit(&p->bytes, 1, NULL);
  p->nslot = 1 << 12;
  if (!(p->slot = calloc(p->nslot, sizeof *p->slot)) || !vgrow(&p->bytes, 1 << 12)) return 0;
  p->bytes.p[0] = 0;
  p->bytes.n = 1;
  return 1;
}

static void pfree(pool *p) {
  vfree(&p->bytes);
  free(p->slot);
  p->slot = NULL;
}

// The string's offset, adding it if it's new; NONE when out of memory. A string from the extract ends at a 0 byte.
static uint32_t padd(pool *p, const char *s, size_t n) {
  if (!n) return 0;
  const char *z = memchr(s, 0, n);
  if (z) n = (size_t)(z - s);
  if (!n) return 0;
  if (p->count * 2 >= p->nslot) {
    uint32_t ns = p->nslot * 2, *slot = calloc(ns, sizeof *slot);
    if (!slot) return NONE;
    for (uint32_t i = 0; i < p->nslot; i++) {
      uint32_t o = p->slot[i], j;
      if (!o) continue;
      for (j = fnv(p->bytes.p + o, strlen(p->bytes.p + o)) & (ns - 1); slot[j]; j = (j + 1) & (ns - 1)) {
      }
      slot[j] = o;
    }
    free(p->slot);
    p->slot = slot;
    p->nslot = ns;
  }
  uint32_t m = p->nslot - 1;
  for (uint32_t i = fnv(s, n) & m;; i = (i + 1) & m) {
    uint32_t o = p->slot[i];
    if (!o) {
      if (p->bytes.n + n + 1 >= NONE || !vgrow(&p->bytes, p->bytes.n + n + 1)) return NONE;
      o = (uint32_t)p->bytes.n;
      memcpy(p->bytes.p + o, s, n);
      p->bytes.p[o + n] = 0;
      p->bytes.n += n + 1;
      p->slot[i] = o;
      p->count++;
      return o;
    }
    if (!strncmp(p->bytes.p + o, s, n) && !p->bytes.p[o + n]) return o;
  }
}

static uint32_t padds(pool *p, str v) { return padd(p, v.s, v.n); }

// Tuples of k numbers, each kept once, by index
typedef struct {
  vec items;
  uint32_t *slot, nslot, k;
} tuples;

static int tinit(tuples *t, uint32_t k) {
  memset(t, 0, sizeof *t);
  vinit(&t->items, k * sizeof(uint32_t), NULL);
  t->k = k;
  t->nslot = 1 << 10;
  return (t->slot = calloc(t->nslot, sizeof *t->slot)) != NULL;
}

static void tfree(tuples *t) {
  vfree(&t->items);
  free(t->slot);
  t->slot = NULL;
}

// The tuple's index, adding it if it's new; NONE when out of memory
static uint32_t tadd(tuples *t, const uint32_t *x) {
  size_t bytes = t->k * sizeof *x;
  if (t->items.n * 2 >= t->nslot) {
    uint32_t ns = t->nslot * 2, *slot = calloc(ns, sizeof *slot);
    if (!slot) return NONE;
    for (uint32_t i = 0; i < t->items.n; i++) {
      uint32_t j;
      for (j = fnv(t->items.p + i * bytes, bytes) & (ns - 1); slot[j]; j = (j + 1) & (ns - 1)) {
      }
      slot[j] = i + 1;
    }
    free(t->slot);
    t->slot = slot;
    t->nslot = ns;
  }
  uint32_t m = t->nslot - 1;
  for (uint32_t i = fnv(x, bytes) & m;; i = (i + 1) & m) {
    uint32_t s = t->slot[i];
    if (!s) {
      void *at = t->items.n + 1 < NONE ? vpush(&t->items) : NULL;
      if (!at) return NONE;
      memcpy(at, x, bytes);
      t->slot[i] = (uint32_t)t->items.n;
      return (uint32_t)t->items.n - 1;
    }
    if (!memcmp(t->items.p + (s - 1) * bytes, x, bytes)) return s - 1;
  }
}

// ------------------------------------------------------------------------------------------------ protocol buffers

typedef struct {
  const uint8_t *p, *e;
} pb;

static int pvar(pb *b, uint64_t *v) {
  uint64_t r = 0;
  for (int s = 0; s < 64 && b->p < b->e; s += 7) {
    uint8_t c = *b->p++;
    r |= (uint64_t)(c & 0x7f) << s;
    if (!(c & 0x80)) {
      *v = r;
      return 1;
    }
  }
  return 0;
}

// The next field: 1 with its number and value, 2 with its number and bytes, 0 at the end, -1 when it's damaged
static int pnext(pb *b, uint32_t *f, uint64_t *v, pb *sub) {
  while (b->p < b->e) {
    uint64_t key, n;
    if (!pvar(b, &key)) return -1;
    *f = (uint32_t)(key >> 3);
    switch (key & 7) {
      case 0:
        return pvar(b, v) ? 1 : -1;
      case 1:
        if (b->e - b->p < 8) return -1;
        b->p += 8;
        break;
      case 2:
        if (!pvar(b, &n) || n > (uint64_t)(b->e - b->p)) return -1;
        sub->p = b->p;
        sub->e = b->p + n;
        b->p += n;
        *v = n;
        return 2;
      case 5:
        if (b->e - b->p < 4) return -1;
        b->p += 4;
        break;
      default:
        return -1;
    }
  }
  return 0;
}

static int64_t zz(uint64_t v) { return (int64_t)(v >> 1) ^ -(int64_t)(v & 1); }

// ------------------------------------------------------------------------------------------------ what's read

// clang-format off
enum {
  K_ACCESS, K_CITY, K_HOUSENUMBER, K_ADDRPLACE, K_POSTCODE, K_STREET, K_AEROWAY, K_AMENITY, K_BARRIER, K_BICYCLE,
  K_BUILDING, K_CYCLEWAY, K_DESTINATION, K_DESTREF, K_EMERGENCY, K_EXCEPT, K_FOOT, K_HEALTHCARE, K_HIGHWAY,
  K_HISTORIC, K_JUNCTION, K_LEISURE, K_MAN_MADE, K_MAXSPEED, K_MOTOR_VEHICLE, K_MOTORCAR, K_MOTORROAD, K_NAME,
  K_NATURAL, K_OFFICE, K_ONEWAY, K_ONEWAY_BIKE, K_ONEWAY_FOOT, K_PLACE, K_POPULATION, K_PUBLIC_TRANSPORT, K_RAILWAY,
  K_REF, K_RESTRICTION, K_RESTRICTION_CAR, K_SERVICE, K_SHOP, K_SOCIAL_FACILITY, K_TOURISM, K_TYPE, K_VEHICLE, NKEYS
};

// The tags read, in strcmp's order for a binary search
static const char *const KEYS[NKEYS] = {
    "access",     "addr:city", "addr:housenumber", "addr:place",  "addr:postcode", "addr:street", "aeroway",
    "amenity",    "barrier",   "bicycle",          "building",    "cycleway",      "destination", "destination:ref",
    "emergency",  "except",    "foot",             "healthcare",  "highway",       "historic",    "junction",
    "leisure",    "man_made",  "maxspeed",         "motor_vehicle", "motorcar",    "motorroad",   "name",
    "natural",    "office",    "oneway",           "oneway:bicycle", "oneway:foot", "place",      "population",
    "public_transport", "railway", "ref",          "restriction", "restriction:motorcar", "service", "shop",
    "social_facility", "tourism", "type",          "vehicle"};

// Road classes, as OpenStreetMap's highway tag has them: the speed GraphHopper's car profile gives each (km/h, 0 where
// cars can't go), whether walking is allowed, a bike's speed, and how much bikes and walkers avoid each, in tenths, so
// that routes by bike and on foot keep off busy roads when there's another way
static const struct {
  const char *name;
  uint8_t car, foot, bike, bikes, walkers;
} CLASSES[] = {
    {"", 0, 0, 0, 10, 10},
    {"motorway", 100, 0, 0, 10, 10},      {"motorway_link", 70, 0, 0, 10, 10},   {"trunk", 70, 1, 18, 25, 20},
    {"trunk_link", 65, 1, 18, 25, 20},    {"primary", 65, 1, 18, 16, 13},        {"primary_link", 60, 1, 18, 16, 13},
    {"secondary", 60, 1, 18, 13, 12},     {"secondary_link", 50, 1, 18, 13, 12}, {"tertiary", 50, 1, 18, 11, 11},
    {"tertiary_link", 40, 1, 18, 11, 11}, {"unclassified", 30, 1, 16, 10, 10},   {"residential", 30, 1, 18, 10, 10},
    {"living_street", 5, 1, 10, 10, 10},  {"service", 20, 1, 14, 11, 10},        {"road", 20, 1, 12, 12, 10},
    {"track", 15, 1, 12, 12, 10},         {"pedestrian", 0, 1, 14, 10, 9},       {"footway", 0, 1, 14, 10, 9},
    {"path", 0, 1, 12, 11, 9},            {"steps", 0, 1, 2, 10, 10},            {"cycleway", 0, 1, 18, 8, 11},
    {"bridleway", 0, 1, 12, 12, 10},
};
enum {
  MOTORWAY = 1, MOTORWAY_LINK, TRUNK, TRUNK_LINK, PRIMARY, PRIMARY_LINK, SECONDARY, SECONDARY_LINK, TERTIARY,
  TERTIARY_LINK, UNCLASSIFIED, RESIDENTIAL, LIVING_STREET, SERVICE, ROAD, TRACK, PEDESTRIAN, FOOTWAY, PATH, STEPS,
  CYCLEWAY, BRIDLEWAY, NCLASS
};

static const char *const PLACES[] = {"",       "city",    "town",    "village",       "hamlet",   "suburb",
                                     "borough", "quarter", "neighbourhood", "locality", "island"};
// clang-format on
#define NPLACE (sizeof PLACES / sizeof *PLACES)

// The kinds of place the kit page's Nearest finds, and two more the app asks for, by the tags they're found by, with
// the words that find them in a search as well as their tags' own. roads.bin keeps a kind as its place here: new ones
// go last.
static const struct {
  const char *kind, *tags, *words;
} KIT[] = {
    {"", "", ""},
    {"hospital", "amenity=hospital", "hospital er emergency room"},
    {"urgent_care", "amenity=clinic amenity=doctors healthcare=urgent_care", "urgent care clinic doctor doctors"},
    {"pharmacy", "amenity=pharmacy shop=chemist", "pharmacy drugstore drug store chemist"},
    {"police", "amenity=police", "police station"},
    {"fire_station", "amenity=fire_station", "fire station department"},
    {"shelter", "amenity=shelter emergency=assembly_point social_facility=shelter", "shelter evacuation"},
    {"gas", "amenity=fuel", "gas station fuel petrol"},
    {"grocery", "shop=supermarket shop=grocery shop=convenience", "grocery supermarket food store convenience"},
    {"hardware", "shop=hardware shop=doityourself", "hardware store"},
    {"drinking_water", "amenity=drinking_water man_made=water_well", "drinking water fountain well"},
    {"vet", "amenity=veterinary", "vet vets veterinary veterinarian animal"},
    {"community_centre", "amenity=community_centre", "community center centre"},
};
#define NKIT (sizeof KIT / sizeof *KIT)

// ------------------------------------------------------------------------------------------------ roads.bin

#define MAGIC "TKROADS"
#define VERSION 1

// clang-format off
enum {
  S_STR, S_LABEL, S_VERT, S_VFLAG, S_ADJ0, S_ADJ, S_EDGE, S_GEOM, S_RESTR, S_EXIT, S_GRID0, S_GRID, S_DOC, S_LINE,
  S_HOUSE, S_TOK, S_POST, NSECT
};
// clang-format on

typedef struct {
  char magic[8];
  uint32_t version, nv, ne, nr, nx, ndoc, nline, nhouse, ntok, gw, gh;
  int32_t glat, glon, gcell, minlat, maxlat;
  float carmax;  // the fastest any road goes by car, m/s, for A*'s estimate
  uint64_t off[NSECT], len[NSECT];
} head;

typedef struct {
  uint32_t name, ref, dest, dref;
} label;

typedef struct {
  uint32_t u, v;
  float len;      // metres
  uint32_t geom;  // its points between u and v: geom from this to the next edge's
  uint32_t label;
  uint8_t speed;  // by car, km/h
  uint8_t cls;    // in CLASSES
  uint16_t flags;
} edge;

// clang-format off
enum {
  CAR_FWD = 1, CAR_BWD = 2, BIKE_FWD = 4, BIKE_BWD = 8, FOOT_FWD = 16, FOOT_BWD = 32, ROUND = 64, CAR_SNAP = 128,
  BIKE_SNAP = 256, FOOT_SNAP = 512, BIKE_PUSH = 1024, BIKE_LANE = 2048
};
// clang-format on
enum { CAR, BIKE, FOOT };
#define FWD(m) (CAR_FWD << 2 * (m))
#define BWD(m) (CAR_BWD << 2 * (m))
#define GOES(m, d) ((d) ? BWD(m) : FWD(m))
#define SNAP(m) (CAR_SNAP << (m))

enum { V_BARRIER = 1, V_RESTR = 2 };
enum { R_ONLY = 1, R_CAR = 2, R_BIKE = 4 };

typedef struct {
  uint32_t via, from, to, kind;
} restr;

typedef struct {
  uint32_t v, ref;
} exitref;

typedef struct {
  int32_t lat, lon;
  uint32_t name, cat, house, street, city, postcode, pop;
  uint8_t kind, rank, kit, pad;
} sdoc;
enum { D_PLACE = 1, D_POI, D_STREET };

typedef struct {
  uint32_t street, city, postcode, first;  // its houses: from first to the next line's
} sline;

typedef struct {
  int32_t lat, lon;
  uint32_t house;
} shouse;

typedef struct {
  uint32_t s, docs, lines, ndocs, nlines;  // offsets in post, and how many in each
} stok;

// ------------------------------------------------------------------------------------------------ search words

// Called with each word; extra: a word made from two, which a search may match but needn't
typedef void (*wordfn)(void *ctx, const char *w, size_t n, int extra);

// Latin letters with accents, U+00C0 to U+017F, as people type them without; "" splits words (× and ÷)
// clang-format off
static const char *const FOLD[192] = {
    "a", "a", "a",  "a",  "a", "a", "ae", "c", "e", "e", "e", "e", "i", "i", "i",  "i",
    "d", "n", "o",  "o",  "o", "o", "o",  "",  "o", "u", "u", "u", "u", "y", "th", "ss",
    "a", "a", "a",  "a",  "a", "a", "ae", "c", "e", "e", "e", "e", "i", "i", "i",  "i",
    "d", "n", "o",  "o",  "o", "o", "o",  "",  "o", "u", "u", "u", "u", "y", "th", "y",
    "a", "a", "a",  "a",  "a", "a", "c",  "c", "c", "c", "c", "c", "c", "c", "d",  "d",
    "d", "d", "e",  "e",  "e", "e", "e",  "e", "e", "e", "e", "e", "g", "g", "g",  "g",
    "g", "g", "g",  "g",  "h", "h", "h",  "h", "i", "i", "i", "i", "i", "i", "i",  "i",
    "i", "i", "ij", "ij", "j", "j", "k",  "k", "k", "l", "l", "l", "l", "l", "l",  "l",
    "l", "l", "l",  "n",  "n", "n", "n",  "n", "n", "n", "n", "n", "o", "o", "o",  "o",
    "o", "o", "oe", "oe", "r", "r", "r",  "r", "r", "r", "s", "s", "s", "s", "s",  "s",
    "s", "s", "t",  "t",  "t", "t", "t",  "t", "u", "u", "u", "u", "u", "u", "u",  "u",
    "u", "u", "u",  "u",  "w", "w", "y",  "y", "y", "z", "z", "z", "z", "z", "z",  "s",
};
// clang-format on

// Words of addresses written two ways, with the one form both are searched by, in strcmp's order
// clang-format off
static const struct {
  const char *full, *abbr;
} SHORT[] = {
    {"avenue", "ave"},   {"boulevard", "blvd"}, {"circle", "cir"},    {"court", "ct"},      {"drive", "dr"},
    {"east", "e"},       {"eighth", "8th"},     {"expressway", "expy"}, {"fifth", "5th"},   {"first", "1st"},
    {"fort", "ft"},      {"fourth", "4th"},     {"freeway", "fwy"},   {"heights", "hts"},   {"highway", "hwy"},
    {"lane", "ln"},      {"mount", "mt"},       {"mountain", "mtn"},  {"ninth", "9th"},     {"north", "n"},
    {"northeast", "ne"}, {"northwest", "nw"},   {"parkway", "pkwy"},  {"place", "pl"},      {"road", "rd"},
    {"route", "rte"},    {"saint", "st"},       {"second", "2nd"},    {"seventh", "7th"},   {"sixth", "6th"},
    {"south", "s"},      {"southeast", "se"},   {"southwest", "sw"},  {"square", "sq"},     {"street", "st"},
    {"tenth", "10th"},   {"terrace", "ter"},    {"third", "3rd"},     {"trail", "trl"},     {"turnpike", "tpke"},
    {"west", "w"},
};
// clang-format on
#define NSHORT (sizeof SHORT / sizeof *SHORT)

static void emit(const char *w, size_t n, wordfn fn, void *ctx) {
  size_t lo = 0, hi = NSHORT;
  while (lo < hi) {
    size_t mid = (lo + hi) / 2;
    int c = strncmp(SHORT[mid].full, w, n);
    if (!c && SHORT[mid].full[n]) c = 1;
    if (!c) {
      fn(ctx, SHORT[mid].abbr, strlen(SHORT[mid].abbr), 0);
      return;
    }
    if (c < 0)
      lo = mid + 1;
    else
      hi = mid;
  }
  fn(ctx, w, n, 0);
}

// A word's end. A road's number written with a space or a dash, like CG-2 or I 95, is also found run together: "cg2".
static void endword(const char *w, size_t n, char *prev, size_t *pn, int seps, wordfn fn, void *ctx) {
  emit(w, n, fn, ctx);
  int digits = 1, letters = 1;
  for (size_t i = 0; i < n; i++) {
    digits &= w[i] >= '0' && w[i] <= '9';
    letters &= w[i] >= 'a' && w[i] <= 'z';
  }
  if (digits && *pn && seps == 1 && n < 20) {
    char j[24];
    memcpy(j, prev, *pn);
    memcpy(j + *pn, w, n);
    fn(ctx, j, *pn + n, 1);
  }
  *pn = letters && n <= 3 ? n : 0;
  if (*pn) memcpy(prev, w, n);
}

// Splits text into the words search compares: in lower case, without accents, abbreviated one way
static void words(const char *s, wordfn fn, void *ctx) {
  char w[100], prev[4];
  size_t n = 0, pn = 0;
  int seps = 0;  // what's between this word and the last: one space or dash is 1
  for (const uint8_t *p = (const uint8_t *)s;;) {
    uint32_t c = *p;
    size_t len = 1;
    if (c >= 0x80) {
      len = c >= 0xF0 && c <= 0xF4 ? 4 : c >= 0xE0 && c <= 0xEF ? 3 : c >= 0xC2 && c <= 0xDF ? 2 : 0;
      for (size_t i = 1; i < len; i++)
        if ((p[i] & 0xC0) != 0x80) len = 0;
      if (len) {
        c = len == 2 ? (c & 0x1F) << 6 | (p[1] & 0x3F)
            : len == 3
                ? (c & 0x0F) << 12 | (uint32_t)(p[1] & 0x3F) << 6 | (p[2] & 0x3F)
                : (c & 0x07) << 18 | (uint32_t)(p[1] & 0x3F) << 12 | (uint32_t)(p[2] & 0x3F) << 6 | (p[3] & 0x3F);
      } else {
        c = 0xFFFD;
        len = 1;
      }
    }
    if (!c) break;
    const uint8_t *at = p;
    p += len;
    if (c < 0x80) {
      if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) {
        if (n < sizeof w - 1) w[n++] = (char)c;
        continue;
      }
      if (c >= 'A' && c <= 'Z') {
        if (n < sizeof w - 1) w[n++] = (char)(c + 32);
        continue;
      }
      if (c == '\'') continue;  // O'Brien, Macy's
    } else if (c == 0x2018 || c == 0x2019) {
      continue;
    } else if (c >= 0xC0 && c <= 0x17F) {
      const char *f = FOLD[c - 0xC0];
      size_t fl = strlen(f);
      if (fl) {
        if (n + fl < sizeof w) {
          memcpy(w + n, f, fl);
          n += fl;
        }
        continue;
      }
    } else if (!(c < 0xC0 || (c >= 0x2000 && c <= 0x206F) || (c >= 0x2190 && c <= 0x2BFF) ||  // punctuation, symbols
                 (c >= 0x3000 && c <= 0x303F) || (c >= 0xFE00 && c <= 0xFE0F) || (c >= 0xFF00 && c <= 0xFF0F) ||
                 c == 0xFFFD || (c >= 0x1F000 && c <= 0x1FAFF) || c >= 0xE0000)) {  // and emoji
      // other letters as they are, Greek and Cyrillic in lower case
      if (c >= 0x391 && c <= 0x3A9)
        c += 0x20;
      else if (c >= 0x410 && c <= 0x42F)
        c += 0x20;
      else if (c >= 0x400 && c <= 0x40F)
        c += 0x50;
      uint8_t u[4];
      size_t ul = c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
      if (ul == 2) {
        u[0] = (uint8_t)(0xC0 | c >> 6);
        u[1] = (uint8_t)(0x80 | (c & 0x3F));
      } else if (ul == 3) {
        u[0] = (uint8_t)(0xE0 | c >> 12);
        u[1] = (uint8_t)(0x80 | (c >> 6 & 0x3F));
        u[2] = (uint8_t)(0x80 | (c & 0x3F));
      } else
        memcpy(u, at, 4);
      if (n + ul < sizeof w) {
        memcpy(w + n, u, ul);
        n += ul;
      }
      continue;
    }
    if (n) endword(w, n, prev, &pn, seps, fn, ctx), seps = 0;
    n = 0;
    seps += c == ' ' || c == '-' ? 1 : 2;
  }
  if (n) endword(w, n, prev, &pn, seps, fn, ctx);
}

// The words that find a point of interest by its kind: its tag's value, and the kit page's words for it
static void catwords(const char *cat, int kit, wordfn fn, void *ctx) {
  const char *eq = strchr(cat, '=');
  if (eq) {
    char v[80];
    size_t i = 0;
    for (const char *p = eq + 1; *p && i < sizeof v - 1; p++) v[i++] = *p == '_' ? ' ' : *p;
    v[i] = 0;
    words(v, fn, ctx);
  }
  if (kit > 0 && (size_t)kit < NKIT) words(KIT[kit].words, fn, ctx);
}

// ------------------------------------------------------------------------------------------------ JSON

typedef struct {
  char *p;
  size_t n, cap;
  int bad;
} jbuf;

static void jraw(jbuf *j, const char *s, size_t n) {
  if (j->bad) return;
  if (j->n + n + 1 > j->cap) {
    size_t c = j->cap ? j->cap * 2 : 4096;
    while (c < j->n + n + 1) c *= 2;
    char *p = realloc(j->p, c);
    if (!p) {
      j->bad = 1;
      return;
    }
    j->p = p;
    j->cap = c;
  }
  memcpy(j->p + j->n, s, n);
  j->n += n;
  j->p[j->n] = 0;
}

static void jlit(jbuf *j, const char *s) { jraw(j, s, strlen(s)); }

// A string in quotes, any bytes that aren't UTF-8 as U+FFFD
static void jstr(jbuf *j, const char *s) {
  jlit(j, "\"");
  for (const uint8_t *p = (const uint8_t *)s; *p; p++) {
    uint8_t c = *p;
    if (c == '"' || c == '\\') {
      char e[3] = {'\\', (char)c, 0};
      jlit(j, e);
    } else if (c < 0x20) {
      char e[8];
      snprintf(e, sizeof e, "\\u%04x", c);
      jlit(j, e);
    } else if (c < 0x80) {
      jraw(j, (const char *)p, 1);
    } else {
      size_t n = c >= 0xF0 && c <= 0xF4 ? 4 : c >= 0xE0 && c <= 0xEF ? 3 : c >= 0xC2 && c <= 0xDF ? 2 : 0;
      for (size_t i = 1; i < n; i++)
        if ((p[i] & 0xC0) != 0x80) n = 0;
      if (n) {
        jraw(j, (const char *)p, n);
        p += n - 1;
      } else
        jlit(j, "\\ufffd");
    }
  }
  jlit(j, "\"");
}

// A number with this many places after the point, the same whatever the phone's language
static void jnum(jbuf *j, double v, int places) {
  static const double scale[] = {1, 10, 100, 1000, 1e4, 1e5, 1e6, 1e7};
  if (!isfinite(v) || fabs(v) * scale[places] > 9e15) {
    jlit(j, "null");
    return;
  }
  long long x = llround(v * scale[places]);
  unsigned long long u = x < 0 ? 0ULL - (unsigned long long)x : (unsigned long long)x;
  char buf[40], *p = buf + sizeof buf;
  *--p = 0;
  int i = 0;
  do {
    if (places && i == places) *--p = '.';
    *--p = (char)('0' + u % 10);
    u /= 10;
    i++;
  } while (u || i <= places);
  if (x < 0) *--p = '-';
  jlit(j, p);
}

static void jkey(jbuf *j, const char *k) {
  jstr(j, k);
  jlit(j, ":");
}

static char *jdone(jbuf *j) {
  if (j->bad || !j->p) {
    free(j->p);
    return NULL;
  }
  return j->p;
}

// ------------------------------------------------------------------------------------------------ geometry

static double seglen(int32_t la1, int32_t lo1, int32_t la2, int32_t lo2) {
  double y = (double)la2 - la1, x = (double)lo2 - lo1;
  if (x > 1.8e9) x -= 3.6e9;
  if (x < -1.8e9) x += 3.6e9;
  x *= cos(((double)la1 + la2) * (0.5e-7 * PI / 180));
  return sqrt(x * x + y * y) * (1e-7 * M_PER_DEG);
}

// Degrees from north, clockwise
static double bearing(int32_t la1, int32_t lo1, int32_t la2, int32_t lo2) {
  double y = (double)la2 - la1, x = ((double)lo2 - lo1) * cos(((double)la1 + la2) * (0.5e-7 * PI / 180));
  double b = atan2(x, y) * 180 / PI;
  return b < 0 ? b + 360 : b;
}

// From one bearing to another: right is more than 0, left less, to 180 either way
static double turnof(double from, double to) { return fmod(to - from + 540, 360) - 180; }

// ------------------------------------------------------------------------------------------------ building

typedef struct {
  uint64_t off;
  uint32_t len;
  int kind, file;
} blob;
enum { B_NODES = 1, B_WAYS = 2, B_RELS = 4, B_EMPTY = 8 };

typedef struct {
  int64_t id;
  uint32_t refs, n, label;
  uint16_t flags;
  uint8_t speed, cls;
} rway;

enum { FROM_NODE, FROM_WAY, FROM_REL };
#define F_ADDR 8  // in a feature's kind: it has an address

typedef struct {
  int32_t lat, lon;
  uint32_t refs, n;  // a way's nodes in refs, or a relation's ways in relways
  uint32_t name, cat, house, street, city, postcode, pop;
  uint8_t kind, rank, kit, src;
} feat;

typedef struct {
  int64_t from, via, to;
  uint32_t kind;
} rrestr;

typedef struct {
  int64_t id;
  uint32_t refs, n;
} mway;

typedef struct {
  uint32_t node, ref;
} rexit;

typedef struct {
  str v[NKEYS];
  int8_t set[NKEYS];
  int n;
} tagset;

// An extract, and where its blocks are in blobs
typedef struct {
  int fd, sorted;
  uint64_t size;
  size_t from, to;
} input;

// The ids an extract kept, when there are several: neighbors' extracts each have what crosses the border between
// them, which the first to have it keeps. Those of the extracts before the one being read are sorted, and come first.
typedef struct {
  vec ids;
  size_t old;
} seen;

typedef struct {
  input in[FILES];
  int nin;
  const char *err, *big;  // big: the folder for scratch files, for extracts too big to hold in memory, or NULL
  int (*progress)(void *, double);
  void *ctx;
  uint64_t read, toread;
  double shown;
  vec blobs;
  uint8_t *zbuf, *raw;
  size_t zcap, rawcap;
  // the block being read
  vec strs;
  int8_t *keys;
  size_t nkeys;
  int64_t latoff, lonoff;
  int64_t gran;
  tagset tags;
  // nodes come in order: where the last was found in needed
  int inorder;
  uint64_t last;
  size_t cur;
  pool str;
  tuples labels;
  vec refs, rways, feats, restrs, relways, members, mways, needed, coords, exits;
  uint8_t *nflags;
  seen srels, sways, snodes;
} build;

static int fail(build *b, const char *err) {
  if (!b->err) b->err = err;
  return 0;
}

static int tick(build *b, double done) {
  if (done < b->shown + 0.005 && done < 1) return 1;
  b->shown = done;
  return b->progress && b->progress(b->ctx, done) ? fail(b, "stopped") : 1;
}

static int pread_all(int fd, void *buf, size_t n, uint64_t off) {
  for (char *p = buf; n;) {
    ssize_t r = pread(fd, p, n, (off_t)off);
    if (r < 0 && errno == EINTR) continue;
    if (r <= 0) return 0;
    p += r;
    n -= (size_t)r;
    off += (uint64_t)r;
  }
  return 1;
}

// A blob's bytes, decompressed
static int unblob(build *b, int fd, uint64_t off, uint32_t len, pb *out) {
  if (len > b->zcap) {
    free(b->zbuf);
    b->zcap = 0;
    if (!(b->zbuf = malloc(len))) return fail(b, "memory");
    b->zcap = len;
  }
  if (!pread_all(fd, b->zbuf, len, off)) return fail(b, "damaged");
  pb p = {b->zbuf, b->zbuf + len}, s, data = {0};
  uint32_t f;
  uint64_t v, size = 0;
  int t, zlib = -1;
  while ((t = pnext(&p, &f, &v, &s)) > 0) {
    if (t == 2 && f == 1) {
      data = s;
      zlib = 0;
    } else if (t == 2 && f == 3) {
      data = s;
      zlib = 1;
    } else if (t == 2 && f >= 4)
      return fail(b, "unreadable");  // compressed some other way than Geofabrik's
    else if (t == 1 && f == 2)
      size = v;
  }
  if (t < 0 || zlib < 0) return fail(b, "damaged");
  if (!zlib) {
    *out = data;
    return 1;
  }
  if (!size || size > 32 << 20) return fail(b, "damaged");
  if (size > b->rawcap) {
    free(b->raw);
    b->rawcap = 0;
    if (!(b->raw = malloc(size))) return fail(b, "memory");
    b->rawcap = size;
  }
  uLongf n = (uLongf)size;
  if (uncompress(b->raw, &n, data.p, (uLong)(data.e - data.p)) != Z_OK || n != size) return fail(b, "damaged");
  out->p = b->raw;
  out->e = b->raw + n;
  return 1;
}

// The file's header: what a reader must understand to read it, and whether it's sorted, as Geofabrik's are
static int header(build *b, input *in, pb data) {
  pb p = data, s;
  uint32_t f;
  uint64_t v;
  int t;
  while ((t = pnext(&p, &f, &v, &s)) > 0) {
    if (t != 2) continue;
    str x = {(const char *)s.p, (uint32_t)(s.e - s.p)};
    if (f == 4 && !isany(x, "OsmSchema-V0.6 DenseNodes")) return fail(b, "unreadable");
    if (f == 5 && is(x, "Sort.Type_then_ID")) in->sorted = 1;
  }
  return t < 0 ? fail(b, "damaged") : 1;
}

// Where each block of data is in extract k
static int index_blobs(build *b, int k) {
  input *in = &b->in[k];
  uint8_t *hb = malloc(65536);
  if (!hb) return fail(b, "memory");
  int ok = 1;
  in->from = b->blobs.n;
  for (uint64_t off = 0; ok && off < in->size;) {
    uint8_t l[4];
    if (in->size - off < 4 || !pread_all(in->fd, l, 4, off)) {
      ok = fail(b, "damaged");
      break;
    }
    uint32_t hl = (uint32_t)l[0] << 24 | (uint32_t)l[1] << 16 | (uint32_t)l[2] << 8 | l[3];
    if (!hl || hl > 65536 || in->size - off - 4 < hl || !pread_all(in->fd, hb, hl, off + 4)) {
      ok = fail(b, "damaged");
      break;
    }
    pb p = {hb, hb + hl}, s;
    uint32_t f;
    uint64_t v, len = 0;
    int t, type = 0, sized = 0;
    while ((t = pnext(&p, &f, &v, &s)) > 0) {
      if (t == 2 && f == 1) {
        str x = {(const char *)s.p, (uint32_t)(s.e - s.p)};
        type = is(x, "OSMData") ? 1 : is(x, "OSMHeader") ? 2 : 0;
      } else if (t == 1 && f == 3) {
        len = v;
        sized = 1;
      }
    }
    uint64_t at = off + 4 + hl;
    if (t < 0 || !sized || len > 32 << 20 || in->size - at < len) {
      ok = fail(b, "damaged");
      break;
    }
    if (type == 1) {
      blob *x = vpush(&b->blobs);
      if (!x) {
        ok = fail(b, "memory");
        break;
      }
      x->off = at;
      x->len = (uint32_t)len;
      x->kind = 0;
      x->file = k;
    } else if (type == 2) {
      pb data;
      ok = unblob(b, in->fd, at, (uint32_t)len, &data) && header(b, in, data);
    }
    off = at + len;
  }
  in->to = b->blobs.n;
  free(hb);
  return ok;
}

static int keyof(const char *s, uint32_t n) {
  int lo = 0, hi = NKEYS;
  while (lo < hi) {
    int mid = (lo + hi) / 2;
    size_t kn = strlen(KEYS[mid]);
    int c = memcmp(s, KEYS[mid], n < kn ? n : kn);
    if (!c) c = n < kn ? -1 : n > kn;
    if (!c) return mid;
    if (c < 0)
      hi = mid;
    else
      lo = mid + 1;
  }
  return -1;
}

// A block's strings, and how it keeps coordinates
static int block(build *b, pb data) {
  b->strs.n = 0;
  b->gran = 100;
  b->latoff = b->lonoff = 0;
  pb p = data, s;
  uint32_t f;
  uint64_t v;
  int t;
  while ((t = pnext(&p, &f, &v, &s)) > 0) {
    if (t == 2 && f == 1) {
      pb q = s, e;
      uint32_t g;
      uint64_t w;
      int u;
      while ((u = pnext(&q, &g, &w, &e)) > 0) {
        if (u != 2 || g != 1) continue;
        str *x = vpush(&b->strs);
        if (!x) return fail(b, "memory");
        x->s = (const char *)e.p;
        x->n = (uint32_t)(e.e - e.p);
      }
      if (u < 0) return fail(b, "damaged");
    } else if (t == 1 && f == 17)
      b->gran = (int64_t)v;
    else if (t == 1 && f == 19)
      b->latoff = (int64_t)v;
    else if (t == 1 && f == 20)
      b->lonoff = (int64_t)v;
  }
  if (t < 0 || b->gran <= 0 || b->gran > 1000000 || llabs(b->latoff) > (INT64_C(1) << 50) ||
      llabs(b->lonoff) > (INT64_C(1) << 50))
    return fail(b, "damaged");
  if (b->strs.n > b->nkeys) {
    free(b->keys);
    b->nkeys = 0;
    if (!(b->keys = malloc(b->strs.n))) return fail(b, "memory");
    b->nkeys = b->strs.n;
  }
  for (size_t i = 0; i < b->strs.n; i++) b->keys[i] = (int8_t)keyof(VA(b->strs, str)[i].s, VA(b->strs, str)[i].n);
  return 1;
}

typedef int (*handler)(build *b, uint32_t field, pb entity);

// Calls fn for each entity in the block's groups whose field is one of those in want, a bit for each
static int groups(build *b, pb data, uint32_t want, handler fn) {
  pb p = data, g;
  uint32_t f;
  uint64_t v;
  int t;
  while ((t = pnext(&p, &f, &v, &g)) > 0) {
    if (t != 2 || f != 2) continue;
    pb q = g, e;
    uint32_t h;
    uint64_t w;
    int u;
    while ((u = pnext(&q, &h, &w, &e)) > 0)
      if (u == 2 && h < 32 && (want >> h & 1) && !fn(b, h, e)) return 0;
    if (u < 0) return fail(b, "damaged");
  }
  return t < 0 ? fail(b, "damaged") : 1;
}

// What a block holds: nodes, ways or relations
static int kind(build *b, size_t i) {
  blob *x = &VA(b->blobs, blob)[i];
  if (x->kind) return x->kind;
  pb data, p, g, q, e;
  if (!unblob(b, b->in[x->file].fd, x->off, x->len, &data)) return -1;
  uint32_t f, h;
  uint64_t v, w;
  int t, u, k = 0;
  for (p = data; (t = pnext(&p, &f, &v, &g)) > 0;) {
    if (t != 2 || f != 2) continue;
    for (q = g; (u = pnext(&q, &h, &w, &e)) > 0;)
      k |= h == 1 || h == 2 ? B_NODES : h == 3 ? B_WAYS : h == 4 ? B_RELS : 0;
    if (u < 0) {
      fail(b, "damaged");
      return -1;
    }
  }
  if (t < 0) {
    fail(b, "damaged");
    return -1;
  }
  return x->kind = k ? k : B_EMPTY;
}

// In a sorted extract, whose blocks are those from lo to hi, the first block with any of these kinds in it
static size_t first(build *b, size_t lo, size_t hi, int kinds) {
  while (lo < hi) {
    size_t mid = lo + (hi - lo) / 2;
    int k = kind(b, mid);
    if (k < 0) return SIZE_MAX;
    if (k & kinds)
      hi = mid;
    else
      lo = mid + 1;
  }
  return lo;
}

static int pass(build *b, size_t from, size_t to, uint32_t want, handler fn) {
  for (size_t i = from; i < to; i++) {
    blob x = VA(b->blobs, blob)[i];
    pb data;
    if (!unblob(b, b->in[x.file].fd, x.off, x.len, &data) || !block(b, data) || !groups(b, data, want, fn)) return 0;
    b->read += x.len;
    if (!tick(b, 0.8 * (double)b->read / (double)(b->toread ? b->toread : 1))) return 0;
  }
  return 1;
}

static void tclear(tagset *t) {
  for (int i = 0; i < t->n; i++) t->v[t->set[i]].n = 0;
  t->n = 0;
}

static void tput(tagset *t, int k, str v) {
  if (!v.n) return;
  if (!t->v[k].n) t->set[t->n++] = (int8_t)k;
  t->v[k] = v;
}

// An entity's tags, from its keys and values: numbers in the block's strings
static int tags(build *b, pb keys, pb vals) {
  tclear(&b->tags);
  while (keys.p < keys.e) {
    uint64_t k, v;
    if (!pvar(&keys, &k) || !pvar(&vals, &v) || k >= b->strs.n || v >= b->strs.n) return fail(b, "damaged");
    if (b->keys[k] >= 0) tput(&b->tags, b->keys[k], VA(b->strs, str)[v]);
  }
  return 1;
}

static int classof(str v) {
  for (int c = 1; c < NCLASS; c++)
    if (is(v, CLASSES[c].name)) return c;
  return 0;
}

static int blocked(str v) {
  return isany(v, "no private agricultural forestry emergency military restricted delivery permit");
}

static int allowed(str v) { return isany(v, "yes designated permissive destination customers"); }

static int maxspeed(str v) {
  if (!v.n) return 0;
  if (is(v, "none")) return 130;
  if (is(v, "walk")) return 6;
  int n = 0;
  for (uint32_t i = 0; i < v.n && v.s[i] >= '0' && v.s[i] <= '9' && n < 1000; i++) n = n * 10 + v.s[i] - '0';
  if (n) return has(v, "mph") ? n * 1609 / 1000 : n;
  if (has(v, "living_street")) return 20;
  if (has(v, "urban")) return 50;
  if (has(v, "rural")) return 90;
  if (has(v, "motorway")) return 120;
  return 0;
}

// A way that's a road or a path: who may go along it, which ways, how fast. 1 if it is one, 0 if not, -1 on error.
static int road(build *b, rway *w) {
  str *t = b->tags.v;
  int c = classof(t[K_HIGHWAY]);
  if (!c) return 0;
  int car = CLASSES[c].car > 0;
  str ca = t[K_MOTORCAR].n        ? t[K_MOTORCAR]
           : t[K_MOTOR_VEHICLE].n ? t[K_MOTOR_VEHICLE]
           : t[K_VEHICLE].n       ? t[K_VEHICLE]
                                  : t[K_ACCESS];
  if (blocked(ca) || (c == SERVICE && is(t[K_SERVICE], "emergency_access"))) car = 0;
  int foot = CLASSES[c].foot;
  if (t[K_FOOT].n)
    foot = blocked(t[K_FOOT]) || is(t[K_FOOT], "use_sidepath") ? 0 : allowed(t[K_FOOT]) ? 1 : foot;
  else if (blocked(t[K_ACCESS]))
    foot = 0;
  // bikes everywhere but motorways, pushed where only walking is allowed
  int bike = c != MOTORWAY && c != MOTORWAY_LINK,
      push = c == PEDESTRIAN || c == FOOTWAY || c == STEPS || c == BRIDLEWAY;
  str bi = t[K_BICYCLE];
  if (bi.n) {
    if (blocked(bi) || is(bi, "use_sidepath"))
      bike = 0;
    else if (is(bi, "dismount"))
      push = 1;
    else if (allowed(bi) && c != STEPS) {
      bike = 1;
      push = 0;
    }
  } else if (blocked(t[K_VEHICLE].n ? t[K_VEHICLE] : t[K_ACCESS]))
    bike = 0;
  if (is(t[K_MOTORROAD], "yes")) foot = bike = 0;
  int fwd = 1, bwd = 1, round = isany(t[K_JUNCTION], "roundabout circular");
  str ow = t[K_ONEWAY];
  if (isany(ow, "yes true 1"))
    bwd = 0;
  else if (isany(ow, "-1 reverse"))
    fwd = 0;
  else if (isany(ow, "reversible alternating"))
    car = 0;
  else if (!isany(ow, "no false 0") && (c == MOTORWAY || round))
    bwd = 0;
  int bfwd = fwd, bbwd = bwd, ffwd = 1, fbwd = 1;
  str ob = t[K_ONEWAY_BIKE];
  if (isany(ob, "no false 0") || has(t[K_CYCLEWAY], "opposite"))
    bfwd = bbwd = 1;
  else if (isany(ob, "yes true 1")) {
    bfwd = 1;
    bbwd = 0;
  } else if (is(ob, "-1")) {
    bfwd = 0;
    bbwd = 1;
  }
  if (push) bfwd = bbwd = 1;  // pushed, a bike goes either way, as walkers do
  if (isany(t[K_ONEWAY_FOOT], "yes true 1"))
    fbwd = 0;
  else if (is(t[K_ONEWAY_FOOT], "-1"))
    ffwd = 0;
  if (!car && !foot && !bike) return 0;
  int speed = CLASSES[c].car, max = maxspeed(t[K_MAXSPEED]) * 9 / 10;
  if (c == SERVICE && isany(t[K_SERVICE], "parking_aisle driveway")) speed = 10;
  if (max && max < speed) speed = max;
  if (speed < 5) speed = 5;
  w->speed = car ? (uint8_t)speed : 0;
  w->cls = (uint8_t)c;
  w->flags = (uint16_t)((car && fwd ? CAR_FWD : 0) | (car && bwd ? CAR_BWD : 0) | (bike && bfwd ? BIKE_FWD : 0) |
                        (bike && bbwd ? BIKE_BWD : 0) | (foot && ffwd ? FOOT_FWD : 0) | (foot && fbwd ? FOOT_BWD : 0) |
                        (round ? ROUND : 0) | (bike && push ? BIKE_PUSH : 0) |
                        (bike && !push && (is(bi, "designated") || c == CYCLEWAY) ? BIKE_LANE : 0));
  uint32_t l[4] = {padds(&b->str, t[K_NAME]), padds(&b->str, t[K_REF]), padds(&b->str, t[K_DESTINATION]),
                   padds(&b->str, t[K_DESTREF])};
  if (l[0] == NONE || l[1] == NONE || l[2] == NONE || l[3] == NONE || (w->label = tadd(&b->labels, l)) == NONE) {
    fail(b, "memory");
    return -1;
  }
  return 1;
}

static const int CATKEYS[] = {K_SOCIAL_FACILITY, K_AMENITY, K_HEALTHCARE, K_EMERGENCY,        K_SHOP,
                              K_TOURISM,         K_LEISURE, K_OFFICE,     K_HISTORIC,         K_MAN_MADE,
                              K_NATURAL,         K_AEROWAY, K_RAILWAY,    K_PUBLIC_TRANSPORT, K_BUILDING};

// A point of interest's kind, as "key=value" in out, and which of the kit page's Nearest kinds it is; 0 if none.
// Without a name, only the kinds Nearest finds count.
static int category(build *b, char *out, size_t cap, int *kit) {
  str *t = b->tags.v;
  for (size_t i = 0; i < sizeof CATKEYS / sizeof *CATKEYS; i++) {
    int k = CATKEYS[i];
    str v = t[k];
    if (!v.n || is(v, "no")) continue;
    if (k == K_SOCIAL_FACILITY && !is(v, "shelter")) continue;
    if (k == K_EMERGENCY && !isany(v, "assembly_point ambulance_station")) continue;
    if (k == K_RAILWAY && !isany(v, "station halt")) continue;
    if (k == K_PUBLIC_TRANSPORT && !is(v, "station")) continue;
    if (k == K_AEROWAY && !isany(v, "aerodrome terminal heliport")) continue;
    int n = snprintf(out, cap, "%s=%.*s", KEYS[k], (int)(v.n > 64 ? 64 : v.n), v.s);
    if (n <= 0 || (size_t)n >= cap) continue;
    *kit = 0;
    for (size_t j = 1; j < NKIT; j++)
      if (isany((str){out, (uint32_t)n}, KIT[j].tags)) *kit = (int)j;
    if (!t[K_NAME].n && !*kit) continue;
    return n;
  }
  return 0;
}

// What a node, way or relation adds to search: a place, a point of interest, an address. 1 if any, 0 if not, -1 on
// error.
static int feature(build *b, feat *f) {
  str *t = b->tags.v;
  memset(f, 0, sizeof *f);
  if (t[K_NAME].n && t[K_PLACE].n) {
    for (size_t r = 1; r < NPLACE; r++)
      if (is(t[K_PLACE], PLACES[r])) f->rank = (uint8_t)r;
    if (f->rank) {
      f->kind = D_PLACE;
      str p = t[K_POPULATION];
      for (uint32_t i = 0; i < p.n && p.s[i] >= '0' && p.s[i] <= '9' && f->pop < 400000000; i++)
        f->pop = f->pop * 10 + (uint32_t)(p.s[i] - '0');
    }
  }
  if (!f->kind) {
    char cat[128];
    int kit = 0, n = category(b, cat, sizeof cat, &kit);
    if (n) {
      f->kind = D_POI;
      f->kit = (uint8_t)kit;
      if ((f->cat = padd(&b->str, cat, (size_t)n)) == NONE) {
        fail(b, "memory");
        return -1;
      }
    }
  }
  str street = t[K_STREET].n ? t[K_STREET] : t[K_ADDRPLACE];
  if (t[K_HOUSENUMBER].n && street.n) f->kind |= F_ADDR;
  if (!f->kind) return 0;
  f->name = padds(&b->str, t[K_NAME]);
  f->house = padds(&b->str, t[K_HOUSENUMBER]);
  f->street = padds(&b->str, street);
  f->city = padds(&b->str, t[K_CITY]);
  f->postcode = padds(&b->str, t[K_POSTCODE]);
  if (f->name == NONE || f->house == NONE || f->street == NONE || f->city == NONE || f->postcode == NONE) {
    fail(b, "memory");
    return -1;
  }
  return 1;
}

// A restriction on turning, from one way onto another at a node
static size_t lower64(const uint64_t *a, size_t n, uint64_t x) {
  size_t lo = 0, hi = n;
  while (lo < hi) {
    size_t m = lo + (hi - lo) / 2;
    if (a[m] < x)
      lo = m + 1;
    else
      hi = m;
  }
  return lo;
}

// Whether an extract read before this one kept the thing with this id
static int had(const seen *s, uint64_t id) {
  size_t i = lower64((const uint64_t *)s->ids.p, s->old, id);
  return i < s->old && VA(s->ids, uint64_t)[i] == id;
}

// Notes that this extract kept it, when there are others
static int kept(build *b, seen *s, uint64_t id) {
  if (b->nin < 2) return 1;
  uint64_t *x = vpush(&s->ids);
  if (!x) return fail(b, "memory");
  *x = id;
  return 1;
}

static int restriction(build *b, pb roles, pb ids, pb types) {
  str *t = b->tags.v, r = t[K_RESTRICTION_CAR].n ? t[K_RESTRICTION_CAR] : t[K_RESTRICTION];
  uint32_t kind = t[K_RESTRICTION_CAR].n ? R_CAR : R_CAR | R_BIKE;
  if (has(t[K_EXCEPT], "motorcar") || has(t[K_EXCEPT], "motor_vehicle")) kind &= ~(uint32_t)R_CAR;
  if (has(t[K_EXCEPT], "bicycle")) kind &= ~(uint32_t)R_BIKE;
  if (r.n > 5 && !memcmp(r.s, "only_", 5))
    kind |= R_ONLY;
  else if (!(r.n > 3 && !memcmp(r.s, "no_", 3)))
    return 1;
  if (!(kind & (R_CAR | R_BIKE))) return 1;
  uint64_t id = 0;
  int64_t from = 0, via = 0, to = 0;
  int nf = 0, nv = 0, nt = 0;
  while (ids.p < ids.e) {
    uint64_t d, role, type;
    if (!pvar(&ids, &d) || !pvar(&roles, &role) || !pvar(&types, &type) || role >= b->strs.n) return fail(b, "damaged");
    id += (uint64_t)zz(d);
    str rs = VA(b->strs, str)[role];
    if (is(rs, "from")) {
      from = (int64_t)id;
      nf += type == 1 ? 1 : 2;
    } else if (is(rs, "via")) {
      via = (int64_t)id;
      nv += type == 0 ? 1 : 2;  // through a way, which this doesn't read
    } else if (is(rs, "to")) {
      to = (int64_t)id;
      nt += type == 1 ? 1 : 2;
    }
  }
  if (nf != 1 || nv != 1 || nt != 1) return 1;
  rrestr *x = vpush(&b->restrs);
  if (!x) return fail(b, "memory");
  x->from = from;
  x->via = via;
  x->to = to;
  x->kind = kind;
  return 1;
}

static int relation(build *b, uint32_t field, pb e) {
  (void)field;
  pb p = e, s, keys = {0}, vals = {0}, roles = {0}, ids = {0}, types = {0};
  uint32_t f;
  uint64_t v, rid = 0;
  int t;
  while ((t = pnext(&p, &f, &v, &s)) > 0)
    if (t == 1 && f == 1)
      rid = v;
    else if (t == 2) {
      if (f == 2)
        keys = s;
      else if (f == 3)
        vals = s;
      else if (f == 8)
        roles = s;
      else if (f == 9)
        ids = s;
      else if (f == 10)
        types = s;
    }
  if (t < 0) return fail(b, "damaged");
  if (had(&b->srels, rid)) return 1;
  if (!tags(b, keys, vals)) return fail(b, "damaged");
  if (is(b->tags.v[K_TYPE], "restriction")) {
    size_t n = b->restrs.n;
    return restriction(b, roles, ids, types) && (b->restrs.n == n || kept(b, &b->srels, rid));
  }
  if (!is(b->tags.v[K_TYPE], "multipolygon")) return 1;
  feat ft;
  int r = feature(b, &ft);
  if (r <= 0) return r == 0;
  ft.src = FROM_REL;
  ft.refs = (uint32_t)b->relways.n;
  uint64_t id = 0;
  while (ids.p < ids.e) {
    uint64_t d, role, type;
    if (!pvar(&ids, &d) || !pvar(&roles, &role) || !pvar(&types, &type) || role >= b->strs.n) return fail(b, "damaged");
    id += (uint64_t)zz(d);
    str rs = VA(b->strs, str)[role];
    if (type != 1 || !(is(rs, "outer") || !rs.n)) continue;
    int64_t *x = vpush(&b->relways);
    if (!x) return fail(b, "memory");
    *x = (int64_t)id;
    ft.n++;
  }
  if (!ft.n) return 1;
  feat *x = vpush(&b->feats);
  if (!x) return fail(b, "memory");
  *x = ft;
  return kept(b, &b->srels, rid);
}

static int way(build *b, uint32_t field, pb e) {
  (void)field;
  pb p = e, s, keys = {0}, vals = {0}, refs = {0};
  uint32_t f;
  uint64_t v, id = 0;
  int t;
  while ((t = pnext(&p, &f, &v, &s)) > 0) {
    if (t == 1 && f == 1)
      id = v;
    else if (t == 2 && f == 2)
      keys = s;
    else if (t == 2 && f == 3)
      vals = s;
    else if (t == 2 && f == 8)
      refs = s;
  }
  if (t < 0) return fail(b, "damaged");
  if (had(&b->sways, id)) return 1;
  if (!tags(b, keys, vals)) return fail(b, "damaged");
  rway w = {0};
  feat ft = {0};
  int isroad = b->tags.n ? road(b, &w) : 0, isfeat = b->tags.n ? feature(b, &ft) : 0, member = 0;
  if (isroad < 0 || isfeat < 0) return 0;
  if (b->members.n) {
    size_t i = lower64((const uint64_t *)b->members.p, b->members.n, id);
    member = i < b->members.n && VA(b->members, uint64_t)[i] == id;
  }
  if (!isroad && !isfeat && !member) return 1;
  size_t at = b->refs.n;
  uint64_t r = 0;
  while (refs.p < refs.e) {
    uint64_t d;
    if (!pvar(&refs, &d)) return fail(b, "damaged");
    r += (uint64_t)zz(d);
    uint64_t *x = vpush(&b->refs);
    if (!x) return fail(b, "memory");
    *x = r;
  }
  size_t n = b->refs.n - at;
  if (!n) return 1;
  if (b->refs.n >= NONE) return fail(b, "memory");
  if (isroad && n >= 2) {
    rway *x = vpush(&b->rways);
    if (!x) return fail(b, "memory");
    *x = w;
    x->id = (int64_t)id;
    x->refs = (uint32_t)at;
    x->n = (uint32_t)n;
  }
  if (isfeat) {
    feat *x = vpush(&b->feats);
    if (!x) return fail(b, "memory");
    *x = ft;
    x->src = FROM_WAY;
    x->refs = (uint32_t)at;
    x->n = (uint32_t)n;
  }
  if (member) {
    mway *x = vpush(&b->mways);
    if (!x) return fail(b, "memory");
    x->id = (int64_t)id;
    x->refs = (uint32_t)at;
    x->n = (uint32_t)n;
  }
  return kept(b, &b->sways, id);
}

// A node's index in needed, or NONE. Geofabrik's nodes come in order, so it walks along; out of order, it searches.
static uint32_t find(build *b, uint64_t id) {
  const uint64_t *a = (const uint64_t *)b->needed.p;
  size_t n = b->needed.n;
  if (b->inorder && id >= b->last) {
    b->last = id;
    while (b->cur < n && a[b->cur] < id) b->cur++;
    return b->cur < n && a[b->cur] == id ? (uint32_t)b->cur : NONE;
  }
  b->inorder = 0;
  size_t i = lower64(a, n, id);
  return i < n && a[i] == id ? (uint32_t)i : NONE;
}

static int node(build *b, uint64_t id, int64_t lat, int64_t lon) {
  const int64_t limit = INT64_C(1) << 40;
  if (lat < -limit || lat > limit || lon < -limit || lon > limit) return 1;
  // nanodegrees to tenths of a microdegree
  int64_t la = (b->latoff + b->gran * lat) / 100, lo = (b->lonoff + b->gran * lon) / 100;
  if (la < -900000000 || la > 900000000 || lo < -1800000000 || lo > 1800000000) return 1;
  uint32_t i = find(b, id);
  if (i != NONE) {
    int32_t *c = (int32_t *)b->coords.p + 2 * (size_t)i;
    c[0] = (int32_t)la;
    c[1] = (int32_t)lo;
  }
  if (!b->tags.n || had(&b->snodes, id)) return 1;
  feat ft;
  int r = feature(b, &ft);
  if (r < 0) return 0;
  if (r) {
    feat *x = vpush(&b->feats);
    if (!x) return fail(b, "memory");
    *x = ft;
    x->lat = (int32_t)la;
    x->lon = (int32_t)lo;
    x->src = FROM_NODE;
  }
  if (i == NONE) return r ? kept(b, &b->snodes, id) : 1;
  str *t = b->tags.v, bar = t[K_BARRIER];
  if (bar.n) {
    str a = t[K_MOTORCAR].n ? t[K_MOTORCAR] : t[K_MOTOR_VEHICLE].n ? t[K_MOTOR_VEHICLE] : t[K_ACCESS];
    int stops = isany(bar,
                      "bollard block jersey_barrier kissing_gate stile turnstile full-height_turnstile "
                      "cycle_barrier motorcycle_barrier bus_trap sump_buster log chain")
                    ? !allowed(a)
                    : isany(bar, "gate lift_gate swing_gate") && blocked(a);
    if (stops) b->nflags[i] |= V_BARRIER;
  }
  if (is(t[K_HIGHWAY], "motorway_junction") && t[K_REF].n) {
    rexit *x = vpush(&b->exits);
    if (!x) return fail(b, "memory");
    x->node = i;
    if ((x->ref = padds(&b->str, t[K_REF])) == NONE) return fail(b, "memory");
  }
  return kept(b, &b->snodes, id);
}

static int dense(build *b, pb e) {
  pb p = e, s, ids = {0}, lats = {0}, lons = {0}, kv = {0};
  uint32_t f;
  uint64_t v;
  int t;
  while ((t = pnext(&p, &f, &v, &s)) > 0)
    if (t == 2) {
      if (f == 1)
        ids = s;
      else if (f == 8)
        lats = s;
      else if (f == 9)
        lons = s;
      else if (f == 10)
        kv = s;
    }
  if (t < 0) return fail(b, "damaged");
  uint64_t id = 0, lat = 0, lon = 0;
  while (ids.p < ids.e) {
    uint64_t a, c, d;
    if (!pvar(&ids, &a) || !pvar(&lats, &c) || !pvar(&lons, &d)) return fail(b, "damaged");
    id += (uint64_t)zz(a);
    lat += (uint64_t)zz(c);
    lon += (uint64_t)zz(d);
    tclear(&b->tags);
    while (kv.p < kv.e) {
      uint64_t k, x;
      if (!pvar(&kv, &k)) return fail(b, "damaged");
      if (!k) break;
      if (!pvar(&kv, &x) || k >= b->strs.n || x >= b->strs.n) return fail(b, "damaged");
      if (b->keys[k] >= 0) tput(&b->tags, b->keys[k], VA(b->strs, str)[x]);
    }
    if (!node(b, id, (int64_t)lat, (int64_t)lon)) return 0;
  }
  return 1;
}

static int nodes(build *b, uint32_t field, pb e) {
  if (field == 2) return dense(b, e);
  pb p = e, s, keys = {0}, vals = {0};
  uint32_t f;
  uint64_t v;
  int t;
  int64_t id = 0, lat = 0, lon = 0;
  while ((t = pnext(&p, &f, &v, &s)) > 0) {
    if (t == 1 && f == 1)
      id = zz(v);
    else if (t == 1 && f == 8)
      lat = zz(v);
    else if (t == 1 && f == 9)
      lon = zz(v);
    else if (t == 2 && f == 2)
      keys = s;
    else if (t == 2 && f == 3)
      vals = s;
  }
  if (t < 0 || !tags(b, keys, vals)) return fail(b, "damaged");
  return node(b, (uint64_t)id, lat, lon);
}

// Sorts numbers a few bits at a time, least significant first
static int sort64(build *b, uint64_t *a, size_t n) {
  if (n < 2) return 1;
  uint64_t all = 0;
  for (size_t i = 0; i < n; i++) all |= a[i];
  vec t;
  vinit(&t, 8, b->big);
  size_t *count = malloc(2048 * sizeof *count);
  if (!count || !vgrow(&t, n)) {
    free(count);
    vfree(&t);
    return fail(b, "memory");
  }
  uint64_t *src = a, *dst = (uint64_t *)t.p;
  for (int sh = 0; sh < 64 && (all >> sh); sh += 11) {
    memset(count, 0, 2048 * sizeof *count);
    for (size_t i = 0; i < n; i++) count[src[i] >> sh & 2047]++;
    for (size_t d = 0, sum = 0; d < 2048; d++) {
      size_t c = count[d];
      count[d] = sum;
      sum += c;
    }
    for (size_t i = 0; i < n; i++) dst[count[src[i] >> sh & 2047]++] = src[i];
    uint64_t *x = src;
    src = dst;
    dst = x;
  }
  if (src != a) memcpy(a, src, n * 8);
  free(count);
  vfree(&t);
  return 1;
}

static size_t unique64(uint64_t *a, size_t n) {
  size_t u = 0;
  for (size_t i = 0; i < n; i++)
    if (!u || a[i] != a[u - 1]) a[u++] = a[i];
  return u;
}

// Once an extract is read, what it kept goes in with what those before it did, in order
static int settle(build *b, seen *s) {
  if (b->nin < 2) return 1;
  if (!sort64(b, (uint64_t *)s->ids.p, s->ids.n)) return 0;
  s->ids.n = s->old = unique64((uint64_t *)s->ids.p, s->ids.n);
  return 1;
}

// The ways that relations are made of, in order, for the ways pass to keep their nodes
static int members(build *b) {
  vinit(&b->members, 8, NULL);
  size_t n = b->relways.n;
  if (!vgrow(&b->members, n + 1)) return fail(b, "memory");
  if (n) memcpy(b->members.p, b->relways.p, n * 8);
  if (!sort64(b, (uint64_t *)b->members.p, n)) return 0;
  b->members.n = unique64((uint64_t *)b->members.p, n);
  return 1;
}

// x's position in sorted a, searched for outward from a guess: a way's nodes are mostly close in number
static size_t near64(const uint64_t *a, size_t n, uint64_t x, size_t at) {
  if (!n) return 0;
  if (at >= n) at = n - 1;
  size_t lo, hi, step = 1;
  if (a[at] < x) {
    lo = hi = at + 1;
    while (hi < n && a[hi] < x) {
      lo = hi + 1;
      hi += step;
      step *= 2;
    }
    if (hi > n) hi = n;
  } else {
    lo = hi = at;
    while (lo > 0 && a[lo - 1] >= x) {
      hi = lo - 1;
      lo = lo > step ? lo - step : 0;
      step *= 2;
    }
  }
  while (lo < hi) {
    size_t m = lo + (hi - lo) / 2;
    if (a[m] < x)
      lo = m + 1;
    else
      hi = m;
  }
  return lo;
}

// The nodes the ways need, in order, and each way's nodes as indexes into them
static int need(build *b) {
  size_t n = b->refs.n;
  vinit(&b->needed, 8, b->big);
  if (!vgrow(&b->needed, n + 1)) return fail(b, "memory");
  uint64_t *a = (uint64_t *)b->needed.p, *r = (uint64_t *)b->refs.p;
  if (n) memcpy(a, r, n * 8);
  if (!sort64(b, a, n)) return 0;
  size_t u = b->needed.n = unique64(a, n);
  if (u >= NONE) return fail(b, "memory");
  for (size_t i = 0, at = 0; i < n; i++) r[i] = at = near64(a, u, r[i], at);
  vinit(&b->coords, 8, b->big);
  if (!vgrow(&b->coords, u + 1) || !(b->nflags = calloc(u + 1, 1))) return fail(b, "memory");
  int32_t *c = (int32_t *)b->coords.p;
  for (size_t i = 0; i < u; i++) {  // not found yet
    c[2 * i] = INT32_MIN;
    c[2 * i + 1] = 0;
  }
  b->coords.n = u;
  return 1;
}

#define MISSING(c, i) ((c)[2 * (size_t)(i)] == INT32_MIN)

static int bymway(const void *x, const void *y) {
  int64_t a = ((const mway *)x)->id, c = ((const mway *)y)->id;
  return a < c ? -1 : a > c;
}

// Where each way's and relation's feature is: the middle of its nodes
static void centres(build *b) {
  const uint64_t *r = (const uint64_t *)b->refs.p;
  const int32_t *c = (const int32_t *)b->coords.p;
  const mway *mw = (const mway *)b->mways.p;
  if (b->mways.n) qsort(b->mways.p, b->mways.n, sizeof(mway), bymway);
  for (size_t i = 0; i < b->feats.n; i++) {
    feat *f = &VA(b->feats, feat)[i];
    if (f->src == FROM_NODE) continue;
    double la = 0, lo = 0;
    size_t n = 0;
    // a way's nodes, or a relation's ways' nodes
    for (uint32_t k = 0; k < (f->src == FROM_WAY ? 1 : f->n); k++) {
      uint32_t from = f->refs, count = f->n;
      if (f->src == FROM_REL) {
        int64_t id = VA(b->relways, int64_t)[f->refs + k];
        size_t a = 0, z = b->mways.n;
        while (a < z) {
          size_t m = (a + z) / 2;
          if (mw[m].id < id)
            a = m + 1;
          else
            z = m;
        }
        if (a == b->mways.n || mw[a].id != id) continue;
        from = mw[a].refs;
        count = mw[a].n;
      }
      if (count > 1 && r[from] == r[from + count - 1]) count--;  // a closed way: its first node once
      for (uint32_t q = 0; q < count; q++) {
        uint64_t x = r[from + q];
        if (MISSING(c, x)) continue;
        la += c[2 * x];
        lo += c[2 * x + 1];
        n++;
      }
    }
    f->lat = n ? (int32_t)llround(la / (double)n) : INT32_MIN;
    f->lon = n ? (int32_t)llround(lo / (double)n) : 0;
  }
}

// ------------------------------------------------------------------------------------------------ the graph

typedef struct {
  uint32_t u, v, label, g0, gn, way;  // g0, gn: its points in pts
  float len;
  uint16_t flags;
  uint8_t speed, cls;
} bedge;

typedef struct {
  vec vert, edges, geom, adj0, adj, restr, exits, grid0, grid;
  uint8_t *vflag;
  uint32_t nv, ne, gw, gh;
  int32_t glat, glon, gcell, minlat, maxlat;
  float carmax;
} graph;

static void bump(uint8_t *c, size_t i, int by) {
  int v = c[i] + by;
  c[i] = (uint8_t)(v > 255 ? 255 : v);
}

static uint64_t spread(uint32_t x) {
  uint64_t v = x;
  v = (v | v << 16) & 0x0000FFFF0000FFFFull;
  v = (v | v << 8) & 0x00FF00FF00FF00FFull;
  v = (v | v << 4) & 0x0F0F0F0F0F0F0F0Full;
  v = (v | v << 2) & 0x3333333333333333ull;
  v = (v | v << 1) & 0x5555555555555555ull;
  return v;
}

typedef struct {
  uint64_t key;
  uint32_t i;
} keyed;

static int bykey(const void *x, const void *y) {
  uint64_t a = ((const keyed *)x)->key, c = ((const keyed *)y)->key;
  return a < c ? -1 : a > c;
}

typedef struct {
  build *b;
  graph *g;
  vec ev, pts;
  uint32_t *vid;
} edger;

static int addedge(edger *x, uint32_t u, uint32_t v, uint32_t g0, uint32_t gn, double len, uint32_t w) {
  const rway *r = &VA(x->b->rways, rway)[w];
  bedge *e = vpush(&x->ev);
  if (!e) return fail(x->b, "memory");
  e->u = u;
  e->v = v;
  e->g0 = g0;
  e->gn = gn;
  e->len = (float)len;
  e->label = r->label;
  e->flags = r->flags;
  e->speed = r->speed;
  e->cls = r->cls;
  e->way = w;
  return 1;
}

// An edge from vertex u to v through the points in pts from g0; a loop back to u gets a vertex in its middle, so that
// each edge has two ends
static int edgeto(edger *x, uint32_t u, uint32_t v, uint32_t g0, uint32_t gn, double len, uint32_t w) {
  if (u != v) return addedge(x, u, v, g0, gn, len, w);
  if (!gn) return 1;
  const int32_t *co = (const int32_t *)x->b->coords.p;
  uint32_t mid = g0 + gn / 2;
  uint32_t node = VA(x->pts, uint32_t)[mid];
  int32_t *p = vpush(&x->g->vert);
  if (!p) return fail(x->b, "memory");
  const int32_t *vc = (const int32_t *)x->g->vert.p;
  p[0] = co[2 * (size_t)node];
  p[1] = co[2 * (size_t)node + 1];
  uint32_t m = x->g->nv++;
  x->vid[node] = m;
  double first = 0;
  int32_t la = vc[2 * (size_t)u], lo = vc[2 * (size_t)u + 1];
  for (uint32_t i = g0; i <= mid; i++) {
    uint32_t q = VA(x->pts, uint32_t)[i];
    first += seglen(la, lo, co[2 * (size_t)q], co[2 * (size_t)q + 1]);
    la = co[2 * (size_t)q];
    lo = co[2 * (size_t)q + 1];
  }
  return addedge(x, u, m, g0, mid - g0, first, w) &&
         addedge(x, m, v, mid + 1, g0 + gn - mid - 1, len > first ? len - first : 0, w);
}

static int buildgraph(build *b, graph *g) {
  size_t nn = b->needed.n;
  const uint64_t *refs = (const uint64_t *)b->refs.p;
  const int32_t *co = (const int32_t *)b->coords.p;
  const rway *ws = (const rway *)b->rways.p;
  memset(g, 0, sizeof *g);
  // the vertices: nodes where roads meet or end, or a barrier is
  uint8_t *cnt = calloc(nn + 1, 1);
  if (!cnt) return fail(b, "memory");
  for (size_t w = 0; w < b->rways.n; w++) {
    size_t prev = SIZE_MAX;
    int start = 1;
    for (uint32_t k = 0; k < ws[w].n; k++) {
      size_t x = refs[ws[w].refs + k];
      if (MISSING(co, x)) {
        if (prev != SIZE_MAX) bump(cnt, prev, 2);
        prev = SIZE_MAX;
        start = 1;
        continue;
      }
      bump(cnt, x, start ? 3 : 1);
      start = 0;
      prev = x;
    }
    if (prev != SIZE_MAX) bump(cnt, prev, 2);
  }
  size_t nv = 0;
  for (size_t i = 0; i < nn; i++) {
    if (cnt[i] && (b->nflags[i] & V_BARRIER)) bump(cnt, i, 2);
    nv += cnt[i] >= 2;
  }
  // numbered along a curve through the region, so that roads near each other are near each other in memory
  keyed *ks = malloc((nv + 1) * sizeof *ks);
  edger x = {b, g, {0}, {0}, malloc((nn + 1) * sizeof(uint32_t))};
  vinit(&g->vert, 8, NULL);
  if (!ks || !x.vid || !vgrow(&g->vert, nv + 1)) {
    free(cnt), free(ks), free(x.vid);
    return fail(b, "memory");
  }
  for (size_t i = 0, j = 0; i < nn; i++) {
    x.vid[i] = NONE;
    if (cnt[i] < 2) continue;
    uint32_t la = (uint32_t)((int64_t)co[2 * i] + 900000000), lo = (uint32_t)((int64_t)co[2 * i + 1] + 1800000000);
    ks[j].key = spread(lo) | spread(la) << 1;
    ks[j++].i = (uint32_t)i;
  }
  free(cnt);
  qsort(ks, nv, sizeof *ks, bykey);
  for (size_t j = 0; j < nv; j++) {
    x.vid[ks[j].i] = (uint32_t)j;
    VA(g->vert, int32_t)[2 * j] = co[2 * (size_t)ks[j].i];
    VA(g->vert, int32_t)[2 * j + 1] = co[2 * (size_t)ks[j].i + 1];
  }
  g->vert.n = nv;
  g->nv = (uint32_t)nv;
  free(ks);
  // the edges: each way cut at its vertices
  vinit(&x.ev, sizeof(bedge), b->big);
  vinit(&x.pts, sizeof(uint32_t), b->big);
  int ok = 1;
  for (size_t w = 0; ok && w < b->rways.n; w++) {
    uint32_t start = NONE, g0 = (uint32_t)x.pts.n;
    size_t prev = SIZE_MAX;
    double len = 0;
    for (uint32_t k = 0; ok && k < ws[w].n; k++) {
      size_t q = refs[ws[w].refs + k];
      if (MISSING(co, q)) {  // a node the extract left out: the way stops here, and starts again at the next vertex
        if (start != NONE) x.pts.n = g0;
        start = NONE;
        prev = SIZE_MAX;
        continue;
      }
      if (q == prev) continue;
      if (start == NONE) {
        if (x.vid[q] != NONE) {
          start = x.vid[q];
          g0 = (uint32_t)x.pts.n;
          len = 0;
          prev = q;
        }
        continue;
      }
      len += seglen(co[2 * prev], co[2 * prev + 1], co[2 * q], co[2 * q + 1]);
      prev = q;
      if (x.vid[q] == NONE) {
        uint32_t *p = vpush(&x.pts);
        if (!p)
          ok = fail(b, "memory");
        else
          *p = (uint32_t)q;
        continue;
      }
      ok = edgeto(&x, start, x.vid[q], g0, (uint32_t)x.pts.n - g0, len, (uint32_t)w);
      start = x.vid[q];
      g0 = (uint32_t)x.pts.n;
      len = 0;
    }
  }
  if (ok && (x.ev.n >= (NONE >> 1) || x.pts.n >= NONE)) ok = fail(b, "memory");
  // in order of their first vertex, with their points
  uint32_t ne = (uint32_t)x.ev.n;
  nv = g->nv;
  uint32_t *at = ok ? calloc(nv + 2, sizeof *at) : NULL, *way = ok ? malloc((ne + 1) * sizeof *way) : NULL;
  vinit(&g->edges, sizeof(edge), b->big);
  vinit(&g->geom, 8, b->big);
  if (ok && (!at || !way || !vgrow(&g->edges, ne + 1) || !vgrow(&g->geom, x.pts.n + 1))) ok = fail(b, "memory");
  if (ok) {
    const bedge *ev = (const bedge *)x.ev.p;
    for (uint32_t e = 0; e < ne; e++) at[ev[e].u + 1]++;
    for (size_t v = 0; v < nv; v++) at[v + 1] += at[v];
    uint32_t *order = calloc(ne + 1, sizeof *order);
    if (!order) ok = fail(b, "memory");
    for (uint32_t e = 0; ok && e < ne; e++) order[at[ev[e].u]++] = e;
    edge *E = (edge *)g->edges.p;
    int32_t *G = (int32_t *)g->geom.p;
    uint32_t ng = 0;
    float carmax = 1;
    for (uint32_t j = 0; ok && j < ne; j++) {
      const bedge *s = &ev[order[j]];
      E[j] = (edge){s->u, s->v, s->len, ng, s->label, s->speed, s->cls, s->flags};
      way[j] = s->way;
      if (s->flags & (CAR_FWD | CAR_BWD) && s->speed / 3.6f > carmax) carmax = s->speed / 3.6f;
      for (uint32_t i = 0; i < s->gn; i++) {
        uint32_t q = VA(x.pts, uint32_t)[s->g0 + i];
        G[2 * (size_t)ng] = co[2 * (size_t)q];
        G[2 * (size_t)ng + 1] = co[2 * (size_t)q + 1];
        ng++;
      }
    }
    if (ok) {
      E[ne] = (edge){0, 0, 0, ng, 0, 0, 0, 0};
      g->edges.n = ne + 1;
      g->geom.n = ng;
      g->ne = ne;
      g->carmax = carmax;
    }
    free(order);
  }
  vfree(&x.ev);
  vfree(&x.pts);
  free(at);
  // which edges meet at each vertex: e << 1 where it's the edge's u, e << 1 | 1 where it's its v
  vinit(&g->adj0, 4, NULL);
  vinit(&g->adj, 4, b->big);
  if (ok && (!vgrow(&g->adj0, nv + 2) || !vgrow(&g->adj, 2 * (size_t)ne + 1))) ok = fail(b, "memory");
  if (ok) {
    uint32_t *a0 = (uint32_t *)g->adj0.p, *adj = (uint32_t *)g->adj.p;
    const edge *E = (const edge *)g->edges.p;
    memset(a0, 0, (nv + 2) * sizeof *a0);
    for (uint32_t e = 0; e < ne; e++) {
      a0[E[e].u + 2]++;
      a0[E[e].v + 2]++;
    }
    for (size_t v = 0; v < nv; v++) a0[v + 2] += a0[v + 1];
    for (uint32_t e = 0; e < ne; e++) {
      adj[a0[E[e].u + 1]++] = e << 1;
      adj[a0[E[e].v + 1]++] = e << 1 | 1;
    }
    g->adj0.n = nv + 1;
    g->adj.n = 2 * (size_t)ne;
  }
  // flags on vertices, then turn restrictions, which need them
  if (ok && !(g->vflag = calloc(nv + 1, 1))) ok = fail(b, "memory");
  for (size_t i = 0; ok && i < nn; i++)
    if (x.vid[i] != NONE && b->nflags[i] & V_BARRIER) g->vflag[x.vid[i]] |= V_BARRIER;
  vinit(&g->restr, sizeof(restr), NULL);
  for (size_t i = 0; ok && i < b->restrs.n; i++) {
    const rrestr *rr = &VA(b->restrs, rrestr)[i];
    size_t k = lower64((const uint64_t *)b->needed.p, nn, (uint64_t)rr->via);
    if (k == nn || VA(b->needed, uint64_t)[k] != (uint64_t)rr->via || x.vid[k] == NONE) continue;
    uint32_t v = x.vid[k], from = NONE, to = NONE;
    int nf = 0, nt = 0;
    const uint32_t *a0 = (const uint32_t *)g->adj0.p, *adj = (const uint32_t *)g->adj.p;
    for (uint32_t j = a0[v]; j < a0[v + 1]; j++) {
      uint32_t e = adj[j] >> 1;
      int64_t id = ws[way[e]].id;
      if (id == rr->from) {
        from = e;
        nf++;
      }
      if (id == rr->to) {
        to = e;
        nt++;
      }
    }
    if (nf != 1 || nt != 1) continue;  // a way that goes on past the node: which side is meant isn't known
    restr *p = vpush(&g->restr);
    if (!p) {
      ok = fail(b, "memory");
      break;
    }
    *p = (restr){v, from, to, rr->kind};
    g->vflag[v] |= V_RESTR;
  }
  // motorway exits' numbers, at their vertices
  vinit(&g->exits, sizeof(exitref), NULL);
  for (size_t i = 0; ok && i < b->exits.n; i++) {
    const rexit *r = &VA(b->exits, rexit)[i];
    if (x.vid[r->node] == NONE) continue;
    exitref *p = vpush(&g->exits);
    if (!p)
      ok = fail(b, "memory");
    else
      *p = (exitref){x.vid[r->node], r->ref};
  }
  free(way);
  free(x.vid);
  return ok;
}

static int byvia(const void *x, const void *y) {
  uint32_t a = ((const restr *)x)->via, c = ((const restr *)y)->via;
  return a < c ? -1 : a > c;
}

static int byv(const void *x, const void *y) {
  uint32_t a = ((const exitref *)x)->v, c = ((const exitref *)y)->v;
  return a < c ? -1 : a > c;
}

// Each vertex's strongly connected component's size, going the ways mode m may: Tarjan's, without recursion
static int scc(build *b, graph *g, int m, uint32_t *size) {
  uint32_t nv = g->nv, *index = malloc((nv + 1) * 4), *low = malloc((nv + 1) * 4), *stack = malloc((nv + 1) * 4),
           *cv = malloc((nv + 1) * 4), *ci = malloc((nv + 1) * 4);
  uint8_t *on = calloc(nv + 1, 1);
  int ok = index && low && stack && cv && ci && on;
  const uint32_t *a0 = (const uint32_t *)g->adj0.p, *adj = (const uint32_t *)g->adj.p;
  const edge *E = (const edge *)g->edges.p;
  if (ok) {
    for (uint32_t v = 0; v < nv; v++) index[v] = NONE;
    uint32_t next = 0, sp = 0;
    for (uint32_t s = 0; s < nv; s++) {
      if (index[s] != NONE) continue;
      uint32_t cp = 1;
      cv[0] = s;
      ci[0] = a0[s];
      index[s] = low[s] = next++;
      stack[sp++] = s;
      on[s] = 1;
      while (cp) {
        uint32_t v = cv[cp - 1];
        if (ci[cp - 1] < a0[v + 1]) {
          uint32_t a = adj[ci[cp - 1]++], e = a >> 1;
          if (!(E[e].flags & GOES(m, a & 1))) continue;
          uint32_t w = a & 1 ? E[e].u : E[e].v;
          if (index[w] == NONE) {
            index[w] = low[w] = next++;
            stack[sp++] = w;
            on[w] = 1;
            cv[cp] = w;
            ci[cp++] = a0[w];
          } else if (on[w] && index[w] < low[v])
            low[v] = index[w];
        } else {
          if (low[v] == index[v]) {
            uint32_t k = sp;
            do k--;
            while (stack[k] != v);
            for (uint32_t i = k; i < sp; i++) {
              on[stack[i]] = 0;
              size[stack[i]] = sp - k;
            }
            sp = k;
          }
          if (--cp && low[v] < low[cv[cp - 1]]) low[cv[cp - 1]] = low[v];
        }
      }
    }
  }
  free(index), free(low), free(stack), free(cv), free(ci), free(on);
  return ok ? 1 : fail(b, "memory");
}

static uint32_t root(uint32_t *p, uint32_t v) {
  while (p[v] != v) v = p[v] = p[p[v]];
  return v;
}

// Small islands of road, cut off from the rest (a car park mapped on its own, a private estate) don't count as the
// nearest road: a route from or to one would find no way out
static int islands(build *b, graph *g) {
  uint32_t nv = g->nv, ne = g->ne, *size = malloc((nv + 1) * 4), *p = malloc((nv + 1) * 4);
  edge *E = (edge *)g->edges.p;
  if (!size || !p) {
    free(size), free(p);
    return fail(b, "memory");
  }
  for (int m = CAR; m <= FOOT; m++) {
    if (m == FOOT) {  // walkers go either way, so connected is enough
      for (uint32_t v = 0; v < nv; v++) {
        p[v] = v;
        size[v] = 0;
      }
      for (uint32_t e = 0; e < ne; e++)
        if (E[e].flags & (FOOT_FWD | FOOT_BWD)) p[root(p, E[e].u)] = root(p, E[e].v);
      for (uint32_t v = 0; v < nv; v++) size[root(p, v)]++;
      for (uint32_t v = 0; v < nv; v++) p[v] = size[root(p, v)];
      memcpy(size, p, nv * 4);
    } else if (!scc(b, g, m, size)) {
      free(size), free(p);
      return 0;
    }
    uint32_t most = 0;
    for (uint32_t e = 0; e < ne; e++)
      if (E[e].flags & (FWD(m) | BWD(m))) {
        if (size[E[e].u] > most) most = size[E[e].u];
      }
    uint32_t enough = most < 100 ? most : 100;
    for (uint32_t e = 0; e < ne; e++)
      if (E[e].flags & (FWD(m) | BWD(m)) && size[E[e].u] >= enough && size[E[e].v] >= enough)
        E[e].flags |= (uint16_t)SNAP(m);
  }
  free(size), free(p);
  return 1;
}

static void edgept(const edge *E, const int32_t *vert, const int32_t *geom, uint32_t e, uint32_t i, int32_t *la,
                   int32_t *lo) {
  uint32_t n = E[e + 1].geom - E[e].geom;
  const int32_t *c = !i      ? vert + 2 * (size_t)E[e].u
                     : i > n ? vert + 2 * (size_t)E[e].v
                             : geom + 2 * ((size_t)E[e].geom + i - 1);
  *la = c[0];
  *lo = c[1];
}

static int byu32(const void *x, const void *y) {
  uint32_t a = *(const uint32_t *)x, c = *(const uint32_t *)y;
  return a < c ? -1 : a > c;
}

// The grid cells an edge goes through, each once, looked at every half a cell along it
static int cellsof(graph *g, uint32_t e, vec *out) {
  const edge *E = (const edge *)g->edges.p;
  const int32_t *vert = (const int32_t *)g->vert.p, *geom = (const int32_t *)g->geom.p;
  uint32_t n = E[e + 1].geom - E[e].geom + 2;
  out->n = 0;
  int32_t la, lo, pla, plo;
  edgept(E, vert, geom, e, 0, &pla, &plo);
  for (uint32_t i = 1; i < n; i++) {
    edgept(E, vert, geom, e, i, &la, &lo);
    double dla = (double)la - pla, dlo = (double)lo - plo;
    long steps = (long)ceil(fmax(fabs(dla), fabs(dlo)) / (g->gcell / 2.0));
    if (steps < 1) steps = 1;
    if (steps > 100000) steps = 100000;
    for (long k = 0; k <= steps; k++) {
      double a = pla + dla * k / steps, o = plo + dlo * k / steps;
      long cy = (long)floor((a - g->glat) / g->gcell), cx = (long)floor((o - g->glon) / g->gcell);
      if (cx < 0 || cy < 0 || cx >= (long)g->gw || cy >= (long)g->gh) continue;
      uint32_t *c = vpush(out);
      if (!c) return 0;
      *c = (uint32_t)(cy * (long)g->gw + cx);
    }
    pla = la;
    plo = lo;
  }
  if (out->n) qsort(out->p, out->n, 4, byu32);
  size_t u = 0;
  for (size_t i = 0; i < out->n; i++)
    if (!u || VA(*out, uint32_t)[i] != VA(*out, uint32_t)[u - 1]) VA(*out, uint32_t)[u++] = VA(*out, uint32_t)[i];
  out->n = u;
  return 1;
}

// A grid over the region, each cell listing the edges through it, to find the road nearest a point
static int buildgrid(build *b, graph *g) {
  int32_t minla = INT32_MAX, maxla = INT32_MIN, minlo = INT32_MAX, maxlo = INT32_MIN;
  const int32_t *vert = (const int32_t *)g->vert.p, *geom = (const int32_t *)g->geom.p;
  for (size_t i = 0; i < g->nv + g->geom.n; i++) {
    const int32_t *c = i < g->nv ? vert + 2 * i : geom + 2 * (i - g->nv);
    if (c[0] < minla) minla = c[0];
    if (c[0] > maxla) maxla = c[0];
    if (c[1] < minlo) minlo = c[1];
    if (c[1] > maxlo) maxlo = c[1];
  }
  vinit(&g->grid0, 4, NULL);
  vinit(&g->grid, 4, b->big);
  if (!g->ne) return 1;
  g->minlat = minla;
  g->maxlat = maxla;
  g->glat = minla;
  g->glon = minlo;
  g->gcell = 50000;  // 0.005°, about 500 m
  for (;;) {
    g->gw = (uint32_t)(((int64_t)maxlo - minlo) / g->gcell + 1);
    g->gh = (uint32_t)(((int64_t)maxla - minla) / g->gcell + 1);
    if ((uint64_t)g->gw * g->gh <= 1 << 24) break;
    g->gcell *= 2;
  }
  size_t cells = (size_t)g->gw * g->gh;
  vec tmp;
  vinit(&tmp, 4, NULL);
  if (!vgrow(&g->grid0, cells + 2)) return fail(b, "memory");
  uint32_t *c0 = (uint32_t *)g->grid0.p;
  memset(c0, 0, (cells + 2) * 4);
  for (uint32_t e = 0; e < g->ne; e++) {
    if (!cellsof(g, e, &tmp)) return vfree(&tmp), fail(b, "memory");
    for (size_t i = 0; i < tmp.n; i++) c0[VA(tmp, uint32_t)[i] + 2]++;
  }
  for (size_t i = 0; i < cells; i++) c0[i + 2] += c0[i + 1];
  if (c0[cells + 1] >= NONE || !vgrow(&g->grid, (size_t)c0[cells + 1] + 1)) return vfree(&tmp), fail(b, "memory");
  for (uint32_t e = 0; e < g->ne; e++) {
    if (!cellsof(g, e, &tmp)) return vfree(&tmp), fail(b, "memory");
    for (size_t i = 0; i < tmp.n; i++) VA(g->grid, uint32_t)[c0[VA(tmp, uint32_t)[i] + 1]++] = e;
  }
  g->grid0.n = cells + 1;
  g->grid.n = c0[cells];
  vfree(&tmp);
  return 1;
}

static void gfree(graph *g) {
  vfree(&g->vert), vfree(&g->edges), vfree(&g->geom), vfree(&g->adj0), vfree(&g->adj), vfree(&g->restr);
  vfree(&g->exits), vfree(&g->grid0), vfree(&g->grid);
  free(g->vflag);
}

// ------------------------------------------------------------------------------------------------ the search index

typedef struct {
  int32_t lat, lon;
  uint32_t name;
  uint8_t rank;
} town;

// Cities, towns, villages and hamlets in a grid, for the nearest to an address without a city
typedef struct {
  vec list;
  uint32_t *first, w, h;
  int32_t lat0, lon0;
} towns;
#define TCELL 1000000  // 0.1°

static int bytown(const void *x, const void *y) {
  uint32_t a = *(const uint32_t *)x, c = *(const uint32_t *)y;
  return a < c ? -1 : a > c;
}

static int maketowns(build *b, towns *t) {
  memset(t, 0, sizeof *t);
  vinit(&t->list, sizeof(town), NULL);
  int32_t minla = INT32_MAX, minlo = INT32_MAX, maxla = INT32_MIN, maxlo = INT32_MIN;
  for (size_t i = 0; i < b->feats.n; i++) {
    const feat *f = &VA(b->feats, feat)[i];
    if ((f->kind & 7) != D_PLACE || f->rank < 1 || f->rank > 4 || f->lat == INT32_MIN) continue;
    town *x = vpush(&t->list);
    if (!x) return fail(b, "memory");
    *x = (town){f->lat, f->lon, f->name, f->rank};
    if (f->lat < minla) minla = f->lat;
    if (f->lat > maxla) maxla = f->lat;
    if (f->lon < minlo) minlo = f->lon;
    if (f->lon > maxlo) maxlo = f->lon;
  }
  if (!t->list.n) return 1;
  t->lat0 = minla;
  t->lon0 = minlo;
  t->w = (uint32_t)(((int64_t)maxlo - minlo) / TCELL + 1);
  t->h = (uint32_t)(((int64_t)maxla - minla) / TCELL + 1);
  if ((uint64_t)t->w * t->h > 1 << 22) t->w = t->h = 0;  // a region too wide for this: no towns for addresses
  if (!t->w) return 1;
  uint32_t *key = malloc(t->list.n * 2 * sizeof *key);
  if (!key || !(t->first = calloc((size_t)t->w * t->h + 1, sizeof *t->first))) return free(key), fail(b, "memory");
  town *l = (town *)t->list.p;
  for (size_t i = 0; i < t->list.n; i++) {
    uint32_t cell =
        (uint32_t)(((int64_t)l[i].lat - minla) / TCELL) * t->w + (uint32_t)(((int64_t)l[i].lon - minlo) / TCELL);
    key[2 * i] = cell;
    key[2 * i + 1] = (uint32_t)i;
    t->first[cell + 1]++;
  }
  for (size_t c = 0; c < (size_t)t->w * t->h; c++) t->first[c + 1] += t->first[c];
  qsort(key, t->list.n, 8, bytown);  // by cell, the first of each pair
  town *sorted = malloc(t->list.n * sizeof *sorted);
  if (!sorted) return free(key), fail(b, "memory");
  for (size_t i = 0; i < t->list.n; i++) sorted[i] = l[key[2 * i + 1]];
  memcpy(l, sorted, t->list.n * sizeof *sorted);
  free(sorted);
  free(key);
  return 1;
}

// The nearest town to a point that it's the town of: a city up to 20 km away, a town 10, a village 5, a hamlet 2
static uint32_t townof(const towns *t, int32_t lat, int32_t lon) {
  static const double reach[] = {0, 20000, 10000, 5000, 2000};
  if (!t->w) return 0;
  long cx = (long)(((int64_t)lon - t->lon0) / TCELL), cy = (long)(((int64_t)lat - t->lat0) / TCELL);
  double best = 1;
  uint32_t name = 0;
  for (long y = cy - 2; y <= cy + 2; y++)
    for (long x = cx - 2; x <= cx + 2; x++) {
      if (x < 0 || y < 0 || x >= (long)t->w || y >= (long)t->h) continue;
      size_t c = (size_t)y * t->w + (size_t)x;
      for (uint32_t i = t->first[c]; i < t->first[c + 1]; i++) {
        const town *p = &VA(t->list, town)[i];
        double s = seglen(lat, lon, p->lat, p->lon) / reach[p->rank];
        if (s < best) {
          best = s;
          name = p->name;
        }
      }
    }
  return name;
}

typedef struct {
  vec docs, lines, houses, toks, post;
} search;

// Words to ids, while the index is made
typedef struct {
  pool tp;
  vec offs;            // each word's offset in tp, in the order first seen: so in order of offset
  uint32_t list[256];  // the words of the item being indexed
  int n, bad;
} indexer;

static void addword(void *ctx, const char *w, size_t n, int extra) {
  (void)extra;
  indexer *x = ctx;
  uint32_t was = x->tp.count, o = padd(&x->tp, w, n), id;
  if (o == NONE) {
    x->bad = 1;
    return;
  }
  if (x->tp.count != was) {
    uint32_t *p = vpush(&x->offs);
    if (!p) {
      x->bad = 1;
      return;
    }
    *p = o;
    id = (uint32_t)x->offs.n - 1;
  } else {
    size_t lo = 0, hi = x->offs.n;
    while (lo < hi) {
      size_t m = (lo + hi) / 2;
      if (VA(x->offs, uint32_t)[m] < o)
        lo = m + 1;
      else
        hi = m;
    }
    id = (uint32_t)lo;
  }
  for (int i = 0; i < x->n; i++)
    if (x->list[i] == id) return;
  if (x->n < 256) x->list[x->n++] = id;
}

static int pairs(indexer *x, vec *out, uint32_t item) {
  for (int i = 0; i < x->n; i++) {
    uint32_t *p = vpush(out);
    if (!p) return 0;
    p[0] = x->list[i];
    p[1] = item;
  }
  x->n = 0;
  return !x->bad;
}

typedef struct {
  const char *s;
  uint32_t id;
} named;

static int bynamed(const void *x, const void *y) { return strcmp(((const named *)x)->s, ((const named *)y)->s); }

static int putvar(vec *v, uint32_t x) {
  do {
    uint8_t *p = vpush(v);
    if (!p) return 0;
    *p = (uint8_t)((x & 0x7f) | (x > 0x7f ? 0x80 : 0));
    x >>= 7;
  } while (x);
  return 1;
}

// Postings: the items with each word, as differences from the last, in a varint each
static int postings(build *b, search *s, vec *pr, uint32_t nt, const uint32_t *rank, int lines) {
  uint32_t *at = calloc(nt + 1, 4), *items = malloc((pr->n + 1) * 4);
  if (!at || !items) return free(at), free(items), fail(b, "memory");
  const uint32_t *p = (const uint32_t *)pr->p;
  for (size_t i = 0; i < pr->n; i++) at[rank[p[2 * i]] + 1]++;
  for (uint32_t t = 0; t < nt; t++) at[t + 1] += at[t];
  for (size_t i = 0; i < pr->n; i++) items[at[rank[p[2 * i]]]++] = p[2 * i + 1];
  for (uint32_t t = nt; t > 0; t--) at[t] = at[t - 1];
  at[0] = 0;
  stok *tk = (stok *)s->toks.p;
  for (uint32_t t = 0; t < nt; t++) {
    uint32_t off = (uint32_t)s->post.n, last = 0;
    for (uint32_t i = at[t]; i < at[t + 1]; i++) {
      if (!putvar(&s->post, items[i] - last)) return free(at), free(items), fail(b, "memory");
      last = items[i];
    }
    if (lines) {
      tk[t].lines = off;
      tk[t].nlines = at[t + 1] - at[t];
    } else {
      tk[t].docs = off;
      tk[t].ndocs = at[t + 1] - at[t];
    }
  }
  free(at), free(items);
  return s->post.n < NONE ? 1 : fail(b, "memory");
}

static const char *S(build *b, uint32_t o) { return b->str.bytes.p + o; }

typedef struct {
  uint32_t line, house;
  int32_t lat, lon;
} hrec;

static int buildsearch(build *b, search *s) {
  const uint64_t *refs = (const uint64_t *)b->refs.p;
  const int32_t *co = (const int32_t *)b->coords.p;
  towns t;
  memset(s, 0, sizeof *s);
  vinit(&s->docs, sizeof(sdoc), NULL);
  vinit(&s->lines, sizeof(sline), NULL);
  vinit(&s->houses, sizeof(shouse), NULL);
  vinit(&s->toks, sizeof(stok), NULL);
  vinit(&s->post, 1, NULL);
  if (!maketowns(b, &t)) return 0;
  int ok = 1;
  // places, then points of interest, then streets: a search that matches too many keeps the first
  for (int kind = D_PLACE; ok && kind <= D_POI; kind++)
    for (size_t i = 0; ok && i < b->feats.n; i++) {
      const feat *f = &VA(b->feats, feat)[i];
      if ((f->kind & 7) != kind || f->lat == INT32_MIN) continue;
      sdoc *d = vpush(&s->docs);
      if (!d) {
        ok = fail(b, "memory");
        break;
      }
      *d = (sdoc){f->lat,      f->lon, f->name,       f->cat,  f->house, f->street, f->city,
                  f->postcode, f->pop, (uint8_t)kind, f->rank, f->kit,   0};
      if (!d->city && kind == D_POI) d->city = townof(&t, f->lat, f->lon);
    }
  // streets: each name once in each town, where its first way is
  tuples st;
  if (ok && !tinit(&st, 2)) ok = fail(b, "memory");
  for (size_t i = 0; ok && i < b->rways.n; i++) {
    const rway *w = &VA(b->rways, rway)[i];
    const label *l = &VA(b->labels.items, label)[w->label];
    uint32_t title = l->name ? l->name : l->ref;
    if (!title) continue;
    size_t x = SIZE_MAX;
    for (uint32_t k = 0; k < w->n && x == SIZE_MAX; k++) {
      size_t q = refs[w->refs + (w->n / 2 + k) % w->n];
      if (!MISSING(co, q)) x = q;
    }
    if (x == SIZE_MAX) continue;
    uint32_t key[2] = {title, townof(&t, co[2 * x], co[2 * x + 1])};
    size_t was = st.items.n;
    if (tadd(&st, key) == NONE) ok = fail(b, "memory");
    if (!ok || st.items.n == was) continue;
    sdoc *d = vpush(&s->docs);
    if (!d)
      ok = fail(b, "memory");
    else
      *d = (sdoc){co[2 * x], co[2 * x + 1], title, 0, 0, 0, key[1], 0, 0, D_STREET, 0, 0, 0};
  }
  if (st.slot) tfree(&st);
  // addresses: lines, a street in a town, each with its houses
  tuples lt;
  vec hr;
  vinit(&hr, sizeof(hrec), b->big);
  if (ok && !tinit(&lt, 3)) ok = fail(b, "memory");
  for (size_t i = 0; ok && i < b->feats.n; i++) {
    const feat *f = &VA(b->feats, feat)[i];
    if (!(f->kind & F_ADDR) || f->lat == INT32_MIN) continue;
    uint32_t key[3] = {f->street, f->city ? f->city : townof(&t, f->lat, f->lon), f->postcode};
    uint32_t line = tadd(&lt, key);
    hrec *h = line == NONE ? NULL : vpush(&hr);
    if (!h)
      ok = fail(b, "memory");
    else
      *h = (hrec){line, f->house, f->lat, f->lon};
  }
  uint32_t nl = ok ? (uint32_t)lt.items.n : 0;
  if (ok && (!vgrow(&s->lines, nl + 1) || !vgrow(&s->houses, hr.n + 1))) ok = fail(b, "memory");
  if (ok) {
    sline *L = (sline *)s->lines.p;
    memset(L, 0, (nl + 1) * sizeof *L);
    for (size_t i = 0; i < hr.n; i++) L[VA(hr, hrec)[i].line + 1].first++;
    for (uint32_t i = 0; i < nl; i++) {
      const uint32_t *k = &VA(lt.items, uint32_t)[3 * (size_t)i];
      L[i].street = k[0];
      L[i].city = k[1];
      L[i].postcode = k[2];
      L[i + 1].first += L[i].first;
    }
    uint32_t *fill = malloc((nl + 1) * 4);
    if (!fill) ok = fail(b, "memory");
    for (uint32_t i = 0; ok && i <= nl; i++) fill[i] = L[i].first;
    for (size_t i = 0; ok && i < hr.n; i++) {
      const hrec *h = &VA(hr, hrec)[i];
      VA(s->houses, shouse)[fill[h->line]++] = (shouse){h->lat, h->lon, h->house};
    }
    free(fill);
    s->lines.n = nl;
    s->houses.n = hr.n;
  }
  vfree(&hr);
  if (lt.slot) tfree(&lt);
  // the words of each, and the places and lines with each word
  indexer x;
  memset(&x, 0, sizeof x);
  vec dp, lp;
  vinit(&x.offs, 4, NULL);
  vinit(&dp, 8, NULL);
  vinit(&lp, 8, NULL);
  if (ok && !pinit(&x.tp)) ok = fail(b, "memory");
  for (size_t i = 0; ok && i < s->docs.n; i++) {
    const sdoc *d = &VA(s->docs, sdoc)[i];
    words(S(b, d->name), addword, &x);
    words(S(b, d->street), addword, &x);
    words(S(b, d->city), addword, &x);
    words(S(b, d->postcode), addword, &x);
    if (d->cat) catwords(S(b, d->cat), d->kit, addword, &x);
    if (!pairs(&x, &dp, (uint32_t)i)) ok = fail(b, "memory");
  }
  for (uint32_t i = 0; ok && i < s->lines.n; i++) {
    const sline *l = &VA(s->lines, sline)[i];
    words(S(b, l->street), addword, &x);
    words(S(b, l->city), addword, &x);
    words(S(b, l->postcode), addword, &x);
    if (!pairs(&x, &lp, i)) ok = fail(b, "memory");
  }
  uint32_t nt = (uint32_t)x.offs.n, *rank = NULL;
  named *byname = NULL;
  if (ok &&
      (!(rank = malloc((nt + 1) * 4)) || !(byname = malloc((nt + 1) * sizeof *byname)) || !vgrow(&s->toks, nt + 1)))
    ok = fail(b, "memory");
  if (ok) {
    for (uint32_t i = 0; i < nt; i++) byname[i] = (named){x.tp.bytes.p + VA(x.offs, uint32_t)[i], i};
    qsort(byname, nt, sizeof *byname, bynamed);
    for (uint32_t i = 0; ok && i < nt; i++) {
      rank[byname[i].id] = i;
      stok *k = &VA(s->toks, stok)[i];
      memset(k, 0, sizeof *k);
      if ((k->s = padd(&b->str, byname[i].s, strlen(byname[i].s))) == NONE) ok = fail(b, "memory");
    }
    s->toks.n = nt;
  }
  ok = ok && postings(b, s, &dp, nt, rank, 0) && postings(b, s, &lp, nt, rank, 1);
  free(rank), free(byname);
  vfree(&dp), vfree(&lp), vfree(&x.offs);
  if (x.tp.slot) pfree(&x.tp);
  vfree(&t.list);
  free(t.first);
  return ok;
}

static void sfree(search *s) { vfree(&s->docs), vfree(&s->lines), vfree(&s->houses), vfree(&s->toks), vfree(&s->post); }

// ------------------------------------------------------------------------------------------------ writing

typedef struct {
  FILE *f;
  uint64_t at;
  int bad;
  head h;
} out;

static void put(out *o, int sect, const void *p, size_t n) {
  static const char zero[8];
  size_t pad = (size_t)((8 - o->at % 8) % 8);
  if (pad && fwrite(zero, 1, pad, o->f) != pad) o->bad = 1;
  o->at += pad;
  o->h.off[sect] = o->at;
  o->h.len[sect] = n;
  if (n && fwrite(p, 1, n, o->f) != n) o->bad = 1;
  o->at += n;
}

static int save(build *b, graph *g, search *s, const char *dir) {
  char part[1100], done[1100];
  snprintf(part, sizeof part, "%s/roads.bin.part", dir);
  snprintf(done, sizeof done, "%s/roads.bin", dir);
  out o;
  memset(&o, 0, sizeof o);
  if (!(o.f = fopen(part, "wb"))) return fail(b, "room");
  if (g->restr.n) qsort(g->restr.p, g->restr.n, sizeof(restr), byvia);
  if (g->exits.n) qsort(g->exits.p, g->exits.n, sizeof(exitref), byv);
  if (fwrite(&o.h, sizeof o.h, 1, o.f) != 1) o.bad = 1;
  o.at = sizeof o.h;
  put(&o, S_STR, b->str.bytes.p, b->str.bytes.n);
  put(&o, S_LABEL, b->labels.items.p, b->labels.items.n * sizeof(label));
  put(&o, S_VERT, g->vert.p, (size_t)g->nv * 8);
  put(&o, S_VFLAG, g->vflag, g->nv);
  put(&o, S_ADJ0, g->adj0.p, ((size_t)g->nv + 1) * 4);
  put(&o, S_ADJ, g->adj.p, (size_t)g->ne * 8);
  put(&o, S_EDGE, g->edges.p, ((size_t)g->ne + 1) * sizeof(edge));
  put(&o, S_GEOM, g->geom.p, g->geom.n * 8);
  put(&o, S_RESTR, g->restr.p, g->restr.n * sizeof(restr));
  put(&o, S_EXIT, g->exits.p, g->exits.n * sizeof(exitref));
  put(&o, S_GRID0, g->grid0.p, g->ne ? ((size_t)g->gw * g->gh + 1) * 4 : 0);
  put(&o, S_GRID, g->grid.p, g->grid.n * 4);
  put(&o, S_DOC, s->docs.p, s->docs.n * sizeof(sdoc));
  put(&o, S_LINE, s->lines.p, (s->lines.n + 1) * sizeof(sline));
  put(&o, S_HOUSE, s->houses.p, s->houses.n * sizeof(shouse));
  put(&o, S_TOK, s->toks.p, s->toks.n * sizeof(stok));
  put(&o, S_POST, s->post.p, s->post.n);
  head *h = &o.h;
  memcpy(h->magic, MAGIC, sizeof MAGIC);
  h->version = VERSION;
  h->nv = g->nv;
  h->ne = g->ne;
  h->nr = (uint32_t)g->restr.n;
  h->nx = (uint32_t)g->exits.n;
  h->ndoc = (uint32_t)s->docs.n;
  h->nline = (uint32_t)s->lines.n;
  h->nhouse = (uint32_t)s->houses.n;
  h->ntok = (uint32_t)s->toks.n;
  h->gw = g->ne ? g->gw : 0;
  h->gh = g->ne ? g->gh : 0;
  h->glat = g->glat;
  h->glon = g->glon;
  h->gcell = g->gcell;
  h->minlat = g->minlat;
  h->maxlat = g->maxlat;
  h->carmax = g->carmax;
  if (fseek(o.f, 0, SEEK_SET) || fwrite(h, sizeof *h, 1, o.f) != 1) o.bad = 1;
  if (fflush(o.f) || fsync(fileno(o.f))) o.bad = 1;
  if (fclose(o.f)) o.bad = 1;
  if (o.bad || rename(part, done)) {
    unlink(part);
    return fail(b, "room");
  }
  return 1;
}

// Opens another extract, at path
static const char *add(build *b, const char *path) {
  if (b->nin == FILES) return "unreadable";
  input *in = &b->in[b->nin];
  struct stat st;
  if ((in->fd = open(path, O_RDONLY)) < 0) return "unreadable";
  b->nin++;
  if (fstat(in->fd, &st)) return "unreadable";
  in->size = (uint64_t)st.st_size;
  return NULL;
}

const char *roads_build(const char *pbfs, const char *dir, int (*progress)(void *ctx, double done), void *ctx) {
  build b;
  memset(&b, 0, sizeof b);
  b.progress = progress;
  b.ctx = ctx;
  const char *err = NULL;
  for (const char *at = pbfs; *at && !err;) {  // a path on each line
    size_t n = strcspn(at, "\n");
    char *path = strndup(at, n);
    err = !path ? "memory" : n ? add(&b, path) : NULL;
    free(path);
    at += n + (at[n] == '\n');
  }
  if (!err && !b.nin) err = "unreadable";
  if (err) {
    for (int k = 0; k < b.nin; k++) close(b.in[k].fd);
    return err;
  }
  uint64_t size = 0;
  for (int k = 0; k < b.nin; k++) size += b.in[k].size;
  b.big = size > BIG || getenv("ROADS_SCRATCH") ? dir : NULL;
  vinit(&b.blobs, sizeof(blob), NULL);
  vinit(&b.strs, sizeof(str), NULL);
  vinit(&b.refs, 8, b.big);
  vinit(&b.rways, sizeof(rway), NULL);
  vinit(&b.feats, sizeof(feat), b.big);
  vinit(&b.restrs, sizeof(rrestr), NULL);
  vinit(&b.relways, 8, NULL);
  vinit(&b.members, 8, NULL);
  vinit(&b.mways, sizeof(mway), NULL);
  vinit(&b.needed, 8, NULL);
  vinit(&b.coords, 8, NULL);
  vinit(&b.exits, sizeof(rexit), NULL);
  vinit(&b.srels.ids, 8, NULL);
  vinit(&b.sways.ids, 8, b.nin > 1 ? b.big : NULL);
  vinit(&b.snodes.ids, 8, b.nin > 1 ? b.big : NULL);
  graph g;
  search s;
  memset(&g, 0, sizeof g);
  memset(&s, 0, sizeof s);
  int ok = pinit(&b.str) && tinit(&b.labels, 4);
  if (!ok) fail(&b, "memory");
  for (int k = 0; ok && k < b.nin; k++) ok = index_blobs(&b, k);
  // Geofabrik's files are sorted, nodes then ways then relations, so each pass reads only its own blocks
  size_t w0[FILES], r0[FILES], wend[FILES], nend[FILES];
  for (int k = 0; ok && k < b.nin; k++) {
    input *in = &b.in[k];
    w0[k] = r0[k] = in->from;
    wend[k] = nend[k] = in->to;
    if (in->sorted) {
      w0[k] = first(&b, in->from, in->to, B_WAYS | B_RELS);
      r0[k] = first(&b, in->from, in->to, B_RELS);
      if (w0[k] == SIZE_MAX || r0[k] == SIZE_MAX) ok = 0;
      nend[k] = w0[k] < in->to ? w0[k] + 1 : in->to;
      wend[k] = r0[k] < in->to ? r0[k] + 1 : in->to;
    }
    for (size_t i = in->from; ok && i < in->to; i++) {
      uint32_t len = VA(b.blobs, blob)[i].len;
      b.toread += (i >= r0[k]) * len + (i >= w0[k] && i < wend[k]) * len + (i < nend[k]) * len;
    }
  }
  // Each extract in turn, in each pass: the relations, the ways the routes and relations need, and their nodes
  for (int k = 0; ok && k < b.nin; k++) ok = pass(&b, r0[k], b.in[k].to, 1 << 4, relation) && settle(&b, &b.srels);
  ok = ok && members(&b);
  for (int k = 0; ok && k < b.nin; k++) ok = pass(&b, w0[k], wend[k], 1 << 3, way) && settle(&b, &b.sways);
  ok = ok && need(&b);
  for (int k = 0; ok && k < b.nin; k++) {
    b.inorder = 1;
    b.last = b.cur = 0;
    ok = pass(&b, b.in[k].from, nend[k], 1 << 1 | 1 << 2, nodes) && settle(&b, &b.snodes);
  }
  if (ok) centres(&b);
  ok = ok && tick(&b, 0.82) && buildgraph(&b, &g) && (g.ne || fail(&b, "damaged")) && tick(&b, 0.86) &&
       islands(&b, &g) && tick(&b, 0.88) && buildgrid(&b, &g) && tick(&b, 0.9) && buildsearch(&b, &s) &&
       tick(&b, 0.97) && save(&b, &g, &s, dir);
  if (ok) tick(&b, 1);
  gfree(&g);
  sfree(&s);
  for (int k = 0; k < b.nin; k++) close(b.in[k].fd);
  free(b.zbuf), free(b.raw), free(b.keys), free(b.nflags);
  vfree(&b.blobs), vfree(&b.strs), vfree(&b.refs), vfree(&b.rways), vfree(&b.feats), vfree(&b.restrs);
  vfree(&b.relways), vfree(&b.members), vfree(&b.mways), vfree(&b.needed), vfree(&b.coords), vfree(&b.exits);
  vfree(&b.srels.ids), vfree(&b.sways.ids), vfree(&b.snodes.ids);
  if (b.str.slot) pfree(&b.str);
  if (b.labels.slot) tfree(&b.labels);
  return ok ? NULL : b.err ? b.err : "memory";
}

// ------------------------------------------------------------------------------------------------ reading

struct roads {
  void *map;
  size_t size;
  head h;
  const char *str;
  size_t nstr;
  const label *labels;
  size_t nlabels;
  const int32_t *vert, *geom;
  const uint8_t *vflag, *post;
  const uint32_t *adj0, *adj, *grid0, *grid;
  const edge *edges;
  const restr *restr;
  const exitref *exits;
  const sdoc *docs;
  const sline *lines;
  const shouse *houses;
  const stok *toks;
  double kx;  // metres in a tenth of a microdegree of longitude, where the region is nearest a pole
};

roads *roads_open(const char *file) {
  int fd = open(file, O_RDONLY);
  if (fd < 0) return NULL;
  struct stat st;
  if (fstat(fd, &st) || (size_t)st.st_size < sizeof(head)) {
    close(fd);
    return NULL;
  }
  size_t size = (size_t)st.st_size;
  void *m = mmap(NULL, size, PROT_READ, MAP_SHARED, fd, 0);
  close(fd);
  if (m == MAP_FAILED) return NULL;
  roads *r = calloc(1, sizeof *r);
  if (!r) {
    munmap(m, size);
    return NULL;
  }
  r->map = m;
  r->size = size;
  memcpy(&r->h, m, sizeof r->h);
  head *h = &r->h;
  int ok = !memcmp(h->magic, MAGIC, sizeof MAGIC) && h->version == VERSION;
  for (int i = 0; ok && i < NSECT; i++) ok = h->off[i] % 8 == 0 && h->off[i] <= size && h->len[i] <= size - h->off[i];
  // each section as long as its count says
  const uint64_t *L = h->len;
  ok = ok && L[S_STR] >= 1 && L[S_LABEL] % sizeof(label) == 0 && L[S_VERT] == (uint64_t)h->nv * 8 &&
       L[S_VFLAG] == h->nv && L[S_ADJ0] == ((uint64_t)h->nv + 1) * 4 && L[S_ADJ] == (uint64_t)h->ne * 8 &&
       L[S_EDGE] == ((uint64_t)h->ne + 1) * sizeof(edge) && L[S_GEOM] % 8 == 0 &&
       L[S_RESTR] == (uint64_t)h->nr * sizeof(restr) && L[S_EXIT] == (uint64_t)h->nx * sizeof(exitref) &&
       L[S_GRID0] == (h->ne ? ((uint64_t)h->gw * h->gh + 1) * 4 : 0) && L[S_GRID] % 4 == 0 &&
       L[S_DOC] == (uint64_t)h->ndoc * sizeof(sdoc) && L[S_LINE] == ((uint64_t)h->nline + 1) * sizeof(sline) &&
       L[S_HOUSE] == (uint64_t)h->nhouse * sizeof(shouse) && L[S_TOK] == (uint64_t)h->ntok * sizeof(stok);
  if (ok) {
    const char *base = m;
#define SECT(T, i) ((const T *)(base + h->off[i]))
    r->str = SECT(char, S_STR);
    r->nstr = L[S_STR];
    r->labels = SECT(label, S_LABEL);
    r->nlabels = L[S_LABEL] / sizeof(label);
    r->vert = SECT(int32_t, S_VERT);
    r->vflag = SECT(uint8_t, S_VFLAG);
    r->adj0 = SECT(uint32_t, S_ADJ0);
    r->adj = SECT(uint32_t, S_ADJ);
    r->edges = SECT(edge, S_EDGE);
    r->geom = SECT(int32_t, S_GEOM);
    r->restr = SECT(restr, S_RESTR);
    r->exits = SECT(exitref, S_EXIT);
    r->grid0 = SECT(uint32_t, S_GRID0);
    r->grid = SECT(uint32_t, S_GRID);
    r->docs = SECT(sdoc, S_DOC);
    r->lines = SECT(sline, S_LINE);
    r->houses = SECT(shouse, S_HOUSE);
    r->toks = SECT(stok, S_TOK);
    r->post = SECT(uint8_t, S_POST);
#undef SECT
    // the ends of each run of indexes point inside what they index
    ok = r->str[r->nstr - 1] == 0 && r->adj0[h->nv] == 2 * (uint64_t)h->ne &&
         (uint64_t)r->edges[h->ne].geom * 8 == L[S_GEOM] && r->lines[h->nline].first == h->nhouse &&
         (!h->ne || (uint64_t)r->grid0[(size_t)h->gw * h->gh] * 4 == L[S_GRID]) &&
         (!h->ne || (h->carmax > 0 && h->gcell > 0));
    // and every index in between, so that a damaged file can't take a search outside it
    for (uint32_t e = 0; ok && e < h->ne; e++) {
      const edge *x = &r->edges[e];
      ok = x->u < h->nv && x->v < h->nv && x->geom <= x[1].geom && x->label < r->nlabels;
    }
    for (uint64_t i = 0; ok && i < 2 * (uint64_t)h->ne; i++) ok = r->adj[i] >> 1 < h->ne;
    for (uint32_t v = 0; ok && v < h->nv; v++) ok = r->adj0[v] <= r->adj0[v + 1];
    for (size_t c = 0; ok && h->ne && c < (size_t)h->gw * h->gh; c++) ok = r->grid0[c] <= r->grid0[c + 1];
    for (uint64_t i = 0; ok && i < L[S_GRID] / 4; i++) ok = r->grid[i] < h->ne;
    for (uint32_t i = 0; ok && i < h->nline; i++) ok = r->lines[i].first <= r->lines[i + 1].first;
    for (uint32_t i = 0; ok && i < h->ntok; i++) ok = r->toks[i].docs <= L[S_POST] && r->toks[i].lines <= L[S_POST];
  }
  if (!ok) {
    roads_close(r);
    return NULL;
  }
  double pole = fmin(90, fmax(fabs(h->minlat * 1e-7), fabs(h->maxlat * 1e-7)));
  r->kx = cos(pole * PI / 180) * M_PER_DEG * 1e-7;
  return r;
}

void roads_close(roads *r) {
  if (!r) return;
  munmap(r->map, r->size);
  free(r);
}

static const char *rs(const roads *r, uint32_t o) { return o < r->nstr ? r->str + o : ""; }

static int modeof(const char *m) { return !strcmp(m, "bike") ? BIKE : !strcmp(m, "foot") ? FOOT : CAR; }

static int clsof(const edge *e) { return e->cls < NCLASS ? e->cls : 0; }

// How fast an edge is gone along, m/s
static double mps(const edge *e, int m) {
  if (m == CAR) return e->speed > 0 ? e->speed / 3.6 : 1;
  if (m == FOOT) return clsof(e) == STEPS ? 0.8 : 1.4;
  if (e->flags & BIKE_PUSH) return clsof(e) == STEPS ? 0.5 : 1.4;
  int k = e->flags & BIKE_LANE ? 18 : CLASSES[clsof(e)].bike;
  return (k > 0 ? k : 12) / 3.6;
}

// What it costs a route: its time, more on roads a mode avoids
static double cost(const edge *e, int m) {
  double avoid = m == CAR               ? 1
                 : m == FOOT            ? CLASSES[clsof(e)].walkers / 10.0
                 : e->flags & BIKE_LANE ? 0.8
                                        : CLASSES[clsof(e)].bikes / 10.0;
  return e->len / mps(e, m) * avoid;
}

static uint32_t npts(const roads *r, uint32_t e) { return r->edges[e + 1].geom - r->edges[e].geom + 2; }

static void pt(const roads *r, uint32_t e, uint32_t i, int32_t *la, int32_t *lo) {
  edgept(r->edges, r->vert, r->geom, e, i, la, lo);
}

typedef struct {
  uint32_t e, k;     // the edge, and its segment from point k to k + 1
  double t, at, d;   // how far along the segment and along the edge, 0 to 1; metres from the point asked for
  int32_t lat, lon;  // where on the edge
} snapped;

// The nearest road a mode can go along, up to 20 km away
static int snap(const roads *r, double lat, double lon, int m, snapped *s) {
  const head *h = &r->h;
  if (!h->ne || !h->gw || !isfinite(lat) || !isfinite(lon) || fabs(lat) > 90 || fabs(lon) > 180) return 0;
  double la = lat * 1e7, lo = lon * 1e7, kx = cos(lat * PI / 180) * M_PER_DEG * 1e-7, ky = M_PER_DEG * 1e-7;
  long cx = (long)floor((lo - h->glon) / h->gcell), cy = (long)floor((la - h->glat) / h->gcell);
  double cellm = h->gcell * (kx < ky ? kx : ky);
  s->d = INFINITY;
  for (long ring = 0; ring < 1000; ring++) {
    if ((ring - 2) * cellm > s->d || (ring - 2) * cellm > 20000) break;
    for (long y = cy - ring; y <= cy + ring; y++) {
      int edge_row = y == cy - ring || y == cy + ring;
      for (long x = cx - ring; x <= cx + ring; x += edge_row || !ring ? 1 : 2 * ring) {
        if (x < 0 || y < 0 || x >= (long)h->gw || y >= (long)h->gh) continue;
        size_t c = (size_t)y * h->gw + (size_t)x;
        for (uint32_t i = r->grid0[c]; i < r->grid0[c + 1]; i++) {
          uint32_t e = r->grid[i];
          if (e >= h->ne || !(r->edges[e].flags & SNAP(m))) continue;
          uint32_t n = npts(r, e);
          int32_t pa, po, qa, qo;
          pt(r, e, 0, &pa, &po);
          for (uint32_t k = 0; k + 1 < n; k++, pa = qa, po = qo) {
            pt(r, e, k + 1, &qa, &qo);
            double ax = (po - lo) * kx, ay = (pa - la) * ky, bx = (qo - lo) * kx, by = (qa - la) * ky;
            double dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
            double t = l2 > 0 ? -(ax * dx + ay * dy) / l2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            double d = hypot(ax + t * dx, ay + t * dy);
            if (d < s->d) {
              s->d = d;
              s->e = e;
              s->k = k;
              s->t = t;
              s->lat = (int32_t)llround(pa + t * ((double)qa - pa));
              s->lon = (int32_t)llround(po + t * ((double)qo - po));
            }
          }
        }
      }
    }
  }
  if (!isfinite(s->d)) return 0;
  // how far along the edge it is
  double before = 0, total = 0;
  uint32_t n = npts(r, s->e);
  int32_t pa, po, qa, qo;
  pt(r, s->e, 0, &pa, &po);
  for (uint32_t k = 0; k + 1 < n; k++, pa = qa, po = qo) {
    pt(r, s->e, k + 1, &qa, &qo);
    double l = seglen(pa, po, qa, qo);
    if (k < s->k) before += l;
    if (k == s->k) before += s->t * l;
    total += l;
  }
  s->at = total > 0 ? before / total : 0;
  return 1;
}

typedef struct {
  float f, g;
  uint32_t s;
} hitem;

typedef struct {
  hitem *a;
  size_t n, cap;
} heap;

static int hpush(heap *h, float f, float g, uint32_t s) {
  if (h->n == h->cap) {
    size_t c = h->cap ? h->cap * 2 : 1024;
    hitem *a = realloc(h->a, c * sizeof *a);
    if (!a) return 0;
    h->a = a;
    h->cap = c;
  }
  size_t i = h->n++;
  while (i && h->a[(i - 1) / 2].f > f) {
    h->a[i] = h->a[(i - 1) / 2];
    i = (i - 1) / 2;
  }
  h->a[i] = (hitem){f, g, s};
  return 1;
}

static hitem hpop(heap *h) {
  hitem top = h->a[0], last = h->a[--h->n];
  size_t i = 0;
  for (;;) {
    size_t c = 2 * i + 1;
    if (c >= h->n) break;
    if (c + 1 < h->n && h->a[c + 1].f < h->a[c].f) c++;
    if (h->a[c].f >= last.f) break;
    h->a[i] = h->a[c];
    i = c;
  }
  if (h->n) h->a[i] = last;
  return top;
}

// Whether a mode may turn from directed edge a onto b at vertex v: an edge's direction is its low bit
static int turn(const roads *r, uint32_t a, uint32_t b, uint32_t v, int m) {
  if (m == FOOT || !(r->vflag[v] & V_RESTR)) return 1;
  uint32_t who = m == CAR ? R_CAR : R_BIKE, ea = a >> 1, eb = b >> 1;
  size_t lo = 0, hi = r->h.nr;
  while (lo < hi) {
    size_t mid = (lo + hi) / 2;
    if (r->restr[mid].via < v)
      lo = mid + 1;
    else
      hi = mid;
  }
  for (size_t i = lo; i < r->h.nr && r->restr[i].via == v; i++) {
    const restr *x = &r->restr[i];
    if (x->from != ea || !(x->kind & who)) continue;
    if (x->kind & R_ONLY ? x->to != eb : x->to == eb) return 0;
  }
  return 1;
}

// Which way a directed edge heads as it leaves its tail (out) or reaches its head, over 20 m or so of it
static double heads(const roads *r, uint32_t e, int d, int out) {
  int n = (int)npts(r, e), i = out ? 0 : n - 1, step = out ? 1 : -1, end = out ? n - 1 : 0;
  int32_t a[2], b[2];
#define P(i, c) pt(r, e, (uint32_t)(d ? n - 1 - (i) : (i)), &c[0], &c[1])
  P(i, a);
  do {
    i += step;
    P(i, b);
  } while (i != end && seglen(a[0], a[1], b[0], b[1]) < 20);
#undef P
  return out ? bearing(a[0], a[1], b[0], b[1]) : bearing(b[0], b[1], a[0], a[1]);
}

typedef struct {
  vec pts;  // int32 lat, lon
} line_t;

static int addpt(vec *v, int32_t la, int32_t lo) {
  if (v->n) {
    const int32_t *l = &VA(*v, int32_t)[2 * (v->n - 1)];
    if (l[0] == la && l[1] == lo) return 1;
  }
  int32_t *p = vpush(v);
  if (!p) return 0;
  p[0] = la;
  p[1] = lo;
  return 1;
}

// The points of edge e gone along in direction d, from a (or its tail) to b (or its head)
static int along(const roads *r, vec *v, uint32_t e, int d, const snapped *a, const snapped *b) {
  uint32_t n = npts(r, e);
  int32_t la, lo;
  if (a && !addpt(v, a->lat, a->lon)) return 0;
  if (!d) {
    for (uint32_t i = a ? a->k + 1 : 0; i <= (b ? b->k : n - 1); i++) {
      pt(r, e, i, &la, &lo);
      if (!addpt(v, la, lo)) return 0;
    }
  } else {
    for (int64_t i = a ? (int64_t)a->k : (int64_t)n - 1; i >= (b ? (int64_t)b->k + 1 : 0); i--) {
      pt(r, e, (uint32_t)i, &la, &lo);
      if (!addpt(v, la, lo)) return 0;
    }
  }
  return !b || addpt(v, b->lat, b->lon);
}

enum { T_DEPART, T_TURN, T_CONTINUE, T_FORK, T_RAMP, T_EXIT, T_MERGE, T_ROUNDABOUT, T_ARRIVE };
static const char *const TYPES[] = {"depart", "turn",  "continue",   "fork",  "ramp",
                                    "exit",   "merge", "roundabout", "arrive"};
static const char *const MODS[] = {"",      "straight",   "slight right", "right",      "sharp right",
                                   "uturn", "sharp left", "left",         "slight left"};

static int modof(double a) {
  double x = fabs(a);
  return x < 20 ? 1 : x < 50 ? (a > 0 ? 2 : 8) : x < 135 ? (a > 0 ? 3 : 7) : x < 170 ? (a > 0 ? 4 : 6) : 5;
}

typedef struct {
  int type, mod, nexit, bearing;
  uint32_t label, exit, at;
  uint8_t cls;
  double dist, time;
} step;

typedef struct {
  uint32_t e;
  int d;
  double len, time;
  uint32_t at;  // its last point
} piece;

static int islink(int c) {
  return c == MOTORWAY_LINK || c == TRUNK_LINK || c == PRIMARY_LINK || c == SECONDARY_LINK || c == TERTIARY_LINK;
}

// Whether two pieces of road are the same road to someone following directions: the same name or number
static int samename(const roads *r, uint32_t a, uint32_t b) {
  if (a == b || a >= r->nlabels || b >= r->nlabels) return a == b;
  const label *x = &r->labels[a], *y = &r->labels[b];
  return (x->name && x->name == y->name) || (x->ref && x->ref == y->ref) || (!x->name && !y->name && x->ref == y->ref);
}

static int hasname(const roads *r, uint32_t l) { return l < r->nlabels && (r->labels[l].name || r->labels[l].ref); }

static uint32_t exitat(const roads *r, uint32_t v) {
  size_t lo = 0, hi = r->h.nx;
  while (lo < hi) {
    size_t mid = (lo + hi) / 2;
    if (r->exits[mid].v < v)
      lo = mid + 1;
    else
      hi = mid;
  }
  return lo < r->h.nx && r->exits[lo].v == v ? r->exits[lo].ref : 0;
}

static void jlabel(jbuf *j, const roads *r, uint32_t l) {
  label x = l < r->nlabels ? r->labels[l] : (label){0, 0, 0, 0};
  jkey(j, "name"), jstr(j, rs(r, x.name)), jlit(j, ",");
  jkey(j, "ref"), jstr(j, rs(r, x.ref)), jlit(j, ",");
  jkey(j, "dest"), jstr(j, rs(r, x.dest)), jlit(j, ",");
  jkey(j, "destRef"), jstr(j, rs(r, x.dref));
}

static char *error(const char *what) {
  jbuf j = {0};
  jlit(&j, "{\"error\":");
  jstr(&j, what);
  jlit(&j, "}");
  return jdone(&j);
}

// The turns along the way, from each piece of road to the next
static int directions(const roads *r, const piece *ps, size_t np, int m, vec *steps) {
  const edge *E = r->edges;
  step cur = {
      T_DEPART, 0, 0, (int)lround(heads(r, ps[0].e, ps[0].d, 1)), E[ps[0].e].label, 0, 0, (uint8_t)clsof(&E[ps[0].e]),
      0,        0};
  int round = 0;
  for (size_t i = 0; i < np; i++) {
    cur.dist += ps[i].len;
    cur.time += ps[i].time;
    if (i + 1 == np) break;
    const piece *a = &ps[i], *b = &ps[i + 1];
    uint32_t v = a->d ? E[a->e].u : E[a->e].v;
    double in = heads(r, a->e, a->d, 0), outb = heads(r, b->e, b->d, 1), ang = turnof(in, outb);
    int ca = clsof(&E[a->e]), cb = clsof(&E[b->e]), ra = !!(E[a->e].flags & ROUND), rb = !!(E[b->e].flags & ROUND);
    // the other ways on from here
    int others = 0, other_ang_set = 0;
    double other_ang = 0;
    int exits_here = 0;
    for (uint32_t k = r->adj0[v]; k < r->adj0[v + 1]; k++) {
      uint32_t x = r->adj[k], e2 = x >> 1, d2 = x & 1;
      if (e2 >= r->h.ne || (e2 == b->e && (int)d2 == b->d) || e2 == a->e || !(E[e2].flags & GOES(m, d2))) continue;
      others++;
      if (!(E[e2].flags & ROUND)) exits_here++;
      double oa = turnof(in, heads(r, e2, (int)d2, 1));
      if (!other_ang_set || fabs(oa - ang) < fabs(other_ang - ang)) {
        other_ang = oa;
        other_ang_set = 1;
      }
    }
    if (m != FOOT) {
      if (rb && !ra) {  // into a roundabout: the step says which exit to take
        step *s = vpush(steps);
        if (!s) return 0;
        *s = cur;
        cur = (step){T_ROUNDABOUT, 0, 0, 0, E[b->e].label, 0, a->at, (uint8_t)cb, 0, 0};
        round = 1;
        continue;
      }
      if (ra && rb) {
        if (round) cur.nexit += exits_here;
        continue;
      }
      if (ra && !rb && round) {
        cur.nexit++;
        cur.label = E[b->e].label;
        cur.cls = (uint8_t)cb;
        round = 0;
        continue;
      }
    }
    // a turn where there's another way to go; where there isn't, only a new name, once it's more than a few metres
    int type = -1, mod = modof(ang), same = samename(r, E[a->e].label, E[b->e].label);
    if (!islink(ca) && islink(cb) && others)
      type = ca == MOTORWAY || ca == TRUNK ? T_EXIT : T_RAMP;
    else if (islink(ca) && (cb == MOTORWAY || cb == TRUNK))
      type = T_MERGE;
    else if (others && other_ang_set && fabs(ang) < 35 && fabs(other_ang) < 35 && !same) {
      type = T_FORK;
      mod = ang < other_ang ? 8 : 2;
    } else if (others && (fabs(ang) >= 40 || (!same && fabs(ang) >= 20)))
      type = T_TURN;
    else if (!same && hasname(r, E[b->e].label))
      type = T_CONTINUE;
    if (type < 0) continue;
    if (type == T_CONTINUE && (cur.type == T_CONTINUE || cur.type == T_DEPART) && cur.dist < 100) {
      cur.label = E[b->e].label;
      cur.cls = (uint8_t)cb;
      step *p = steps->n ? &VA(*steps, step)[steps->n - 1] : NULL;
      if (cur.type == T_CONTINUE && p && samename(r, p->label, cur.label)) {  // back on the road it was on
        p->dist += cur.dist;
        p->time += cur.time;
        cur = *p;
        steps->n--;
      }
      continue;
    }
    step *s = vpush(steps);
    if (!s) return 0;
    *s = cur;
    cur = (step){type, mod, 0, 0, E[b->e].label, type == T_EXIT ? exitat(r, v) : 0, a->at, (uint8_t)cb, 0, 0};
  }
  step *s = vpush(steps);
  if (!s) return 0;
  *s = cur;
  return 1;
}

char *roads_route(roads *r, double lat1, double lon1, double lat2, double lon2, const char *mode, double heading) {
  int m = modeof(mode ? mode : "car");
  snapped s1, s2;
  if (!snap(r, lat1, lon1, m, &s1)) return error("from");
  if (!snap(r, lat2, lon2, m, &s2)) return error("to");
  const edge *E = r->edges;
  size_t S = 2 * (size_t)r->h.ne;
  float *g = calloc(S, sizeof *g);
  uint32_t *par = calloc(S, sizeof *par);  // 0: not reached; NONE: a first state; else the state before, + 1
  heap h = {0};
  vec path, pts, steps;
  vinit(&path, 4, NULL);
  vinit(&pts, 8, NULL);
  vinit(&steps, sizeof(step), NULL);
  piece *ps = NULL;
  char *res = NULL;
  int ok = g && par;
  // seconds of cost a metre takes at least, for the estimate
  double least = m == CAR ? 1 / r->h.carmax : m == BIKE ? 0.8 / 5.0 : 0.9 / 1.4, ky = M_PER_DEG * 1e-7;
#define EST(v) \
  (least *     \
   hypot(((double)r->vert[2 * (size_t)(v) + 1] - s2.lon) * r->kx, ((double)r->vert[2 * (size_t)(v)] - s2.lat) * ky))
  double best = INFINITY;
  uint32_t last = NONE;
  int ends = -1;  // 0, 1: onto the last edge forwards or backwards; 2, 3: along the one edge, forwards or backwards
  const edge *se = &E[s1.e], *te = &E[s2.e];
  if (s1.e == s2.e) {
    if (s2.at >= s1.at && se->flags & FWD(m)) {
      best = (s2.at - s1.at) * cost(se, m);
      ends = 2;
    } else if (s2.at <= s1.at && se->flags & BWD(m)) {
      best = (s1.at - s2.at) * cost(se, m);
      ends = 3;
    }
  }
  for (int d = 0; ok && d < 2; d++) {
    if (!(se->flags & GOES(m, d))) continue;
    double c = (d ? s1.at : 1 - s1.at) * cost(se, m);
    if (m == CAR && isfinite(heading)) {  // turning around costs a driver time
      int32_t pa, po, qa, qo;
      pt(r, s1.e, s1.k, &pa, &po);
      pt(r, s1.e, s1.k + 1, &qa, &qo);
      double b = d ? bearing(qa, qo, pa, po) : bearing(pa, po, qa, qo);
      if (fabs(turnof(heading, b)) > 100) c += 60;
    }
    uint32_t s = s1.e * 2 + (uint32_t)d;
    g[s] = (float)c;
    par[s] = NONE;
    ok = hpush(&h, (float)(c + EST(d ? se->u : se->v)), (float)c, s);
  }
  while (ok && h.n) {
    hitem it = hpop(&h);
    if (it.f >= best) break;
    uint32_t s = it.s;
    if (it.g > g[s]) continue;
    uint32_t e = s >> 1, v = s & 1 ? E[e].u : E[e].v;
    if (m == CAR && r->vflag[v] & V_BARRIER) continue;  // a bollard, a gate that's shut: no further by car
    // on from v, turning back only where there's no other way
    int ways = 0;
    for (uint32_t i = r->adj0[v]; i < r->adj0[v + 1]; i++) {
      uint32_t a = r->adj[i];
      if ((a >> 1) != e && (a >> 1) < r->h.ne && E[a >> 1].flags & GOES(m, a & 1)) ways++;
    }
    // onto the last edge, and along it to the end
    int back = e == s2.e && ways;
    if (v == te->u && te->flags & FWD(m) && !back && turn(r, s, s2.e * 2, v, m)) {
      double c = it.g + s2.at * cost(te, m);
      if (c < best) {
        best = c;
        last = s;
        ends = 0;
      }
    }
    if (v == te->v && te->flags & BWD(m) && !back && turn(r, s, s2.e * 2 + 1, v, m)) {
      double c = it.g + (1 - s2.at) * cost(te, m);
      if (c < best) {
        best = c;
        last = s;
        ends = 1;
      }
    }
    for (uint32_t i = r->adj0[v]; ok && i < r->adj0[v + 1]; i++) {
      uint32_t a = r->adj[i], e2 = a >> 1, s2x = a;
      if (e2 >= r->h.ne || !(E[e2].flags & GOES(m, a & 1)) || (e2 == e && ways) || !turn(r, s, s2x, v, m)) continue;
      double ng = it.g + cost(&E[e2], m);
      if (par[s2x] && ng >= g[s2x]) continue;
      g[s2x] = (float)ng;
      par[s2x] = s + 1;
      ok = hpush(&h, (float)(ng + EST(a & 1 ? E[e2].u : E[e2].v)), (float)ng, s2x);
    }
  }
#undef EST
  if (!ok) goto done;
  if (ends < 0) {
    res = error("none");
    goto done;
  }
  // the edges along the way, first to last
  if (ends < 2) {
    for (uint32_t s = last; s != NONE && path.n <= S;) {
      uint32_t *p = vpush(&path);
      if (!p) goto done;
      *p = s;
      s = par[s] == NONE ? NONE : par[s] - 1;
    }
    for (size_t i = 0, j = path.n - 1; i < j; i++, j--) {
      uint32_t x = VA(path, uint32_t)[i];
      VA(path, uint32_t)[i] = VA(path, uint32_t)[j];
      VA(path, uint32_t)[j] = x;
    }
  }
  size_t np = ends < 2 ? path.n + 1 : 1;
  if (!(ps = calloc(np, sizeof *ps))) goto done;
  for (size_t i = 0; i < np; i++) {
    uint32_t e, d;
    double part;
    if (ends >= 2) {
      e = s1.e;
      d = (uint32_t)ends - 2;
      part = fabs(s2.at - s1.at);
    } else if (i + 1 == np) {
      e = s2.e;
      d = (uint32_t)ends;
      part = ends ? 1 - s2.at : s2.at;
    } else {
      e = VA(path, uint32_t)[i] >> 1;
      d = VA(path, uint32_t)[i] & 1;
      part = i ? 1 : d ? s1.at : 1 - s1.at;
    }
    ps[i].e = e;
    ps[i].d = (int)d;
    ps[i].len = part * E[e].len;
    ps[i].time = ps[i].len / mps(&E[e], m);
    const snapped *a = i == 0 ? &s1 : NULL, *b = i + 1 == np ? &s2 : NULL;
    if (!along(r, &pts, e, (int)d, a, b)) goto done;
    ps[i].at = pts.n ? (uint32_t)pts.n - 1 : 0;
  }
  if (!directions(r, ps, np, m, &steps)) goto done;
  {
    jbuf j = {0};
    double dist = 0, time = 0;
    for (size_t i = 0; i < np; i++) {
      dist += ps[i].len;
      time += ps[i].time;
    }
    jlit(&j, "{\"mode\":");
    jstr(&j, m == CAR ? "car" : m == BIKE ? "bike" : "foot");
    jlit(&j, ",\"dist\":"), jnum(&j, dist, 1);
    jlit(&j, ",\"time\":"), jnum(&j, time, 1);
    jlit(&j, ",\"from\":["), jnum(&j, s1.lon / 1e7, 6), jlit(&j, ","), jnum(&j, s1.lat / 1e7, 6);
    jlit(&j, "],\"to\":["), jnum(&j, s2.lon / 1e7, 6), jlit(&j, ","), jnum(&j, s2.lat / 1e7, 6);
    jlit(&j, "],\"points\":[");
    for (size_t i = 0; i < pts.n; i++) {
      const int32_t *p = &VA(pts, int32_t)[2 * i];
      jlit(&j, i ? ",[" : "["), jnum(&j, p[1] / 1e7, 6), jlit(&j, ","), jnum(&j, p[0] / 1e7, 6), jlit(&j, "]");
    }
    jlit(&j, "],\"steps\":[");
    const step *st = (const step *)steps.p;
    for (size_t i = 0; i < steps.n; i++) {
      jlit(&j, i ? ",{" : "{");
      jkey(&j, "type"), jstr(&j, TYPES[st[i].type]), jlit(&j, ",");
      jkey(&j, "mod"), jstr(&j, MODS[st[i].mod]), jlit(&j, ",");
      jlabel(&j, r, st[i].label), jlit(&j, ",");
      jkey(&j, "exit");
      if (st[i].type == T_ROUNDABOUT)
        jnum(&j, st[i].nexit, 0);
      else
        jstr(&j, rs(r, st[i].exit));
      jlit(&j, ","), jkey(&j, "cls"), jstr(&j, CLASSES[st[i].cls < NCLASS ? st[i].cls : 0].name);
      jlit(&j, ","), jkey(&j, "dist"), jnum(&j, st[i].dist, 1);
      jlit(&j, ","), jkey(&j, "time"), jnum(&j, st[i].time, 1);
      jlit(&j, ","), jkey(&j, "at"), jnum(&j, st[i].at, 0);
      if (st[i].type == T_DEPART) jlit(&j, ","), jkey(&j, "bearing"), jnum(&j, st[i].bearing, 0);
      jlit(&j, "}");
    }
    // the end: which side of the road it's on, when it's off to one side
    double side = 0;
    double ex = (lon2 * 1e7 - s2.lon) * r->kx, ey = (lat2 * 1e7 - s2.lat) * ky;
    if (pts.n >= 2 && hypot(ex, ey) > 10) {
      const int32_t *p = &VA(pts, int32_t)[2 * (pts.n - 2)];
      side = turnof(bearing(p[0], p[1], p[2], p[3]), atan2(ex, ey) * 180 / PI);
    }
    jlit(&j, steps.n ? ",{" : "{");
    jkey(&j, "type"), jstr(&j, "arrive"), jlit(&j, ",");
    jkey(&j, "mod"),
        jstr(&j, side > 20 && side < 160     ? "right"
                 : side < -20 && side > -160 ? "left"
                                             : ""),
        jlit(&j, ",");
    jlabel(&j, r, E[ps[np - 1].e].label);
    jlit(&j, ",\"exit\":\"\",\"cls\":"), jstr(&j, CLASSES[clsof(&E[ps[np - 1].e])].name);
    jlit(&j, ",\"dist\":0,\"time\":0,\"at\":"), jnum(&j, pts.n ? (double)pts.n - 1 : 0, 0), jlit(&j, "}]}");
    res = jdone(&j);
  }
done:
  free(g), free(par), free(h.a), free(ps);
  vfree(&path), vfree(&pts), vfree(&steps);
  return res;
}

// ------------------------------------------------------------------------------------------------ search

typedef struct {
  char w[100];
  size_t n;
  int prefix, digit;
  char alt[4][12];  // what the word could be the start of, abbreviated: "stre" for "st"
  int nalt;
} qword;

typedef struct {
  qword q[12];
  int n;
} query;

static void addq(void *ctx, const char *w, size_t n, int extra) {
  query *q = ctx;
  if (extra || q->n == 12 || n >= sizeof q->q[0].w) return;
  qword *x = &q->q[q->n++];
  memset(x, 0, sizeof *x);
  memcpy(x->w, w, n);
  x->n = n;
  x->digit = w[0] >= '0' && w[0] <= '9';
}

static int wmatch(const qword *q, const char *w, size_t n) {
  if (q->prefix ? n >= q->n && !memcmp(w, q->w, q->n) : n == q->n && !memcmp(w, q->w, n)) return 1;
  for (int i = 0; i < q->nalt; i++)
    if (strlen(q->alt[i]) == n && !memcmp(q->alt[i], w, n)) return 1;
  return 0;
}

// The first word in the index at or after w
static uint32_t tfirst(const roads *r, const char *w, size_t n, int past) {
  uint32_t lo = 0, hi = r->h.ntok;
  while (lo < hi) {
    uint32_t mid = lo + (hi - lo) / 2;
    const char *t = rs(r, r->toks[mid].s);
    int c = strncmp(t, w, n);
    if (!c && !past && t[n]) c = 1;
    if (past ? c <= 0 : c < 0)
      lo = mid + 1;
    else
      hi = mid;
  }
  return lo;
}

// The index's words a query word matches: a range of them, or one for each abbreviation it could be
typedef struct {
  uint32_t lo[5], hi[5];
  int n;
} spans;

static spans spansof(const roads *r, const qword *q) {
  spans s = {{0}, {0}, 0};
  uint32_t lo = tfirst(r, q->w, q->n, 0);
  uint32_t hi = q->prefix                                               ? tfirst(r, q->w, q->n, 1)
                : lo < r->h.ntok && !strcmp(rs(r, r->toks[lo].s), q->w) ? lo + 1
                                                                        : lo;
  if (hi > lo) {
    s.lo[s.n] = lo;
    s.hi[s.n++] = hi;
  }
  for (int i = 0; i < q->nalt; i++) {
    uint32_t a = tfirst(r, q->alt[i], strlen(q->alt[i]), 0);
    if (a < r->h.ntok && !strcmp(rs(r, r->toks[a].s), q->alt[i])) {
      s.lo[s.n] = a;
      s.hi[s.n++] = a + 1;
    }
  }
  return s;
}

static uint64_t spancount(const roads *r, spans s, int lines) {
  uint64_t n = 0;
  for (int i = 0; i < s.n; i++)
    for (uint32_t t = s.lo[i]; t < s.hi[i]; t++) n += lines ? r->toks[t].nlines : r->toks[t].ndocs;
  return n;
}

// The items with any of the words in s, in order, each once, up to cap
static size_t gather(const roads *r, spans s, int lines, uint32_t *out, size_t cap) {
  size_t n = 0;
  for (int i = 0; i < s.n; i++)
    for (uint32_t t = s.lo[i]; t < s.hi[i] && n < cap; t++) {
      const uint8_t *p = r->post + (lines ? r->toks[t].lines : r->toks[t].docs);
      const uint8_t *end = r->post + r->h.len[S_POST];
      uint32_t count = lines ? r->toks[t].nlines : r->toks[t].ndocs, item = 0;
      for (uint32_t k = 0; k < count && n < cap && p < end; k++) {
        uint32_t x = 0;
        for (int sh = 0; p < end && sh < 35; sh += 7) {
          x |= (uint32_t)(*p & 0x7f) << sh;
          if (!(*p++ & 0x80)) break;
        }
        item += x;
        out[n++] = item;
      }
    }
  if (s.n > 1 || (s.n == 1 && s.hi[0] - s.lo[0] > 1)) {
    qsort(out, n, 4, byu32);
    size_t u = 0;
    for (size_t i = 0; i < n; i++)
      if (!u || out[i] != out[u - 1]) out[u++] = out[i];
    n = u;
  }
  return n;
}

// The words of one thing found, and which query words they match, title words counting more
typedef struct {
  const query *q;
  uint32_t title, other;  // a bit for each query word matched in the title, and elsewhere
  int intitle, ntitle, titlematched;
} matcher;

static void matchword(void *ctx, const char *w, size_t n, int extra) {
  matcher *x = ctx;
  int any = 0;
  for (int i = 0; i < x->q->n; i++)
    if (wmatch(&x->q->q[i], w, n)) {
      any = 1;
      if (x->intitle)
        x->title |= 1u << i;
      else
        x->other |= 1u << i;
    }
  if (x->intitle && !extra) {
    x->ntitle++;
    x->titlematched += any;
  }
}

typedef struct {
  double score;
  int kind;  // 0 a doc, 1 a house
  uint32_t i, line;
  double dist;
} found;

// Whether a is better than b: its score, or nearer when they're the same
static int better(const found *a, const found *b) {
  return a->score > b->score || (a->score == b->score && a->dist < b->dist);
}

// Keeps the best few found, best first
static void keep(found *top, int *n, int limit, found f) {
  if (*n == limit && !better(&f, &top[limit - 1])) return;
  int i = *n < limit ? (*n)++ : limit - 1;
  while (i > 0 && better(&f, &top[i - 1])) {
    top[i] = top[i - 1];
    i--;
  }
  top[i] = f;
}

static double far_off(double km) { return 6 * log2(1 + km / 2); }

static double distto(const roads *r, double lat, double lon, int32_t la, int32_t lo) {
  if (!isfinite(lat) || !isfinite(lon)) return NAN;
  (void)r;
  return seglen((int32_t)llround(lat * 1e7), (int32_t)llround(lon * 1e7), la, lo);
}

static const double PLACE_WEIGHT[] = {0, 30, 24, 18, 12, 18, 22, 14, 12, 8, 16};

static void jfound(jbuf *j, const roads *r, const found *f) {
  if (f->kind == 0) {
    const sdoc *d = &r->docs[f->i];
    jlit(j, "{\"kind\":");
    jstr(j, d->kind == D_PLACE ? "place" : d->kind == D_POI ? "poi" : "street");
    jlit(j, ",\"name\":"), jstr(j, rs(r, d->name));
    jlit(j, ",\"cat\":"), jstr(j, rs(r, d->cat));
    jlit(j, ",\"place\":"), jstr(j, d->kind == D_PLACE && d->rank < NPLACE ? PLACES[d->rank] : "");
    jlit(j, ",\"house\":"), jstr(j, rs(r, d->house));
    jlit(j, ",\"street\":"), jstr(j, rs(r, d->street));
    jlit(j, ",\"city\":"), jstr(j, rs(r, d->city));
    jlit(j, ",\"postcode\":"), jstr(j, rs(r, d->postcode));
    jlit(j, ",\"lat\":"), jnum(j, d->lat / 1e7, 6);
    jlit(j, ",\"lon\":"), jnum(j, d->lon / 1e7, 6);
  } else {
    const shouse *h = &r->houses[f->i];
    const sline *l = &r->lines[f->line];
    jlit(j, "{\"kind\":\"address\",\"name\":\"\",\"cat\":\"\",\"place\":\"\",\"house\":"), jstr(j, rs(r, h->house));
    jlit(j, ",\"street\":"), jstr(j, rs(r, l->street));
    jlit(j, ",\"city\":"), jstr(j, rs(r, l->city));
    jlit(j, ",\"postcode\":"), jstr(j, rs(r, l->postcode));
    jlit(j, ",\"lat\":"), jnum(j, h->lat / 1e7, 6);
    jlit(j, ",\"lon\":"), jnum(j, h->lon / 1e7, 6);
  }
  jlit(j, ",\"dist\":"), jnum(j, f->dist, 0), jlit(j, "}");
}

#define CANDIDATES 100000

char *roads_search(roads *r, const char *text, double lat, double lon, int limit) {
  if (limit < 1) limit = 1;
  if (limit > 50) limit = 50;
  query q;
  memset(&q, 0, sizeof q);
  words(text ? text : "", addq, &q);
  size_t tl = text ? strlen(text) : 0;
  // the last word is still being typed unless a space follows it
  if (q.n && tl && !(text[tl - 1] == ' ' || text[tl - 1] == ',')) {
    qword *x = &q.q[q.n - 1];
    x->prefix = 1;
    for (size_t i = 0; x->n >= 2 && i < NSHORT && x->nalt < 4; i++)
      if (!strncmp(SHORT[i].full, x->w, x->n) && strlen(SHORT[i].abbr) < sizeof x->alt[0])
        strcpy(x->alt[x->nalt++], SHORT[i].abbr);
  }
  found top[50];
  int nf = 0;
  uint32_t *cand = malloc(CANDIDATES * sizeof *cand);
  if (!cand) return NULL;
  uint32_t all = q.n >= 32 ? ~0u : (1u << q.n) - 1;
  if (q.n && r->h.ntok) {
    // places, points of interest and streets with every word
    int rare = -1;
    uint64_t fewest = UINT64_MAX;
    spans sp[12];
    for (int i = 0; i < q.n; i++) {
      sp[i] = spansof(r, &q.q[i]);
      uint64_t c = spancount(r, sp[i], 0);
      if (c < fewest) {
        fewest = c;
        rare = i;
      }
    }
    size_t nc = fewest ? gather(r, sp[rare], 0, cand, CANDIDATES) : 0;
    for (size_t k = 0; k < nc; k++) {
      if (cand[k] >= r->h.ndoc) continue;
      const sdoc *d = &r->docs[cand[k]];
      matcher mt = {&q, 0, 0, 1, 0, 0};
      words(rs(r, d->name), matchword, &mt);
      mt.intitle = 0;
      words(rs(r, d->street), matchword, &mt);
      words(rs(r, d->city), matchword, &mt);
      words(rs(r, d->postcode), matchword, &mt);
      if (d->cat) catwords(rs(r, d->cat), d->kit, matchword, &mt);
      if (((mt.title | mt.other) & all) != all) continue;
      double km = distto(r, lat, lon, d->lat, d->lon) / 1000;
      double s = d->kind == D_PLACE ? PLACE_WEIGHT[d->rank < NPLACE ? d->rank : 0] + 2 * log10(1 + d->pop)
                 : d->kind == D_POI ? 12
                                    : 10;
      for (int i = 0; i < q.n; i++) s += mt.title >> i & 1 ? 10 : 4;
      if (mt.ntitle && mt.titlematched == mt.ntitle) s += 8;
      if (isfinite(km)) s -= far_off(km);
      keep(top, &nf, limit, (found){s, 0, cand[k], 0, km * 1000});
    }
    // addresses: a number, and the words of a street, its town or postcode
    for (int hn = 0, tried = 0; hn < q.n && tried < 2; hn++) {
      if (!q.q[hn].digit || q.n < 2) continue;
      tried++;
      int rare2 = -1;
      fewest = UINT64_MAX;
      for (int i = 0; i < q.n; i++) {
        if (i == hn) continue;
        uint64_t c = spancount(r, sp[i], 1);
        if (c < fewest) {
          fewest = c;
          rare2 = i;
        }
      }
      size_t nl = rare2 >= 0 && fewest ? gather(r, sp[rare2], 1, cand, CANDIDATES) : 0;
      uint32_t need = all & ~(1u << hn);
      for (size_t k = 0; k < nl; k++) {
        if (cand[k] >= r->h.nline) continue;
        const sline *l = &r->lines[cand[k]];
        matcher mt = {&q, 0, 0, 1, 0, 0};
        words(rs(r, l->street), matchword, &mt);
        mt.intitle = 0;
        words(rs(r, l->city), matchword, &mt);
        words(rs(r, l->postcode), matchword, &mt);
        if (((mt.title | mt.other) & need) != need) continue;
        for (uint32_t i = l->first; i < r->lines[cand[k] + 1].first && i < r->h.nhouse; i++) {
          const shouse *h = &r->houses[i];
          query one = {{q.q[hn]}, 1};
          matcher hm = {&one, 0, 0, 1, 0, 0};
          words(rs(r, h->house), matchword, &hm);
          if (!hm.title) continue;
          double km = distto(r, lat, lon, h->lat, h->lon) / 1000;
          double s = 14 + (q.q[hn].prefix ? 3 : 6);
          for (int w = 0; w < q.n; w++)
            if (w != hn) s += mt.title >> w & 1 ? 10 : 4;
          if (isfinite(km)) s -= far_off(km);
          keep(top, &nf, limit, (found){s, 1, i, cand[k], km * 1000});
        }
      }
    }
  }
  free(cand);
  jbuf j = {0};
  jlit(&j, "[");
  for (int i = 0; i < nf; i++) {
    if (i) jlit(&j, ",");
    jfound(&j, r, &top[i]);
  }
  jlit(&j, "]");
  return jdone(&j);
}

char *roads_nearest(roads *r, const char *kind, double lat, double lon, int limit) {
  if (limit < 1) limit = 1;
  if (limit > 50) limit = 50;
  size_t k = 0;
  for (size_t i = 1; i < NKIT; i++)
    if (kind && !strcmp(kind, KIT[i].kind)) k = i;
  found top[50];
  int nf = 0;
  for (uint32_t i = 0; k && isfinite(lat) && isfinite(lon) && i < r->h.ndoc; i++) {
    const sdoc *d = &r->docs[i];
    if (d->kit != k) continue;
    double m = distto(r, lat, lon, d->lat, d->lon);
    keep(top, &nf, limit, (found){-m, 0, i, 0, m});
  }
  jbuf j = {0};
  jlit(&j, "[");
  for (int i = 0; i < nf; i++) {
    if (i) jlit(&j, ",");
    jfound(&j, r, &top[i]);
  }
  jlit(&j, "]");
  return jdone(&j);
}

// ------------------------------------------------------------------------------------------------ for tests

#ifdef ROADS_CLI
// How far it's got, on a terminal; ROADS_STOP=0.5 stops it halfway, as the app does when it's told to
static int shown(void *ctx, double done) {
  const char *stop = getenv("ROADS_STOP");
  if (ctx) fprintf(stderr, "\r%3.0f%%", done * 100);
  return stop && done >= atof(stop);
}

int main(int argc, char **argv) {
  if (argc == 2 && !strcmp(argv[1], "check")) {  // the tables a binary search reads are in order
    for (int i = 1; i < NKEYS; i++)
      if (strcmp(KEYS[i - 1], KEYS[i]) >= 0) return printf("KEYS out of order at %s\n", KEYS[i]), 1;
    for (size_t i = 1; i < NSHORT; i++)
      if (strcmp(SHORT[i - 1].full, SHORT[i].full) >= 0) return printf("SHORT out of order at %s\n", SHORT[i].full), 1;
    return puts("ok"), 0;
  }
  if (argc >= 4 && !strcmp(argv[1], "build")) {
    char files[8192] = "";
    for (int i = 2; i < argc - 1; i++)
      snprintf(files + strlen(files), sizeof files - strlen(files), "%s%s", i > 2 ? "\n" : "", argv[i]);
    const char *e = roads_build(files, argv[argc - 1], shown, isatty(2) ? stderr : NULL);
    if (isatty(2)) fprintf(stderr, "\n");
    if (e) return printf("error: %s\n", e), 1;
    return 0;
  }
  if (argc < 3) {
    fprintf(stderr,
            "roads build FILE.osm.pbf... DIR | route DIR LAT LON LAT LON car|bike|foot [HEADING] | "
            "search DIR WORDS LAT LON [LIMIT] | nearest DIR KIND LAT LON [LIMIT]\n");
    return 2;
  }
  char path[1100];
  snprintf(path, sizeof path, "%s/roads.bin", argv[2]);
  roads *r = roads_open(path);
  if (!r) return fprintf(stderr, "can't open %s\n", path), 1;
  char *out = NULL;
  if (!strcmp(argv[1], "route") && argc >= 8)
    out = roads_route(r, atof(argv[3]), atof(argv[4]), atof(argv[5]), atof(argv[6]), argv[7],
                      argc > 8 ? atof(argv[8]) : NAN);
  else if (!strcmp(argv[1], "search") && argc >= 6)
    out = roads_search(r, argv[3], atof(argv[4]), atof(argv[5]), argc > 6 ? atoi(argv[6]) : 10);
  else if (!strcmp(argv[1], "nearest") && argc >= 6)
    out = roads_nearest(r, argv[3], atof(argv[4]), atof(argv[5]), argc > 6 ? atoi(argv[6]) : 10);
  else if (!strcmp(argv[1], "info"))
    printf(
        "{\"vertices\":%u,\"edges\":%u,\"restrictions\":%u,\"exits\":%u,\"docs\":%u,\"lines\":%u,\"houses\":%u,"
        "\"words\":%u}\n",
        r->h.nv, r->h.ne, r->h.nr, r->h.nx, r->h.ndoc, r->h.nline, r->h.nhouse, r->h.ntok);
  if (out) puts(out);
  free(out);
  roads_close(r);
  return 0;
}
#endif
