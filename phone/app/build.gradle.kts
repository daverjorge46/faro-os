plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Built on each Faro server by faro-phone-build, signed with that server's own key.
android {
    namespace = "os.faro.phone"
    compileSdk = 35

    defaultConfig {
        // The published app (YoYoClaw) has its own id, so it can sit beside an owner's own Faro Phone.
        applicationId = System.getenv("FARO_PHONE_APP_ID")?.takeIf { Regex("^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+$").matches(it) } ?: "os.faro.phone"
        minSdk = 29 // Android 10: car tablets (screenshots need 11; everything else works)
        targetSdk = 35
        versionCode = (System.getenv("FARO_PHONE_VERSION_CODE") ?: "1").toInt()
        versionName = System.getenv("FARO_PHONE_VERSION_NAME") ?: "0.1"
        // The app wears the agent's name (and, through the build script, its picture).
        resValue("string", "app_name", (System.getenv("FARO_PHONE_APP_NAME") ?: "Faro").replace("'", "\\'"))
    }

    signingConfigs {
        create("release") {
            storeFile = file(System.getenv("FARO_PHONE_KEYSTORE") ?: "missing.jks")
            storePassword = System.getenv("FARO_PHONE_KEYSTORE_PASSWORD")
            keyAlias = "faro-phone"
            keyPassword = System.getenv("FARO_PHONE_KEYSTORE_PASSWORD")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
    }

    lint {
        abortOnError = true
        // Home-screen widgets are RemoteViews, which only know android:tint (there is no AppCompat there);
        // voice search in Android Auto goes through the media session (onPlayFromSearch), not an activity.
        disable += setOf("UseAppTint", "MissingIntentFilterForMediaSearch")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // Registering broadcast receivers with explicit export flags on every Android version.
    implementation("androidx.core:core-ktx:1.13.1")
    // Passkeys inside the app's Faro screen (WebView WebAuthn).
    implementation("androidx.webkit:webkit:1.14.0")
    // Phrases of a call turned into text on the phone (Google's on-device speech recognition).
    implementation("com.google.mlkit:genai-speech-recognition:1.0.0-alpha2")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    // "Scan with the camera" in Documents: Google's document scanner (finds the edges, crops, straightens).
    implementation("com.google.android.gms:play-services-mlkit-document-scanner:16.0.0")
    // The wake phrase in the simple view: a small offline speech model on the phone (Apache-2.0).
    implementation("com.alphacephei:vosk-android:0.3.47@aar")
    implementation("net.java.dev.jna:jna:5.13.0@aar")
}
