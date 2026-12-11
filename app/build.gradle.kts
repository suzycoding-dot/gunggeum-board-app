plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// GitHub Actions 빌드 번호를 버전 번호로 사용 (앱 안 자동 업데이트 비교용)
val buildNo = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()

android {
    namespace = "app.gunggeum.board"
    compileSdk = 35
    defaultConfig {
        applicationId = "app.gunggeum.board"
        minSdk = 26
        targetSdk = 35
        versionCode = buildNo
        versionName = "1.0.$buildNo"
    }
    signingConfigs {
        // 항상 같은 서명으로 만들어야 덮어 설치(업데이트)가 돼요
        create("fixed") {
            storeFile = file("release.keystore")
            storePassword = "gunggeum-board-2026"
            keyAlias = "gunggeum"
            keyPassword = "gunggeum-board-2026"
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("fixed")
        }
        debug { signingConfig = signingConfigs.getByName("fixed") }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
dependencies {
    implementation("androidx.work:work-runtime-ktx:2.9.1")
    implementation("androidx.core:core-ktx:1.13.1")
}
