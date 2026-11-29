// Between Roads.kt and roads.c (in ios/, which iOS compiles too). Text crosses as UTF-8 in byte arrays, since JNI's
// own strings are a variant of UTF-8 that a name with an emoji in it breaks.
#include <jni.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "KitRoads.h"

// A byte array as a C string, or NULL when out of memory
static char *text(JNIEnv *env, jbyteArray a) {
  jsize n = a ? (*env)->GetArrayLength(env, a) : 0;
  char *s = malloc((size_t)n + 1);
  if (!s) return NULL;
  if (n) (*env)->GetByteArrayRegion(env, a, 0, n, (jbyte *)s);
  s[n] = 0;
  return s;
}

// roads.c's JSON as a byte array, and freed
static jbyteArray json(JNIEnv *env, char *j) {
  if (!j) return NULL;
  size_t n = strlen(j);
  jbyteArray a = n <= INT32_MAX ? (*env)->NewByteArray(env, (jsize)n) : NULL;
  if (a) (*env)->SetByteArrayRegion(env, a, 0, (jsize)n, (const jbyte *)j);
  free(j);
  return a;
}

typedef struct {
  JNIEnv *env;
  jclass roads;
  jmethodID tick;
} build;

// Roads.tick, which says whether to stop
static int progress(void *ctx, double done) {
  build *b = ctx;
  jboolean stop = (*b->env)->CallStaticBooleanMethod(b->env, b->roads, b->tick, done);
  if ((*b->env)->ExceptionCheck(b->env)) {
    (*b->env)->ExceptionClear(b->env);
    return 1;
  }
  return stop;
}

JNIEXPORT jstring JNICALL Java_expo_modules_kitfiles_Roads_nativeBuild(JNIEnv *env, jclass roads, jbyteArray pbf,
                                                                       jbyteArray dir) {
  build b = {env, roads, (*env)->GetStaticMethodID(env, roads, "tick", "(D)Z")};
  if (!b.tick) (*env)->ExceptionClear(env);  // then it builds all the same, without saying how far it is
  char *p = text(env, pbf), *d = text(env, dir);
  const char *failed = p && d ? roads_build(p, d, b.tick ? progress : NULL, &b) : "memory";
  free(p);
  free(d);
  return failed ? (*env)->NewStringUTF(env, failed) : NULL;
}

JNIEXPORT jlong JNICALL Java_expo_modules_kitfiles_Roads_nativeOpen(JNIEnv *env, jclass c, jbyteArray file) {
  char *f = text(env, file);
  roads *r = f ? roads_open(f) : NULL;
  free(f);
  return (jlong)(intptr_t)r;
}

JNIEXPORT void JNICALL Java_expo_modules_kitfiles_Roads_nativeClose(JNIEnv *env, jclass c, jlong r) {
  roads_close((roads *)(intptr_t)r);
}

JNIEXPORT jbyteArray JNICALL Java_expo_modules_kitfiles_Roads_nativeRoute(JNIEnv *env, jclass c, jlong r, jdouble lat1,
                                                                          jdouble lon1, jdouble lat2, jdouble lon2,
                                                                          jbyteArray mode, jdouble heading) {
  char *m = text(env, mode);
  char *j = m ? roads_route((roads *)(intptr_t)r, lat1, lon1, lat2, lon2, m, heading) : NULL;
  free(m);
  return json(env, j);
}

JNIEXPORT jbyteArray JNICALL Java_expo_modules_kitfiles_Roads_nativeSearch(JNIEnv *env, jclass c, jlong r,
                                                                           jbyteArray words, jdouble lat, jdouble lon,
                                                                           jint limit) {
  char *w = text(env, words);
  char *j = w ? roads_search((roads *)(intptr_t)r, w, lat, lon, limit) : NULL;
  free(w);
  return json(env, j);
}

JNIEXPORT jbyteArray JNICALL Java_expo_modules_kitfiles_Roads_nativeNearest(JNIEnv *env, jclass c, jlong r,
                                                                            jbyteArray kind, jdouble lat, jdouble lon,
                                                                            jint limit) {
  char *k = text(env, kind);
  char *j = k ? roads_nearest((roads *)(intptr_t)r, k, lat, lon, limit) : NULL;
  free(k);
  return json(env, j);
}
