plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dev.preet.music.core"
    compileSdk = 36

    defaultConfig {
        minSdk = 28

        consumerProguardFiles("consumer-rules.pro")

        ndk {
            // Locked consensus waiver: Blood v0.0.21 emits arm64-v8a cdylib only.
            abiFilters += "arm64-v8a"
        }

        externalNativeBuild {
            cmake {
                cFlags += listOf("-std=c11", "-Wall", "-Wextra", "-Werror")
            }
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
    }
}

dependencies {
    // Zero duplicated business logic here; add Media3 artifact when wiring host app.
}
