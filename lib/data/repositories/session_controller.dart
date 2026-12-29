import 'dart:async' show unawaited;
import 'package:flutter/foundation.dart';
import '../../core/format.dart';
import '../../core/portal_flavor.dart';
import '../../core/toast.dart';
import '../../domain/models.dart';
import '../services/api_client.dart';
import '../services/auth_service.dart';
import '../services/fcm_service.dart';
import '../services/storage_service.dart';

class SessionController extends ChangeNotifier {
  SessionController({
    required this.flavor,
    required this.api,
    required this.auth,
    required this.fcm,
    required this.storage,
  }) {
    fcm.onForegroundMessage = () {
      _pushSerial++;
      notifyListeners();
    };
  }

  final PortalFlavor flavor;
  final ApiClient api;
  final AuthService auth;
  final FcmService fcm;
  final StorageService storage;

  String? _token;
  MeData? _me;
  bool _ready = false;
  String _kioskKey = '';
  String? _suspensionNotice;
  int _pushSerial = 0;

  String? get token => _token;
  MeData? get me => _me;
  bool get ready => _ready;
  bool get isSignedIn => _me != null;
  String get kioskKey => _kioskKey;
  bool get hasKioskKey => _kioskKey.isNotEmpty;
  String? get suspensionNotice => _suspensionNotice;
  int get pushSerial => _pushSerial;

  void clearSuspensionNotice() {
    if (_suspensionNotice != null) {
      _suspensionNotice = null;
      notifyListeners();
    }
  }

  bool hasModule(String module) => module == 'core' || (_me?.school?.hasModule(module) ?? false);

  static String portalOfRole(String role) => switch (role) {
        'platform' => 'platform',
        'admin' => 'admin',
        'teacher' => 'teacher',
        'student' || 'parent' => 'family',
        _ => 'family',
      };

  static String homeRouteForRole(String role) => switch (role) {
        'platform' => '/super-admin',
        'admin' => '/school-admin',
        'teacher' => '/faculty',
        _ => '/student',
      };

  Future<void> init() async {
    try {
      if (!kIsWeb) {
        final savedUrl = await storage.readServerUrl();
        if (savedUrl != null && savedUrl.isNotEmpty) {
          api.setBaseUrl(savedUrl);
        }
      }
      _kioskKey = await storage.readKioskKey();
      if (auth.firebaseEnabled) {
        final idToken = await auth.currentIdToken(
          waitTimeout: const Duration(milliseconds: 700),
        );
        if (idToken != null) {
          await _loadSession(idToken, viaFirebase: true);
          return;
        }
      }
      final saved = await storage.readSessionToken();
      if (saved != null && saved.isNotEmpty) {
        await _loadSession(saved, viaFirebase: false);
        return;
      }
    } catch (_) {
      // Always finish initialization so the UI renders even if browser storage/auth hiccups.
    } finally {
      if (!_ready) {
        _ready = true;
        notifyListeners();
      }
    }
  }

  Future<void> _loadSession(
    String t, {
    required bool viaFirebase,
    bool preserveOnTransientError = false,
  }) async {
    try {
      final json = await api.rpc('me', [t]) as Map<String, dynamic>;
      final data = MeData.fromJson(json);
      // Enforce single-portal lock when hosted on a dedicated portal URL.
      if (flavor != PortalFlavor.unified && portalOfRole(data.user.role) != flavor.backendPortalId) {
        await auth.signOut(viaFirebase ? null : t);
        await storage.writeSessionToken(null);
        _token = null;
        _me = null;
        _ready = true;
        notifyListeners();
        return;
      }
      _token = t;
      _me = data;
      _suspensionNotice = null;
      Formatting.configure(
        localeCode: data.school?.locale,
        currencyCode: data.school?.currency,
      );
      if (!viaFirebase) await storage.writeSessionToken(t);
      _ready = true;
      notifyListeners();
      unawaited(fcm.initAndRegister(t));
    } catch (e) {
      final isAuthFailure = e is ApiException &&
          (e.code == 'unauthenticated' || e.code == 'forbidden' || e.code == 'suspended');
      if (e is ApiException && e.code == 'suspended') {
        _suspensionNotice = e.message;
      }
      if (preserveOnTransientError && !isAuthFailure && _me != null) {
        _ready = true;
        notifyListeners();
        return;
      }
      if (isAuthFailure || !preserveOnTransientError) {
        await storage.writeSessionToken(null);
        _token = null;
        _me = null;
      }
      _ready = true;
      notifyListeners();
    }
  }

  Future<String?> freshToken() async {
    if (auth.firebaseEnabled) {
      final fresh = await auth.currentIdToken();
      if (fresh != null && fresh != _token) {
        _token = fresh;
      }
    }
    return _token;
  }

  Future<dynamic> call(String method, [List<dynamic> args = const []]) async {
    var t = await freshToken();
    try {
      return await api.rpc(method, [null, ...args], bearerToken: t);
    } on ApiException catch (e) {
      if (e.code == 'unauthenticated' && auth.firebaseEnabled) {
        final refreshed = await auth.currentIdToken(forceRefresh: true);
        if (refreshed != null && refreshed.isNotEmpty) {
          _token = refreshed;
          t = refreshed;
          try {
            return await api.rpc(method, [null, ...args], bearerToken: t);
          } on ApiException catch (retryErr) {
            reportError(retryErr);
            rethrow;
          }
        }
      }
      reportError(e);
      rethrow;
    }
  }

  Future<void> signIn({
    required String identifier,
    required String password,
    required String portal,
  }) async {
    if (flavor != PortalFlavor.unified && portal != flavor.backendPortalId) {
      throw ApiException('forbidden', 'This URL is dedicated to ${flavor.title}.');
    }
    final res = await auth.signIn(identifier: identifier, password: password, portal: portal);
    await _loadSession(res.token, viaFirebase: res.viaFirebase);
    if (_me == null) {
      throw ApiException('forbidden', 'This account cannot open ${flavor.title}.');
    }
    appToast.success('Signed in as ${_me!.user.name}');
  }

  Future<void> refresh() async {
    final t = auth.firebaseEnabled ? await auth.currentIdToken(forceRefresh: true) : await freshToken();
    if (t == null) return;
    _token = t;
    await _loadSession(t, viaFirebase: auth.firebaseEnabled, preserveOnTransientError: true);
  }

  Future<void> signOut() async {
    final t = _token;
    await fcm.unregister(t);
    await auth.signOut(auth.firebaseEnabled ? null : t);
    await storage.writeSessionToken(null);
    _token = null;
    _me = null;
    notifyListeners();
    appToast.info('Signed out');
  }

  Future<void> saveKioskKey(String key) async {
    await storage.saveKioskKey(key);
    _kioskKey = key.trim();
    notifyListeners();
  }

  Future<void> saveServerUrl(String url) async {
    final clean = url.trim().replaceAll(RegExp(r'/+$'), '');
    await storage.saveServerUrl(clean);
    api.setBaseUrl(clean.isEmpty ? api.baseUrl : clean);
    notifyListeners();
  }

  Future<void> clearKioskKey() async {
    await storage.clearKioskKey();
    _kioskKey = '';
    notifyListeners();
  }

  void reportError(Object error) {
    if (error is! ApiException) return;
    if (error.code == 'unauthenticated') {
      storage.writeSessionToken(null);
      _token = null;
      _me = null;
      notifyListeners();
    } else if (error.code == 'suspended') {
      _suspensionNotice = error.message;
      storage.writeSessionToken(null);
      _token = null;
      _me = null;
      notifyListeners();
    } else if (error.code == 'module_disabled') {
      voidRefresh();
    }
  }

  void voidRefresh() {
    refresh();
  }
}
