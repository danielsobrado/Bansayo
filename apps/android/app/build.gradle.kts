plugins {
    id("com.android.application")
}

android {
    namespace = "app.bansayo.android"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.bansayo.android"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
    }

    // One shared debug key (committed, not secret) so CI and local builds install over each other
    // instead of failing with INSTALL_FAILED_UPDATE_INCOMPATIBLE. Never use it for a store release.
    signingConfigs {
        getByName("debug") {
            storeFile = rootProject.file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    // The shared exercise library: the phone checks workouts and names exercises from it.
    sourceSets.getByName("main").assets.srcDirs("src/main/assets", "../../../content")

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // ComponentActivity is a LifecycleOwner, which CameraX binds to; no AppCompat or Compose.
    implementation("androidx.activity:activity:1.8.0")
    implementation("androidx.camera:camera-core:1.6.1")
    implementation("androidx.camera:camera-camera2:1.6.1")
    implementation("androidx.camera:camera-lifecycle:1.6.1")
    implementation("androidx.camera:camera-view:1.6.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.google.mlkit:pose-detection:18.0.0-beta5")
    implementation("com.google.mlkit:pose-detection-accurate:18.0.0-beta5")
    implementation("org.yaml:snakeyaml:2.3")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    testImplementation("junit:junit:4.13.2")
    // The real org.json: android.jar only has stubs in local unit tests.
    testImplementation("org.json:json:20240303")
}
