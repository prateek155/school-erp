plugins {
    id("com.android.application")
    id("dev.flutter.flutter-gradle-plugin")
}

android {
    namespace = "com.kaksha.kaksha_erp"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        resValues = true
    }

    defaultConfig {
        applicationId = "com.kaksha.kaksha_erp"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    flavorDimensions += "portal"
    productFlavors {
        create("unified") {
            dimension = "portal"
            resValue("string", "app_name", "Kaksha ERP")
        }
        create("platform") {
            dimension = "portal"
            applicationIdSuffix = ".platform"
            resValue("string", "app_name", "Kaksha Super Admin")
        }
        create("admin") {
            dimension = "portal"
            applicationIdSuffix = ".admin"
            resValue("string", "app_name", "Kaksha School Admin")
        }
        create("faculty") {
            dimension = "portal"
            applicationIdSuffix = ".faculty"
            resValue("string", "app_name", "Kaksha Faculty")
        }
        create("family") {
            dimension = "portal"
            applicationIdSuffix = ".family"
            resValue("string", "app_name", "Kaksha Student")
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("debug")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
