# zstd-jni's native code looks up its classes' fields by name, and its package brings no rules of its own: without
# this, the release build renames them and the app stops at the first book page it unpacks (Clusters in Books.kt)
-keep class com.github.luben.zstd.** { *; }

# roads-jni.c finds Roads' native functions, and the one it calls back, by name (Roads.kt)
-keep class expo.modules.kitfiles.Roads {
  native <methods>;
  public static boolean tick(double);
}

# LiteRT-LM's native code calls back into its Kotlin classes by name, and reads its settings from them (AI.kt)
-keep class com.google.ai.edge.litertlm.** { *; }
