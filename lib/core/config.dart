import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart' show TargetPlatform, defaultTargetPlatform, kIsWeb;

/// Build-time configuration passed via `--dart-define=...`.
/// Defaults work for local development against `http://127.0.0.1:8787`.
class AppConfig {
  static const String productName = 'Kaksha ERP';

  static const String apiUrl = String.fromEnvironment(
    'API_URL',
    defaultValue: '',
  );

  static const String portalFlavorArg = String.fromEnvironment(
    'PORTAL_FLAVOR',
    defaultValue: '',
  );

  static const String fcmVapidKey = String.fromEnvironment(
    'FIREBASE_VAPID_KEY',
    defaultValue: '',
  );

  static const String firebaseApiKey = String.fromEnvironment('FIREBASE_API_KEY', defaultValue: '');
  static const String firebaseProjectId = String.fromEnvironment('FIREBASE_PROJECT_ID', defaultValue: '');
  static const String firebaseMessagingSenderId = String.fromEnvironment('FIREBASE_MESSAGING_SENDER_ID', defaultValue: '');
  static const String firebaseAuthDomain = String.fromEnvironment('FIREBASE_AUTH_DOMAIN', defaultValue: '');
  static const String firebaseStorageBucket = String.fromEnvironment('FIREBASE_STORAGE_BUCKET', defaultValue: '');
  static const String firebaseWebAppId = String.fromEnvironment('FIREBASE_WEB_APP_ID', defaultValue: '');
  static const String firebaseAndroidAppId = String.fromEnvironment('FIREBASE_ANDROID_APP_ID', defaultValue: '');

  static bool get hasFirebaseConfig {
    final appId = kIsWeb ? firebaseWebAppId : firebaseAndroidAppId;
    return firebaseApiKey.isNotEmpty &&
        firebaseProjectId.isNotEmpty &&
        firebaseMessagingSenderId.isNotEmpty &&
        appId.isNotEmpty;
  }

  static FirebaseOptions? get firebaseOptions {
    if (!hasFirebaseConfig) return null;
    if (kIsWeb) {
      return FirebaseOptions(
        apiKey: firebaseApiKey,
        appId: firebaseWebAppId,
        messagingSenderId: firebaseMessagingSenderId,
        projectId: firebaseProjectId,
        authDomain: firebaseAuthDomain.isEmpty ? '$firebaseProjectId.firebaseapp.com' : firebaseAuthDomain,
        storageBucket: firebaseStorageBucket.isEmpty ? '$firebaseProjectId.appspot.com' : firebaseStorageBucket,
      );
    }
    if (defaultTargetPlatform == TargetPlatform.android) {
      return FirebaseOptions(
        apiKey: firebaseApiKey,
        appId: firebaseAndroidAppId,
        messagingSenderId: firebaseMessagingSenderId,
        projectId: firebaseProjectId,
        storageBucket: firebaseStorageBucket.isEmpty ? '$firebaseProjectId.appspot.com' : firebaseStorageBucket,
      );
    }
    return null;
  }

  static String resolvedApiBase() {
    if (apiUrl.isNotEmpty) return apiUrl.replaceAll(RegExp(r'/+$'), '');
    if (kIsWeb) return 'http://127.0.0.1:8787';
    // Android emulator reaches host machine localhost via 10.0.2.2
    if (defaultTargetPlatform == TargetPlatform.android) return 'http://10.0.2.2:8787';
    return 'http://127.0.0.1:8787';
  }
}
