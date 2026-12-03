plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "io.github.francesco209177.contabomboniere"
    // Compose 1.13 richiede almeno l'API 37.1.
    compileSdk {
        version = release(37) {
            minorApiLevel = 1
        }
    }

    defaultConfig {
        applicationId = "io.github.francesco209177.contabomboniere"
        minSdk = 26
        targetSdk = 37
        // Va aumentato a ogni nuova versione distribuita.
        versionCode = 1
        versionName = "1.0"
    }

    signingConfigs {
        // Android accetta un aggiornamento solo se è firmato con la stessa chiave della versione
        // già installata. Questa chiave sta nel repository apposta, così ogni APK compilato da qui
        // (anche da GitHub Actions) si installa sopra il precedente senza perdere i conteggi.
        // Non protegge nulla: per pubblicare l'app su uno store servirebbe una chiave privata.
        create("aggiornamenti") {
            storeFile = rootProject.file("signing/aggiornamenti.keystore")
            storePassword = "bomboniere"
            keyAlias = "bomboniere"
            keyPassword = "bomboniere"
        }
    }

    buildTypes {
        debug {
            signingConfig = signingConfigs.getByName("aggiornamenti")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.getByName("aggiornamenti")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
    }

    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all {
                // Senza questa proprietà Roborazzi non scrive le immagini di anteprima.
                it.systemProperty("roborazzi.test.record", "true")
                // Robolectric scarica da sé l'Android simulato: anche lui dalla copia di Maven Central.
                it.systemProperty(
                    "robolectric.dependency.repo.url",
                    "https://maven-central.storage-download.googleapis.com/maven2",
                )
                it.systemProperty("robolectric.dependency.repo.id", "copia-di-maven-central")
            }
        }
    }
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons.core)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.serialization.json)

    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.roborazzi)
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.espresso.core)
}
