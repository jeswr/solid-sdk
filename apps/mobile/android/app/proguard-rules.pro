# AUTHORED-BY Claude Opus 5.6
# R8 rules for release builds. Capacitor, Firebase and AndroidX ship their own consumer rules
# (Capacitor's keeps every Plugin subclass whole); these cover what those leave out.

# Capacitor reads these annotations by reflection. In full mode R8 drops the default values of an
# annotation type that is not itself kept, and SystemBars relies on CapacitorPlugin's empty name.
-keepattributes RuntimeVisibleAnnotations,AnnotationDefault
-keep @interface com.getcapacitor.annotation.** { *; }
-keep @interface com.getcapacitor.PluginMethod { *; }
-keep @interface com.getcapacitor.NativePlugin { *; }

# The page calls the bridge's postMessage by name if WebView ever uses a JavaScript interface.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Readable line numbers in crash reports; mapping.txt restores the names.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
