// Directions and address search on the phone, in C, shared by iOS and Android: what Roads.swift and Roads.kt call.
// roads.c has how they work.
#pragma once

// Reads the region's road data (an OpenStreetMap extract, .osm.pbf, or several side by side: a path on each line of
// pbfs) and writes the phone's own file from it, roads.bin, into dir. progress(ctx, done) is called now and then with
// how far it is, 0 to 1; returning nonzero stops it. Returns NULL once roads.bin is there, or what went wrong:
// "damaged", "unreadable", "memory", "room", "stopped".
const char *roads_build(const char *pbfs, const char *dir, int (*progress)(void *ctx, double done), void *ctx);

typedef struct roads roads;

// roads.bin, mapped into memory, or NULL when it isn't there or isn't one this version reads
roads *roads_open(const char *file);
void roads_close(roads *r);

// Each returns JSON, which the caller frees with free(), or NULL when out of memory. Coordinates are degrees; a
// missing one is NaN.
// The fastest way by "car", "bike" or on "foot", with each turn. heading: which way the person is going, in degrees
// from north, so that a route found again on the way starts the way they're facing.
char *roads_route(roads *r, double lat1, double lon1, double lat2, double lon2, const char *mode, double heading);
// Places, points of interest, streets and addresses that match the words, best first, nearest first among equals
char *roads_search(roads *r, const char *query, double lat, double lon, int limit);
// The nearest of one of the kit page's kinds: "hospital", "pharmacy", "gas" and the rest
char *roads_nearest(roads *r, const char *kind, double lat, double lon, int limit);
