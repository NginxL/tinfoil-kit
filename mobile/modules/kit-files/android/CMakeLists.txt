# roads.c, the directions engine that iOS compiles too, and its glue to Roads.kt: see Roads.kt
cmake_minimum_required(VERSION 3.22.1)
project(kitroads C)
add_library(kitroads SHARED ../ios/roads.c src/main/cpp/roads-jni.c)
target_include_directories(kitroads PRIVATE ../ios)
# Fast in debug builds too: preparing a region's roads takes minutes unoptimized
target_compile_options(kitroads PRIVATE -O2 -Wall)
target_link_libraries(kitroads z m)
