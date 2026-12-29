import 'dart:async';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart' show TargetPlatform, VoidCallback, defaultTargetPlatform, kIsWeb;
import '../../core/config.dart';
import '../../core/toast.dart';
import 'api_client.dart';
import 'fcm_sw_stub.dart' if (dart.library.js_interop) 'fcm_sw_web.dart';
import 'storage_service.dart';

@pragma('vm:entry-point')
Future<void> kakshaFcmBackgroundHandler(RemoteMessage message) async {
  await Firebase.initializeApp();
}

class FcmService {
  FcmService({required this.api, required this.storage});

  final ApiClient api;
  final StorageService storage;
  StreamSubscription<RemoteMessage>? _foregroundSub;
  StreamSubscription<String>? _refreshSub;
  String? _activeToken;
  String _statusNote = 'Not initialized';
  VoidCallback? onForegroundMessage;

  bool get isSupported => Firebase.apps.isNotEmpty;
  String get statusNote => _statusNote;

  String get _platformName {
    if (kIsWeb) return 'web';
    if (defaultTargetPlatform == TargetPlatform.android) return 'android';
    if (defaultTargetPlatform == TargetPlatform.iOS) return 'ios';
    return 'other';
  }

  Future<void> initAndRegister(String? authToken) async {
    if (authToken == null || authToken.isEmpty) return;
    if (!isSupported) {
      _statusNote = AppConfig.hasFirebaseConfig
          ? 'Firebase not initialized'
          : 'Add ${kIsWeb ? 'FIREBASE_WEB_APP_ID' : 'FIREBASE_ANDROID_APP_ID'} in dart_defines.local.json to enable push notifications';
      return;
    }
    try {
      if (kIsWeb && AppConfig.hasFirebaseConfig) {
        await ensureWebFcmServiceWorker(
          apiKey: AppConfig.firebaseApiKey,
          projectId: AppConfig.firebaseProjectId,
          senderId: AppConfig.firebaseMessagingSenderId,
          appId: AppConfig.firebaseWebAppId,
        );
      }

      final messaging = FirebaseMessaging.instance;
      final settings = await messaging.requestPermission(
        alert: true,
        badge: true,
        sound: true,
      );
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        _statusNote = 'Notification permission denied in browser';
        return;
      }

      if (!kIsWeb) {
        FirebaseMessaging.onBackgroundMessage(kakshaFcmBackgroundHandler);
      }

      // Keep getToken/onTokenRefresh until register()/onRegistered migration is validated on live FCM devices.
      // ignore: deprecated_member_use
      final fcmToken = kIsWeb && AppConfig.fcmVapidKey.isNotEmpty
          // ignore: deprecated_member_use
          ? await messaging.getToken(vapidKey: AppConfig.fcmVapidKey)
          // ignore: deprecated_member_use
          : await messaging.getToken();

      if (fcmToken != null && fcmToken.isNotEmpty) {
        _activeToken = fcmToken;
        await storage.saveFcmToken(fcmToken);
        await api.rpc('registerFcmToken', [authToken, fcmToken, _platformName]);
        _statusNote = 'Push active ($_platformName)';
      } else {
        _statusNote = kIsWeb && AppConfig.fcmVapidKey.isEmpty
            ? 'Missing FIREBASE_VAPID_KEY for Web push'
            : 'FCM token unavailable';
      }

      await _refreshSub?.cancel();
      // ignore: deprecated_member_use
      _refreshSub = messaging.onTokenRefresh.listen((nextToken) async {
        _activeToken = nextToken;
        await storage.saveFcmToken(nextToken);
        try {
          await api.rpc('registerFcmToken', [authToken, nextToken, _platformName]);
        } catch (_) {}
      });

      await _foregroundSub?.cancel();
      _foregroundSub = FirebaseMessaging.onMessage.listen((msg) {
        final title = msg.notification?.title ?? 'Kaksha ERP';
        final body = msg.notification?.body ?? '';
        appToast.info(body.isNotEmpty ? body : title, title: body.isNotEmpty ? title : null);
        onForegroundMessage?.call();
      });
    } catch (e) {
      _statusNote = 'Push unavailable: $e';
    }
  }

  Future<void> unregister(String? authToken) async {
    await _foregroundSub?.cancel();
    await _refreshSub?.cancel();
    _foregroundSub = null;
    _refreshSub = null;
    final tok = _activeToken ?? await storage.readFcmToken();
    if (tok != null && tok.isNotEmpty && authToken != null && authToken.isNotEmpty) {
      try {
        await api.rpc('unregisterFcmToken', [authToken, tok]);
      } catch (_) {}
    }
    _activeToken = null;
    await storage.saveFcmToken(null);
  }
}
