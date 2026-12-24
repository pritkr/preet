# Preet Android core (dev.preet.music.core) — R8/ProGuard consumer rules.
#
# JNI symbols in src/main/cpp/preet_jni.c bind strictly by mangled class +
# method name:
#   Java_dev_preet_music_core_PreetCoreBridge_*           (8 preet_* ABI calls)
#   Java_dev_preet_music_core_PreetDspAudioProcessor_*    (4 limiter calls)
# Kotlin `external fun` declarations compile to JVM `native` methods, so the
# classes, their native/external methods, and nested types must not be renamed,
# shrunk, or stripped by a consuming app's minifier.

# Thin JNI bridge singleton (fields, INSTANCE holder, native methods).
-keep class dev.preet.music.core.PreetCoreBridge { *; }

# Lifecycle-safe runtime handle nested inside the bridge.
-keep class dev.preet.music.core.PreetCoreBridge$Handle { *; }

# Media3-style 0-200% DSP audio processor (native limiter bindings).
-keep class dev.preet.music.core.PreetDspAudioProcessor { *; }
-keep class dev.preet.music.core.PreetDspAudioProcessor$Companion { *; }
-keep class dev.preet.music.core.PreetDspAudioProcessor$PcmFormat { *; }

# Defensive rule for any future JNI class in this package: keep native methods
# (and their declaring classes) together with the signature types they use.
-keepclasseswithmembernames,includedescriptorclasses class dev.preet.music.core.** {
    native <methods>;
}
