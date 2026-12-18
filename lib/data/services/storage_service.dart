import 'package:shared_preferences/shared_preferences.dart';

class StorageService {
  static const _kSessionToken = 'kaksha_erp_session_token';
  static const _kKioskKey = 'kaksha_erp_kiosk_key';
  static const _kFcmToken = 'kaksha_erp_fcm_token';

  Future<String?> readSessionToken() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_kSessionToken);
  }

  Future<void> writeSessionToken(String? token) async {
    final prefs = await SharedPreferences.getInstance();
    if (token == null || token.isEmpty) {
      await prefs.remove(_kSessionToken);
    } else {
      await prefs.setString(_kSessionToken, token);
    }
  }

  Future<String> readKioskKey() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_kKioskKey) ?? '';
  }

  Future<void> saveKioskKey(String key) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kKioskKey, key.trim());
  }

  Future<void> clearKioskKey() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_kKioskKey);
  }

  Future<String?> readFcmToken() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_kFcmToken);
  }

  Future<void> saveFcmToken(String? token) async {
    final prefs = await SharedPreferences.getInstance();
    if (token == null || token.isEmpty) {
      await prefs.remove(_kFcmToken);
    } else {
      await prefs.setString(_kFcmToken, token);
    }
  }
}
