import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import '../../core/config.dart';
import 'api_client.dart';

class AuthService {
  AuthService({required this.api});
  final ApiClient api;

  bool get firebaseEnabled => Firebase.apps.isNotEmpty;

  FirebaseAuth? get _auth => firebaseEnabled ? FirebaseAuth.instance : null;

  Future<String?> currentIdToken({
    bool forceRefresh = false,
    Duration waitTimeout = const Duration(milliseconds: 900),
  }) async {
    final auth = _auth;
    if (auth == null) return null;
    var user = auth.currentUser;
    if (user == null) {
      try {
        user = await auth.authStateChanges().first.timeout(
          waitTimeout,
          onTimeout: () => auth.currentUser,
        );
      } catch (_) {
        user = auth.currentUser;
      }
    }
    if (user == null) return null;
    try {
      return await user.getIdToken(forceRefresh);
    } catch (_) {
      return null;
    }
  }

  /// Signs in via Firebase Auth (email/password) when Firebase is configured,
  /// resolving User IDs (like `ADM-1003` or `GPS-T01@greenfield.example`) to email first.
  /// Falls back to backend RPC `signIn` when running locally without Firebase config.
  Future<({String token, bool viaFirebase})> signIn({
    required String identifier,
    required String password,
    required String portal,
  }) async {
    final trimmed = identifier.trim();
    if (!firebaseEnabled) {
      final res = await api.rpc('signIn', [trimmed, password, portal]) as Map<String, dynamic>;
      return (token: res['token'] as String, viaFirebase: false);
    }

    final resolved = await api.rpc('resolveSignInEmail', [trimmed, portal]) as Map<String, dynamic>;
    final email = (resolved['email'] as String? ?? '').trim();
    if (email.isEmpty) {
      // Accounts created without an email (e.g. students added with blank email) sign in via User ID + password.
      final res = await api.rpc('signIn', [trimmed, password, portal]) as Map<String, dynamic>;
      return (token: res['token'] as String, viaFirebase: false);
    }

    try {
      final cred = await _auth!.signInWithEmailAndPassword(email: email, password: password);
      final idToken = await cred.user?.getIdToken(true);
      if (idToken == null || idToken.isEmpty) {
        throw ApiException('unauthenticated', 'Could not obtain Firebase sign-in token.');
      }
      // Verify portal lock & suspended status on backend immediately.
      await api.rpc('firebaseSignIn', [idToken, portal]);
      return (token: idToken, viaFirebase: true);
    } on FirebaseAuthException catch (e) {
      throw ApiException('unauthenticated', _friendlyAuthError(e));
    }
  }

  /// Sends a real Firebase password-reset email for ANY portal (Super Admin, Admin, Faculty, Student/Parent).
  Future<String> sendPasswordReset({
    required String identifier,
    required String portal,
  }) async {
    final trimmed = identifier.trim();
    if (!firebaseEnabled) {
      throw ApiException(
        'invalid',
        'Firebase Auth is not configured in this local build. Pass --dart-define=FIREBASE_API_KEY=... (or run flutterfire configure) to send reset emails.',
      );
    }
    final resolved = await api.rpc('resolveSignInEmail', [trimmed, portal]) as Map<String, dynamic>;
    final email = (resolved['email'] as String? ?? '').trim();
    if (email.isEmpty) {
      throw ApiException(
        'invalid',
        'No email address is saved on this account yet. Ask your School Admin (or timetable faculty) to reset your password, then add your email in the Student portal.',
      );
    }
    try {
      await _auth!.sendPasswordResetEmail(email: email);
      return email;
    } on FirebaseAuthException catch (e) {
      throw ApiException('invalid', _friendlyAuthError(e));
    }
  }

  /// Changes the signed-in user's password in Firebase Auth (re-authenticating first) and updates backend state.
  Future<void> changePassword({
    required String? token,
    required String currentPassword,
    required String newPassword,
  }) async {
    if (!firebaseEnabled || _auth?.currentUser == null) {
      await api.rpc('changePassword', [token, currentPassword, newPassword]);
      return;
    }
    final user = _auth!.currentUser!;
    final email = user.email;
    if (email == null || email.isEmpty) {
      throw ApiException('invalid', 'This Firebase account has no email address.');
    }
    if (newPassword.length < 8 || newPassword.length > 72 || !RegExp(r'[A-Za-z]').hasMatch(newPassword) || !RegExp(r'[0-9]').hasMatch(newPassword)) {
      throw ApiException('invalid', 'Use 8–72 characters with letters and at least one number.', {
        'next': 'Use 8–72 characters with letters and at least one number.',
      });
    }
    try {
      final cred = EmailAuthProvider.credential(email: email, password: currentPassword);
      await user.reauthenticateWithCredential(cred);
      await user.updatePassword(newPassword);
      final freshToken = await user.getIdToken(true);
      await api.rpc('markPasswordChanged', [freshToken]);
    } on FirebaseAuthException catch (e) {
      if (e.code == 'wrong-password' || e.code == 'invalid-credential') {
        throw ApiException('invalid', 'That is not your current password.', {'current': 'This is not your current password.'});
      }
      throw ApiException('invalid', _friendlyAuthError(e));
    }
  }

  Future<void> signOut(String? sessionToken) async {
    try {
      if (sessionToken != null && sessionToken.isNotEmpty) {
        await api.rpc('logout', [sessionToken]);
      }
    } catch (_) {}
    if (firebaseEnabled) {
      await _auth?.signOut();
    }
  }

  static String _friendlyAuthError(FirebaseAuthException e) {
    return switch (e.code) {
      'user-not-found' || 'wrong-password' || 'invalid-credential' => 'Sign-in failed. Check your User ID or email and password, or contact your school office.',
      'user-disabled' => 'This account has been deactivated. Contact your school office.',
      'too-many-requests' => 'Too many attempts. Please wait a few minutes and try again.',
      'weak-password' => 'Choose a stronger password (at least 8 characters with a letter and a number).',
      'requires-recent-login' => 'Please sign in again before changing your password.',
      'invalid-email' => 'Enter a valid email address.',
      _ => e.message ?? 'Authentication failed. Please try again.',
    };
  }

  static Future<void> ensureInitialized() async {
    if (Firebase.apps.isNotEmpty) return;
    final opts = AppConfig.firebaseOptions;
    if (opts != null) {
      await Firebase.initializeApp(options: opts);
    }
  }
}
